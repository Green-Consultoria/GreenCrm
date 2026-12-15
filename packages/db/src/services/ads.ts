/**
 * Porte de Green_ads e seus modelos (R097–R107). G37: o que é digitado (gasto e métricas declaradas) fica
 * separado do que o CRM calcula pelos leads atribuídos.
 */
import { can, isNumericString, parseDate, parseMoney, text, toInt } from "@green/domain";
import { Where, type Db, type Row } from "../db";
import { BusinessError, notFound } from "../errors";
import { audit, logChanges } from "./audit";
import { EXPECTED_VALUE, money, RECEIVED_VALUE } from "./commission-sql";
import type { Input } from "./leads";
import { clientWhere, financeWhere, saleWhere } from "./scope";
import type { Viewer } from "../viewer";

export type AdKind = "campaign" | "adset" | "ad";
const TABLES: Record<AdKind, string> = { campaign: "ad_campaigns", adset: "ad_sets", ad: "ads" };
const STATUSES = ["active", "paused", "archived", "unknown"];
const REFERENCE: Record<AdKind, string> = { campaign: "campaign_ref", adset: "adset_ref", ad: "ad_ref" };
/**
 * Cada lead de anúncio aponta para no máximo um registro de cada nível, então uma venda conta uma vez. Vale
 * o identificador mais direto: o da campanha no lead; sem ele, a campanha do conjunto ou do anúncio.
 */
const ATTRIBUTED = `select l.id, l.created_at::date as day, coalesce(c.id, st.campaign_id, an.campaign_id, via.campaign_id) as campaign_ref,
       coalesce(st.id, an.adset_id) as adset_ref, an.id as ad_ref
  from green.leads l
  left join green.ads an on an.external_id = l.ad_id and l.ad_id <> '' and not an.deleted
  left join green.ad_sets st on st.external_id = l.adset_id and l.adset_id <> '' and not st.deleted
  left join green.ad_sets via on via.id = an.adset_id and not via.deleted
  left join green.ad_campaigns c on c.external_id = l.campaign_id and l.campaign_id <> '' and not c.deleted
 where not l.deleted
   and (coalesce(l.campaign_id,'') <> '' or coalesce(l.adset_id,'') <> '' or coalesce(l.ad_id,'') <> ''
        or exists (select 1 from green.sources so where so.id = l.source_id and so.title = 'Facebook Lead Ads'))`;
const LIVE_SALE = "not s.deleted and s.status not in ('Cancelada','Estornada')";

/** _valid_type: qualquer valor desconhecido vira campanha. */
export const adKind = (value: unknown): AdKind => (value === "adset" || value === "ad" ? value : "campaign");

