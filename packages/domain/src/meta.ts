/** Partes puras do plugin Green_meta_leads: validação do webhook e field_map. */
import { normalizeEmail, normalizePhone } from "./normalize";

export interface WebhookEvent {
  leadgen_id: string;
  page_id: string;
  form_id: string | null;
  ad_id: string | null;
  created_time: string | null;
}

export const META_ID = /^[0-9]{1,80}$/;

/** META_PAGE_ID aceita uma ou mais páginas, separadas por vírgula. */
export const metaPageIds = (value: string | undefined): string[] => [...new Set((value ?? "").split(/[,;\s]+/).filter(Boolean))];

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const safeId = (v: unknown) => ((typeof v === "string" || typeof v === "number") && META_ID.test(String(v)) ? String(v) : null);

export const isPageWebhook = (payload: unknown): payload is { object: "page"; entry: unknown[] } =>
  record(payload) && payload.object === "page" && Array.isArray(payload.entry);

/** Somente mudanças "leadgen" das páginas configuradas; o restante é ignorado sem erro. */
export function webhookEvents(payload: { entry: unknown[] }, expectedPageIds: readonly string[]): WebhookEvent[] {
  const events: WebhookEvent[] = [];
  for (const entry of payload.entry) {
    if (!record(entry) || !Array.isArray(entry.changes)) continue;
    const entryPage = String(entry.id ?? "");
    for (const change of entry.changes) {
      if (!record(change) || change.field !== "leadgen" || !record(change.value)) continue;
      const value = change.value;
      const leadgenId = String(value.leadgen_id ?? "");
      const pageId = String(value.page_id ?? entryPage);
      if (!META_ID.test(leadgenId) || !expectedPageIds.includes(pageId)) continue;
      const seconds = Math.trunc(Number(value.created_time));
      events.push({
        leadgen_id: leadgenId,
        page_id: pageId,
        form_id: safeId(value.form_id),
        ad_id: safeId(value.ad_id),
        created_time: Number.isFinite(seconds) && seconds > 0 && seconds < 32503680000 ? new Date(seconds * 1000).toISOString() : null,
      });
    }
  }
  return events;
}

export type MetaLead = Record<string, unknown>;

export interface MappedLead {
  facebook_lead_id: string;
  facebook_page_id: string | null;
  facebook_form_id: string | null;
  facebook_ad_id: string | null;
  facebook_campaign_id: string | null;
  facebook_adset_id: string | null;
  form_name: string | null;
  campaign_name: string | null;
  ad_name: string | null;
  full_name: string | null;
  phone_original: string | null;
  phone_normalized: string | null;
  email: string | null;
  region: string | null;
  extra_fields: string | null;
  raw_payload: string;
  facebook_created_time: string | null;
}

// Tamanhos das colunas: o MySQL truncava; o PostgreSQL recusaria o lead inteiro.
const cut = (value: unknown, size: number): string | null => String(value ?? "").slice(0, size) || null;
const integrationId = (value: unknown) => cut(String(value ?? "").trim().replace(/^[a-z]+:/i, ""), 80);

/** strtotime aceita "+0000"; o Date exige "+00:00". */
function instant(value: unknown): string | null {
  if (!value) return null;
  const date = new Date(String(value).replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function mapMetaLead(lead: MetaLead): MappedLead {
  const fields = new Map<string, string>();
  for (const field of Array.isArray(lead.field_data) ? lead.field_data : []) {
    if (!record(field) || !field.name) continue;
    const values = field.values ?? [];
    fields.set(String(field.name), Array.isArray(values) ? values.join(", ") : String(values));
  }

  const consumed = new Set<string>();
  const pick = (names: string[]) => {
    for (const name of names) {
      for (const [key, value] of fields) {
        if (key.toLowerCase() === name) {
          consumed.add(name);
          return value;
        }
      }
    }
    return "";
  };

  const fullName = pick(["full_name", "nome_completo", "nome", "nome_do_responsavel", "responsavel_nome", "name"]).trim();
  const phone = pick(["phone_number", "telefone", "telefone_whatsapp", "whatsapp", "celular", "phone"]).trim();
  const emailRaw = pick(["email", "e-mail"]);
  const city = pick(["cidade", "city"]).trim();
  const neighborhood = pick(["bairro", "neighborhood"]).trim();
  const extra = Object.fromEntries([...fields].filter(([key]) => !consumed.has(key.toLowerCase())));

  return {
    facebook_lead_id: integrationId(lead.id) ?? "",
    facebook_page_id: cut(lead.page_id, 80),
    facebook_form_id: integrationId(lead.form_id),
    facebook_ad_id: integrationId(lead.ad_id),
    facebook_campaign_id: integrationId(lead.campaign_id),
    facebook_adset_id: integrationId(lead.adset_id),
    form_name: cut(lead.form_name, 255),
    campaign_name: cut(lead.campaign_name, 255),
    ad_name: cut(lead.ad_name, 255),
    full_name: cut(fullName, 255),
    phone_original: cut(phone, 80),
    phone_normalized: cut(normalizePhone(phone), 30),
    email: cut(normalizeEmail(emailRaw), 255),
    region: cut(city && neighborhood ? `${city} - ${neighborhood}` : city || neighborhood, 255),
    extra_fields: Object.keys(extra).length ? JSON.stringify(extra) : null,
    raw_payload: JSON.stringify(lead),
    facebook_created_time: instant(lead.created_time),
  };
}

export function metaNotes(m: MappedLead): string {
  const parts = ["Origem: Facebook Lead Ads"];
  if (m.campaign_name) parts.push(`Campanha: ${m.campaign_name}`);
  if (m.form_name) parts.push(`Formulário: ${m.form_name}`);
  if (m.ad_name) parts.push(`Anúncio: ${m.ad_name}`);
  if (m.facebook_lead_id) parts.push(`Lead ID: ${m.facebook_lead_id}`);
  return parts.join(" | ");
}
