/** Porte de Green_ads e seus modelos (R097–R107). */
import { isNumericString, parseMoney, text, toInt } from "@green/domain";
import { Where, type Db, type Row } from "../db";
import { BusinessError, notFound } from "../errors";
import type { Input } from "./leads";

export type AdKind = "campaign" | "adset" | "ad";
const TABLES: Record<AdKind, string> = { campaign: "ad_campaigns", adset: "ad_sets", ad: "ads" };
const STATUSES = ["active", "paused", "archived", "unknown"];

/** _valid_type: qualquer valor desconhecido vira campanha. */
export const adKind = (value: unknown): AdKind => (value === "adset" || value === "ad" ? value : "campaign");

export function listAds(db: Db, kind: AdKind, filters: Input = {}) {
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
  const columns = `a.*${kind === "campaign" ? "" : ", cp.name as campaign_name"}${kind === "ad" ? ", st.name as adset_name" : ""}`;
  return db.query(
    `select ${columns} from green.${TABLES[kind]} a ${adset} ${campaign}
      where not a.deleted${w.and()} order by green.fold(a.name), a.id desc`,
    w.params,
  );
}

export const getAd = async (db: Db, kind: AdKind, id: number): Promise<Row | null> => (id > 0 ? ((await listAds(db, kind, { id }))[0] ?? null) : null);

const integer = (value: unknown) => {
  const raw = String(value ?? "").trim();
  return raw === "" ? null : Number(raw.replace(/\D+/g, "") || 0);
};
const decimal = (value: unknown) => {
  const raw = String(value ?? "").trim().replaceAll(",", ".");
  return raw !== "" && isNumericString(raw) ? raw : null;
};

export async function saveAd(db: Db, kind: AdKind, input: Input, userId: number): Promise<number> {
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
    if (!(await getAd(db, kind, id))) throw notFound("Registro inválido.");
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

/** get_roi_by_sale. Como no legado, soma também parcelas canceladas/estornadas não excluídas. */
export const roiBySale = (db: Db) =>
  db.query(
    `select s.id as sale_id, s.sale_code, s.sale_date, s.sale_value, c.name as client_name, o.name as operator_name, s.plan_name,
            l.campaign_id, l.adset_id, l.ad_id,
            coalesce((select sum(i.expected_amount) from green.commission_installments i where i.sale_id=s.id and not i.deleted), 0)::numeric(14,2) as expected_commission
       from green.sales s
       join green.leads l on l.id=s.lead_id and not l.deleted
       join green.clients c on c.id=s.client_id and not c.deleted
       left join green.operators o on o.id=s.operator_id and not o.deleted
      where not s.deleted and s.status not in ('Cancelada','Estornada') and (l.campaign_id is not null or l.ad_id is not null)
      order by s.sale_date desc, s.id desc`,
  );