/** Os agregados contam todos os registros (é o desempenho da campanha); comissão só para quem vê valores. */
export function listAds(db: Db, viewer: Viewer, kind: AdKind, filters: Input = {}) {
  const w = new Where();
  const id = toInt(filters.id);
  if (id) w.add(`a.id=${w.param(id)}`);
  if (kind !== "campaign") {
    const campaignId = toInt(filters.campaign_id);
    if (campaignId) w.add(`a.campaign_id=${w.param(campaignId)}`);
  }
  if (kind === "ad") {
    const adsetId = toInt(filters.adset_id);
    if (adsetId) w.add(`a.adset_id=${w.param(adsetId)}`);
  }
  const status = text(filters.status);
  if (status) w.add(`a.status=${w.param(status)}`);
  const search = String(filters.search ?? "");
  if (search) {
    const p = w.param(search);
    w.add(`green.contains(a.name,${p}) or green.contains(a.external_id,${p})`);
  }

  const campaign = kind === "campaign" ? "" : "left join green.ad_campaigns cp on cp.id=a.campaign_id and not cp.deleted";
  const adset = kind === "ad" ? "left join green.ad_sets st on st.id=a.adset_id and not st.deleted" : "";
  // Sem permissão de ver valores, comissão e retorno nem saem na resposta.
  const values = can(viewer, "green_crm_view_commissions");
  const columns = [
    "a.*, calc.record_leads, calc.record_sales",
    "case when a.spend > 0 and calc.record_leads > 0 then round(a.spend / calc.record_leads, 2) end as record_cpl",
    values && "calc.record_commission, calc.record_received",
    values && "case when a.spend > 0 then round((calc.record_received - a.spend) / a.spend * 100, 2) end as record_return",
    kind !== "campaign" && "cp.name as campaign_name",
    kind === "ad" && "st.name as adset_name",
  ].filter(Boolean).join(", ");
  // Os leads contam dentro do período do gasto; sem período, todos.
  const records = `left join lateral (
    select count(distinct x.id) as record_leads, count(distinct s.id) as record_sales,
           ${money(EXPECTED_VALUE, "i.id is not null")} as record_commission, ${money(RECEIVED_VALUE, "i.id is not null")} as record_received
      from attributed x
      left join green.sales s on s.lead_id=x.id and ${LIVE_SALE}
      left join green.commission_installments i on i.sale_id=s.id and not i.deleted
     where x.${REFERENCE[kind]}=a.id and (a.spend_from is null or x.day >= a.spend_from) and (a.spend_to is null or x.day <= a.spend_to)
  ) calc on true`;
  return db.query(
    `with attributed as (${ATTRIBUTED})
     select ${columns} from green.${TABLES[kind]} a ${adset} ${campaign} ${records}
      where not a.deleted${w.and()} order by green.fold(a.name), a.id desc`,
    w.params,
  );
}

/** Leads de anúncio que não caem em nenhuma campanha cadastrada: só contagens, sem nomes de clientes. */
export function unattributedAds(db: Db) {
  return db.query(
    `with attributed as (${ATTRIBUTED})
     select coalesce(l.campaign_id, '') as campaign_id, max(m.campaign_name) as campaign_name,
            count(distinct l.id) as leads, count(distinct s.id) as sales
       from attributed x
       join green.leads l on l.id=x.id
       left join green.meta_raw_leads m on m.green_lead_id=l.id and not m.deleted
       left join green.sales s on s.lead_id=l.id and ${LIVE_SALE}
      where x.campaign_ref is null
      group by 1 order by leads desc, 1`,
  );
}

export const getAd = async (db: Db, viewer: Viewer, kind: AdKind, id: number): Promise<Row | null> =>
  id > 0 ? ((await listAds(db, viewer, kind, { id }))[0] ?? null) : null;

const integer = (value: unknown) => {
  const raw = String(value ?? "").trim();
  return raw === "" ? null : Number(raw.replace(/\D+/g, "") || 0);
};
const day = (value: unknown) => {
  if (String(value ?? "").trim() === "") return null;
  const date = parseDate(value);
  if (!date) throw new BusinessError("Data do gasto inválida.");
  return date;
};
const decimal = (value: unknown) => {
  const raw = String(value ?? "").trim().replaceAll(",", ".");
  return raw !== "" && isNumericString(raw) ? raw : null;
};

