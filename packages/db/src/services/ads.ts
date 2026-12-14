/** Porte de Green_ads e seus modelos (R097–R107). */
import { can, isNumericString, parseMoney, text, toInt } from "@green/domain";
import { Where, type Db, type Row } from "../db";
import { BusinessError, notFound } from "../errors";
import { EXPECTED_VALUE, money, RECEIVED_VALUE } from "./commission-sql";
import type { Input } from "./leads";
import { clientWhere, financeWhere, saleWhere } from "./scope";
import type { Viewer } from "../viewer";

export type AdKind = "campaign" | "adset" | "ad";
const TABLES: Record<AdKind, string> = { campaign: "ad_campaigns", adset: "ad_sets", ad: "ads" };
const STATUSES = ["active", "paused", "archived", "unknown"];
const LEAD_COLUMN: Record<AdKind, string> = { campaign: "campaign_id", adset: "adset_id", ad: "ad_id" };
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
  const columns = `a.*, calc.record_sales, calc.record_commission${kind === "campaign" ? "" : ", cp.name as campaign_name"}${kind === "ad" ? ", st.name as adset_name" : ""}`;
  // Os números digitados continuam como estão; ao lado vai o que os registros mostram para o mesmo ID externo.
  const commission = can(viewer, "green_crm_view_commissions") ? money(EXPECTED_VALUE, "i.id is not null") : "null::numeric";
  const records = `left join lateral (
    select count(distinct s.id) as record_sales, ${commission} as record_commission
      from green.leads l
      join green.sales s on s.lead_id=l.id and ${LIVE_SALE}
      left join green.commission_installments i on i.sale_id=s.id and not i.deleted
     where not l.deleted and coalesce(a.external_id,'') <> '' and l.${LEAD_COLUMN[kind]}=a.external_id
  ) calc on true`;
  return db.query(
    `select ${columns} from green.${TABLES[kind]} a ${adset} ${campaign} ${records}
      where not a.deleted${w.and()} order by green.fold(a.name), a.id desc`,
    w.params,
  );
}

export const getAd = async (db: Db, viewer: Viewer, kind: AdKind, id: number): Promise<Row | null> =>
  id > 0 ? ((await listAds(db, viewer, kind, { id }))[0] ?? null) : null;

const integer = (value: unknown) => {
  const raw = String(value ?? "").trim();
  return raw === "" ? null : Number(raw.replace(/\D+/g, "") || 0);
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
    updated_by: userId,
  };
  if (kind !== "campaign") data.campaign_id = toInt(input.campaign_id) || null;
  if (kind === "ad") {
    data.adset_id = toInt(input.adset_id) || null;
    data.creative_thumb_url = text(input.creative_thumb_url);
  }

  try {
    if (!id) return await db.insert(TABLES[kind], { ...data, created_by: userId });
    if (!(await getAd(db, viewer, kind, id))) throw notFound("Registro inválido.");
    await db.update(TABLES[kind], id, data);
    return id;
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw new BusinessError("Já existe um registro com esse ID externo.", 409);
    throw error;
  }
}

export async function deleteAd(db: Db, kind: AdKind, id: number, userId: number): Promise<void> {
  if (!id || !(await db.exec(`update green.${TABLES[kind]} set deleted=true, updated_by=$2 where id=$1 and not deleted`, [id, userId]))) {
    throw new BusinessError("Registro inválido.");
  }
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
      where ${LIVE_SALE} and (l.campaign_id is not null or l.ad_id is not null)${w.and()}
      order by s.sale_date desc, s.id desc`,
    w.params,
  );
}