export async function saveAd(db: Db, viewer: Viewer, kind: AdKind, input: Input): Promise<number> {
  const userId = viewer.id;
  const name = String(input.name ?? "").trim();
  if (!name) throw new BusinessError("Informe o nome.");
  const id = toInt(input.id);
  const data: Row = {
    name,
    external_id: text(input.external_id),
    status: STATUSES.includes(String(input.status)) ? String(input.status) : "unknown",
    spend: parseMoney(input.spend),
    impressions: integer(input.impressions),
    reach: integer(input.reach),
    clicks: integer(input.clicks),
    leads: integer(input.leads),
    cpl: parseMoney(input.cpl),
    ctr: decimal(input.ctr),
    sales_count: integer(input.sales_count),
    expected_commission: parseMoney(input.expected_commission),
    roi: decimal(input.roi),
    spend_from: day(input.spend_from),
    spend_to: day(input.spend_to),
    updated_by: userId,
  };
  if (data.spend_from && data.spend_to && data.spend_from > data.spend_to) throw new BusinessError("O período do gasto termina antes de começar.");
  if (kind !== "campaign") data.campaign_id = toInt(input.campaign_id) || null;
  if (kind === "ad") {
    data.adset_id = toInt(input.adset_id) || null;
    data.creative_thumb_url = text(input.creative_thumb_url);
    // O anúncio e o conjunto dele ficam na mesma campanha.
    const set = data.adset_id ? await db.one("select campaign_id from green.ad_sets where id=$1 and not deleted", [data.adset_id]) : null;
    if (set?.campaign_id && data.campaign_id && set.campaign_id !== data.campaign_id) throw new BusinessError("O conjunto escolhido pertence a outra campanha.");
    data.campaign_id ??= set?.campaign_id ?? null;
  }

  // G41: gasto declarado alimenta custo por lead e ROI, então quem criou ou mudou o quê fica registrado.
  const { updated_by: _by, ...shown } = data;
  try {
    return await db.tx(async (tx) => {
      if (!id) {
        const created = await tx.insert(TABLES[kind], { ...data, created_by: userId });
        await audit(tx, `ad_${kind}`, created, "ad_created", null, shown, userId);
        return created;
      }
      if (!(await getAd(tx, viewer, kind, id))) throw notFound("Registro inválido.");
      const old = await tx.one(`select * from green.${TABLES[kind]} where id=$1 for update`, [id]);
      await tx.update(TABLES[kind], id, data);
      await logChanges(tx, `ad_${kind}`, id, old ?? {}, shown, userId, "ad_updated");
      return id;
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw new BusinessError("Já existe um registro com esse ID externo.", 409);
    throw error;
  }
}

export async function deleteAd(db: Db, kind: AdKind, id: number, userId: number): Promise<void> {
  await db.tx(async (tx) => {
    const old = id ? await tx.one(`select name, external_id, spend from green.${TABLES[kind]} where id=$1 and not deleted for update`, [id]) : null;
    if (!old || !(await tx.exec(`update green.${TABLES[kind]} set deleted=true, updated_by=$2 where id=$1 and not deleted`, [id, userId]))) {
      throw new BusinessError("Registro inválido.");
    }
    await audit(tx, `ad_${kind}`, id, "ad_deleted", old, null, userId);
  });
}

/**
 * get_roi_by_sale. Comissão pela mesma regra do painel: cancelada e estornada não inflam o previsto.
 * Linha a linha só entram as vendas do alcance; o nome do cliente só para quem enxerga o cadastro e os
 * valores de comissão só para quem os vê.
 */
export function roiBySale(db: Db, viewer: Viewer) {
  const w = new Where();
  w.add(saleWhere(w, viewer));
  const client = clientWhere(w, viewer);
  const finance = financeWhere(w, viewer);
  return db.query(
    `select s.id as sale_id, s.sale_code, s.sale_date, s.sale_value, case when (${client}) then c.name end as client_name, o.name as operator_name, s.plan_name,
            l.campaign_id, l.adset_id, l.ad_id, totals.expected_commission, totals.received_commission
       from green.sales s
       join green.leads l on l.id=s.lead_id and not l.deleted
       join green.clients c on c.id=s.client_id
       left join green.operators o on o.id=s.operator_id
       left join lateral (
         select ${money(EXPECTED_VALUE)} as expected_commission, ${money(RECEIVED_VALUE)} as received_commission
           from green.commission_installments i where i.sale_id=s.id and not i.deleted and (${finance})
         having ${can(viewer, "green_crm_view_commissions") ? "true" : "false"}
       ) totals on true
      where ${LIVE_SALE} and (l.campaign_id is not null or l.adset_id is not null or l.ad_id is not null)${w.and()}
      order by s.sale_date desc, s.id desc`,
    w.params,
  );
}
