/** Porte de Meta_lead_webhook_queue_service, Meta_lead_sync_service e dos modelos do plugin. */
import { can, mapMetaLead, META_ID, metaNotes, parseDate, toInt, type MappedLead, type MetaLead, type WebhookEvent } from "@green/domain";
import { Where, type Database, type Db, type Row } from "../db";
import { describeGraphFailure, graphGet, graphUrl, MetaGraphError, withPage, type MetaEnv } from "../meta-graph";
import { all, shownDate, type ListSql } from "../paging";
import { getSetting, saveSetting } from "../users";
import { audit, logChanges } from "./audit";
import { findExistingClient, flagClientMatches, flagRepeatedOpportunity, PLACEHOLDER_NAME, type Incoming } from "./identity";
import { addSystemInteraction, clientCode, leadCode, type Input } from "./leads";
import { restrictToPanel } from "./panel";
import { leadWhere } from "./scope";
import type { Viewer } from "../viewer";

export const SOURCE_TITLE = "Facebook Lead Ads";
export const MAX_ATTEMPTS = 8;
export const STALE_LOCK_MINUTES = 10;
export const RETRY_DELAYS = [60, 300, 900, 3600, 10800, 21600, 43200];

// ---- Fila do webhook ----

export async function enqueue(database: Database, events: WebhookEvent[]): Promise<number> {
  return database.tx(async (db) => {
    let inserted = 0;
    for (const e of events) {
      if (!META_ID.test(e.leadgen_id) || !META_ID.test(e.page_id)) continue;
      inserted += await db.exec(
        `insert into green.meta_webhook_events (leadgen_id, page_id, form_id, ad_id, created_time)
         values ($1,$2,$3,$4,$5) on conflict (leadgen_id) do nothing`,
        [e.leadgen_id, e.page_id, e.form_id, e.ad_id, e.created_time],
      );
    }
    return inserted;
  });
}

// Um evento que derruba o processo nunca chega a failEvent: o limite de tentativas vale também aqui.
export const releaseStaleLocks = (db: Db) =>
  db.exec(
    `update green.meta_webhook_events set status=case when attempts >= $2 then 'failed' else 'pending' end,
            last_error_code=case when attempts >= $2 then 'processing_timeout' else last_error_code end,
            locked_at=null, lock_token=null, available_at=now()
      where status='processing' and locked_at < now() - make_interval(mins => $1::int)`,
    [STALE_LOCK_MINUTES, MAX_ATTEMPTS],
  );

/** Devolve à fila o que esgotou as tentativas: a Meta não reenvia o que já confirmamos ter recebido. */
export async function requeueFailed(database: Database, userId: number): Promise<number> {
  return database.tx(async (db) => {
    const count = await db.exec(
      `update green.meta_webhook_events set status='pending', attempts=0, available_at=now(), last_http_status=null, last_error_code=null
        where status='failed'`,
    );
    if (count) await audit(db, "meta_queue", 0, "queue_requeued", null, { events: count }, userId);
    return count;
  });
}

/** Reserva atômica em uma única instrução: a conexão volta ao pool antes da chamada à Graph. */
export const claimNext = (db: Db): Promise<Row | null> =>
  db.one(
    `update green.meta_webhook_events set status='processing', attempts=attempts+1, locked_at=now(), lock_token=gen_random_uuid()
      where id = (select id from green.meta_webhook_events where status='pending' and available_at<=now()
                   order by id limit 1 for update skip locked)
      returning *`,
  );

// Só a reserva vigente pode encerrar o evento.
export const completeEvent = (db: Db, event: Row) =>
  db.exec(
    `update green.meta_webhook_events set status='completed', processed_at=now(), locked_at=null, lock_token=null, last_http_status=null, last_error_code=null
      where id=$1 and lock_token=$2 and status='processing'`,
    [event.id, event.lock_token],
  );

export function failureCode(error: unknown): { httpStatus: number | null; code: string } {
  if (!(error instanceof MetaGraphError)) return { httpStatus: null, code: "processing_error" };
  if (error.reason === "timeout" || error.reason === "unreachable" || error.reason === "invalid_response") return { httpStatus: error.httpStatus, code: `graph_${error.reason}` };
  return { httpStatus: error.httpStatus, code: error.graphCode === null ? "graph_api_error" : `graph_api_code_${error.graphCode}` };
}

export function failEvent(db: Db, event: Row, error: unknown) {
  const { httpStatus, code } = failureCode(error);
  const delay = RETRY_DELAYS[Math.min(Math.max(event.attempts - 1, 0), RETRY_DELAYS.length - 1)]!;
  return db.exec(
    `update green.meta_webhook_events set status=$3, locked_at=null, lock_token=null, available_at=now() + make_interval(secs => $4::int),
            last_http_status=$5, last_error_code=$6
      where id=$1 and lock_token=$2 and status='processing'`,
    [event.id, event.lock_token, event.attempts >= MAX_ATTEMPTS ? "failed" : "pending", delay, httpStatus, code.slice(0, 80)],
  );
}

export async function processBatch(database: Database, env: MetaEnv, limit = 10, shouldStop: () => boolean = () => false) {
  const result = { processed: 0, failed: 0 };
  if (!env.accessToken || !env.pageIds.length) return result;
  await releaseStaleLocks(database);
  for (let i = 0; i < Math.max(1, Math.min(50, limit)) && !shouldStop(); i++) {
    const event = await claimNext(database);
    if (!event) break;
    try {
      await ingestWebhookLead(database, env, event);
      await completeEvent(database, event);
      result.processed++;
    } catch (error) {
      await failEvent(database, event, error);
      result.failed++;
    }
  }
  return result;
}

export async function ingestWebhookLead(database: Database, env: MetaEnv, event: Row): Promise<string> {
  if (!env.pageIds.includes(event.page_id)) throw new Error("page_not_configured");
  if (!env.accessToken) throw new Error("page_token_not_configured");
  if (!META_ID.test(event.leadgen_id)) throw new Error("invalid_leadgen_id");

  const lead = await withPage(env, event.page_id, (page) => graphGet(page, graphUrl(page, [event.leadgen_id], { fields: "id,created_time,field_data,ad_id,form_id" })));
  if (String(lead.id ?? "") !== event.leadgen_id) throw new Error("lead_fetch_mismatch");
  lead.page_id = event.page_id;
  lead.form_id ||= event.form_id ?? undefined;
  lead.ad_id ||= event.ad_id ?? undefined;
  lead.created_time ||= event.created_time ?? undefined;
  return processLead(database, lead, 0);
}

// ---- Gravação no CRM ----

const RAW_FIELDS = [
  "facebook_lead_id", "facebook_page_id", "facebook_form_id", "facebook_ad_id", "facebook_campaign_id", "facebook_adset_id",
  "form_name", "campaign_name", "ad_name", "full_name", "phone_original", "phone_normalized", "email", "region", "extra_fields",
  "raw_payload", "facebook_created_time",
] as const;

const rawRow = (m: MappedLead, status: string, message: string | null): Row => ({
  ...Object.fromEntries(RAW_FIELDS.map((k) => [k, m[k]])),
  process_status: status,
  process_message: message,
  deleted: false,
});

const rawByFacebookId = (db: Db, facebookId: string) => db.one("select * from green.meta_raw_leads where facebook_lead_id=$1 and not deleted", [facebookId]);
const saveRaw = async (db: Db, existing: Row | null, data: Row) => (existing ? db.update("meta_raw_leads", existing.id, data) : db.insert("meta_raw_leads", data));
const advisoryLock = (db: Db, key: string) => db.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [key]);

async function facebookSourceId(db: Db): Promise<number> {
  const row = await db.one("select id from green.sources where not deleted and title=$1 order by id limit 1", [SOURCE_TITLE]);
  return row ? row.id : db.insert("sources", { title: SOURCE_TITLE });
}

async function defaultStatusId(db: Db): Promise<number | null> {
  const row = await db.one(
    `select id from green.lead_statuses where not deleted and active and (title='Novo' or not is_final)
      order by (title='Novo') desc, sort, id limit 1`,
  );
  return row?.id ?? null;
}

/** Preenche apenas o que está vazio (D-019): o formulário não apaga nem troca dados já cadastrados. */
const onlyMissing = (current: Row, data: Row) =>
  Object.fromEntries(Object.entries(data).filter(([key, value]) => value !== null && value !== "" && !current[key]));

export async function processLead(database: Database, lead: MetaLead, userId: number): Promise<"created" | "updated" | "duplicate"> {
  const m = mapMetaLead(lead);
  if (!m.facebook_lead_id) throw new Error("Lead sem ID do Facebook.");

  try {
    return await database.tx(async (db) => {
      // Duas entradas concorrentes do mesmo lead ou do mesmo contato são serializadas.
      await advisoryLock(db, `meta:lead:${m.facebook_lead_id}`);
      const raw = await rawByFacebookId(db, m.facebook_lead_id);
      if (raw?.green_lead_id) return "duplicate";
      if (m.phone_normalized || m.email) await advisoryLock(db, `meta:contact:${m.phone_normalized || m.email}`);

      const sourceId = await facebookSourceId(db);
      const statusId = await defaultStatusId(db);
      // Sem documento, telefone e e-mail só sugerem: nome que não combina é outra pessoa (G21).
      const incoming: Incoming = { name: m.full_name ?? "", phone: m.phone_normalized, email: m.email };
      const client = await findExistingClient(db, incoming);

      let clientId: number;
      if (client) {
        clientId = client.id;
        await db.update("clients", clientId, { updated_by: userId });
      } else {
        clientId = await db.insert("clients", { client_type: "NAO_INFORMADO", name: m.full_name ?? PLACEHOLDER_NAME, status: "Ativo", created_by: userId, updated_by: userId });
        const year = (await db.one("select to_char(now(), 'YYYY') as y"))!.y as string;
        await db.update("clients", clientId, { client_code: clientCode(year, clientId) });
      }

      if (m.phone_normalized || m.email) {
        const contact = await db.one("select * from green.client_contacts where client_id=$1 and not deleted order by is_primary desc, id limit 1", [clientId]);
        const data = { name: m.full_name, phone_original: m.phone_original, phone_normalized: m.phone_normalized, email: m.email };
        if (!contact) await db.insert("client_contacts", { ...data, client_id: clientId, is_primary: true, created_by: userId, updated_by: userId });
        else await db.update("client_contacts", contact.id, { ...onlyMissing(contact, data), updated_by: userId });
      }

      const existing = await db.one("select * from green.leads where not deleted and source_id=$1 and source_lead_id=$2 limit 1", [sourceId, m.facebook_lead_id]);
      const tracking = {
        client_id: clientId,
        source_id: sourceId,
        source_lead_id: m.facebook_lead_id,
        campaign_id: m.facebook_campaign_id,
        adset_id: m.facebook_adset_id,
        ad_id: m.facebook_ad_id,
        meta_form_id: m.facebook_form_id,
        updated_by: userId,
      };
      const notes = metaNotes(m);
      let leadId: number;
      if (existing) {
        leadId = existing.id;
        // Nunca sobrescreve o trabalho manual de um lead que já existe.
        await db.update("leads", leadId, { ...tracking, ...onlyMissing(existing, { region: m.region, notes }) });
      } else {
        const now = new Date().toISOString();
        leadId = await db.insert("leads", {
          // Webhook e sincronização deixam sem responsável: a distribuição é da triagem.
          ...tracking, region: m.region, notes, status_id: statusId, temperature: "quente", owner_id: null,
          temperature_changed_at: now, status_changed_at: now, created_by: userId,
        });
        await db.update("leads", leadId, { lead_code: leadCode(leadId) });
        await addSystemInteraction(db, leadId, "Lead capturado via Facebook Lead Ads", notes, userId);
        await audit(db, "lead", leadId, "created_meta", null, { source: SOURCE_TITLE, campaign_id: m.facebook_campaign_id }, userId);
        if (client) await flagRepeatedOpportunity(db, { clientId, leadId, origin: "meta" });
        else await flagClientMatches(db, incoming, { clientId, leadId, origin: "meta" });
      }

      await saveRaw(db, raw, { ...rawRow(m, existing ? "linked" : "created", null), green_client_id: clientId, green_lead_id: leadId });
      return existing ? "updated" : "created";
    });
  } catch (error) {
    // Registro do erro fora da transação desfeita; sem sobrescrever um lead já vinculado.
    await database
      .tx(async (db) => {
        await advisoryLock(db, `meta:lead:${m.facebook_lead_id}`);
        const raw = await rawByFacebookId(db, m.facebook_lead_id);
        if (!raw?.green_lead_id) await saveRaw(db, raw, rawRow(m, "error", "processing_error"));
      })
      .catch(() => {});
    throw error;
  }
}

// ---- Sincronização manual e reprocessamento ----

/** A Meta só devolve leads dos últimos 90 dias: sem outra escolha, busca tudo o que ela libera. */
const DEFAULT_SINCE_DAYS = 90;

export async function syncSettings(db: Db) {
  const formIds = (await getSetting(db, "green_meta_form_ids")).trim();
  return { formIds, forms: formIds.split(",").map((f) => f.trim()).filter(Boolean), sinceDays: toInt(await getSetting(db, "green_meta_since_days")) || DEFAULT_SINCE_DAYS };
}

/** G41: quais formulários e quantos dias a sincronização busca definem o que entra no CRM; a mudança fica registrada. */
export function saveSyncSettings(database: Database, input: Input, userId: number): Promise<void> {
  return database.tx(async (db) => {
    const before = await syncSettings(db);
    const formIds = String(input.green_meta_form_ids ?? "").trim();
    const sinceDays = toInt(input.green_meta_since_days) || DEFAULT_SINCE_DAYS;
    await saveSetting(db, "green_meta_form_ids", formIds);
    await saveSetting(db, "green_meta_since_days", String(sinceDays));
    await logChanges(db, "settings", 0, { form_ids: before.formIds, since_days: before.sinceDays }, { form_ids: formIds, since_days: sinceDays }, userId, "meta_settings_saved");
  });
}

interface FormTarget { id: string; name?: string; pageId?: string }

/** Todos os formulários de Lead Ads de uma página, inclusive os arquivados, que ainda podem ter leads. */
async function pageForms(env: MetaEnv, pageId: string, onPage: () => Promise<unknown>, maxPages = 50): Promise<FormTarget[]> {
  const forms: FormTarget[] = [];
  let url = graphUrl(env, [pageId, "leadgen_forms"], { fields: "id,name", limit: 100 });
  for (let page = 0; url && page < maxPages; page++) {
    const response = await graphGet(env, url);
    for (const form of (Array.isArray(response.data) ? response.data : []) as Row[]) {
      if (META_ID.test(String(form.id ?? ""))) forms.push({ id: String(form.id), name: form.name ? String(form.name) : undefined, pageId });
    }
    url = String(response.paging?.next ?? "");
    await onPage();
  }
  return forms;
}

async function formLeads(env: MetaEnv, form: FormTarget, sinceDays: number, onPage: () => Promise<unknown>, maxPages = 100): Promise<MetaLead[]> {
  const leads: MetaLead[] = [];
  let url = graphUrl(env, [form.id, "leads"], {
    limit: 100,
    fields: "id,created_time,field_data,ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,form_id,platform",
    // A Graph ignora "since" nesta consulta; o recorte por data só vale em "filtering" (D-084).
    filtering: JSON.stringify([{ field: "time_created", operator: "GREATER_THAN", value: Math.floor(Date.now() / 1000) - sinceDays * 86400 }]),
  });
  for (let page = 0; url && page < maxPages; page++) {
    const response = await graphGet(env, url);
    for (const lead of (Array.isArray(response.data) ? response.data : []) as MetaLead[]) {
      lead.form_id ||= form.id;
      lead.form_name ||= form.name;
      lead.page_id ||= form.pageId;
      leads.push(lead);
    }
    url = String(response.paging?.next ?? "");
    await onPage();
  }
  return leads;
}

/**
 * Sem Form IDs configurados, busca todos os formulários de todas as páginas. Uma página ou um formulário recusado não
 * impede os demais: conta como falha. Se nada pôde ser lido, a primeira recusa encerra a sincronização.
 */
async function fetchLeads(env: MetaEnv, forms: string[], sinceDays: number, onPage: () => Promise<unknown>): Promise<{ leads: MetaLead[]; failures: number }> {
  if (!env.accessToken || !env.pageIds.length) throw new Error("Página ou token do Facebook não configurado.");
  const leads: MetaLead[] = [];
  if (forms.length && env.pageIds.length === 1) {
    for (const id of forms) leads.push(...(await formLeads(env, { id }, sinceDays, onPage)));
    return { leads, failures: 0 };
  }
  const errors: MetaGraphError[] = [];
  const missing = new Set(forms);
  let read = 0;
  const attempt = async (run: () => Promise<void>) => {
    try {
      await run();
      read++;
    } catch (error) {
      if (!(error instanceof MetaGraphError)) throw error;
      errors.push(error);
      await onPage();
    }
  };
  for (const pageId of env.pageIds) {
    let found: FormTarget[] = [];
    await attempt(() => withPage(env, pageId, async (page) => void (found = await pageForms(page, pageId, onPage))));
    for (const form of found) {
      if (forms.length && !missing.delete(form.id)) continue;
      await attempt(() => withPage(env, pageId, async (page) => void leads.push(...(await formLeads(page, form, sinceDays, onPage)))));
    }
  }
  if (!read && errors.length) throw errors[0]!;
  return { leads, failures: errors.length + missing.size };
}

// A sincronização manual é pedida pela tela e executada pelo worker, um pedido por vez.
export const SYNC_ATTEMPTS = 3;
const SYNC_ACTIVE = "(status='queued' or (status='running' and locked_at is not null))";

/** Registra o pedido. Enquanto houver um ativo, devolve o mesmo: dois cliques não viram duas buscas. */
export function requestSync(database: Database, userId: number): Promise<{ run_id: number; status: string; already: boolean }> {
  return database.tx(async (db) => {
    await advisoryLock(db, "meta:sync");
    const active = await db.one(`select id, status from green.meta_sync_runs where ${SYNC_ACTIVE} order by id limit 1`);
    if (active) return { run_id: active.id as number, status: active.status as string, already: true };
    const id = await db.insert("meta_sync_runs", { started_at: new Date().toISOString(), status: "queued", message: "Aguardando o processador.", requested_by: userId });
    return { run_id: id, status: "queued", already: false };
  });
}

export const syncPending = async (db: Db) => !!(await db.one("select 1 from green.meta_sync_runs where status='queued' limit 1"));

/** Há aviso do webhook pronto para processar (o que espera nova tentativa não conta). */
export const eventsReady = async (db: Db) => !!(await db.one("select 1 from green.meta_webhook_events where status='pending' and available_at<=now() limit 1"));

/** Execução sem sinal há muito tempo: o processo caiu. Volta à fila, até o limite de tentativas. */
const releaseStaleSyncs = (db: Db) =>
  db.exec(
    `update green.meta_sync_runs set
            status = case when attempts >= $2 then 'failed' else 'queued' end,
            message = case when attempts >= $2 then 'Sincronização interrompida várias vezes. Peça novamente.' else 'Retomando uma sincronização interrompida.' end,
            finished_at = case when attempts >= $2 then now() end, locked_at = null
      where status='running' and locked_at < now() - make_interval(mins => $1::int)`,
    [STALE_LOCK_MINUTES, SYNC_ATTEMPTS],
  );

const claimSync = (db: Db) =>
  db.one(
    `update green.meta_sync_runs set status='running', attempts=attempts+1, locked_at=now(), started_at=now(), message='Buscando leads na Meta.',
            total=null, processed=0, created=0, updated=0, duplicate_updates=0, errors=0
      where id = (select id from green.meta_sync_runs where status='queued' order by id limit 1 for update skip locked)
      returning *`,
  );

/**
 * Executa o próximo pedido, se houver. Grava o andamento a cada lead; o número da tentativa impede que uma
 * execução dada por perdida escreva por cima da que a substituiu. Devolve null quando não havia pedido.
 */
export async function processSyncQueue(database: Database, env: MetaEnv, shouldStop: () => boolean = () => false) {
  await releaseStaleSyncs(database);
  const run = await claimSync(database);
  if (!run) return null;
  const totals = { processed: 0, created: 0, updated: 0, duplicate_updates: 0, errors: 0 };
  const save = (changes: Row) => {
    const names = Object.keys(changes);
    return database.exec(
      `update green.meta_sync_runs set ${names.map((name, i) => `${name}=$${i + 3}`).join(", ")} where id=$1 and attempts=$2 and status='running'`,
      [run.id, run.attempts, ...names.map((name) => changes[name])],
    );
  };
  const alive = () => save({ locked_at: new Date().toISOString() });
  let status: "success" | "partial" | "failed";
  let message: string;
  try {
    const { forms, sinceDays } = await syncSettings(database);
    const { leads, failures } = await fetchLeads(env, forms, sinceDays, alive);
    totals.errors += failures;
    await save({ total: leads.length, message: "Gravando os leads no CRM." });
    for (const lead of leads) {
      // Desligamento do worker: devolve o pedido sem gastar tentativa. Repetir um lead não duplica.
      if (shouldStop()) {
        await save({ status: "queued", locked_at: null, attempts: run.attempts - 1, message: "Aguardando o processador." });
        return { id: run.id as number, status: "queued" as const, ...totals };
      }
      try {
        const result = await processLead(database, lead, run.requested_by ?? 0);
        totals.processed++;
        totals[result === "duplicate" ? "duplicate_updates" : result]++;
      } catch {
        totals.errors++;
      }
      await save({ ...totals, locked_at: new Date().toISOString() });
    }
    status = totals.errors ? "partial" : "success";
    message = `processed=${totals.processed} created=${totals.created} updated=${totals.updated} duplicate_updates=${totals.duplicate_updates} errors=${totals.errors}${failures ? ` (formulários ou páginas sem acesso: ${failures})` : ""}`;
  } catch (error) {
    status = "failed";
    message = error instanceof MetaGraphError ? describeGraphFailure(error, env.timeoutMs) : "Falha na sincronização. Verifique a configuração da integração.";
    totals.errors++;
  }
  await save({ ...totals, finished_at: new Date().toISOString(), status, message, locked_at: null });
  return { id: run.id as number, status, ...totals };
}

export async function reprocessRaw(database: Database, rawId: number, userId: number): Promise<{ success: boolean; message: string }> {
  const raw = await database.one("select * from green.meta_raw_leads where id=$1 and not deleted", [rawId]);
  if (!raw) return { success: false, message: "Lead bruto não encontrado." };
  let payload: unknown = null;
  try {
    payload = JSON.parse(raw.raw_payload);
  } catch {
    /* tratado abaixo */
  }
  if (!payload || typeof payload !== "object") return { success: false, message: "Payload bruto inválido para reprocessamento." };
  try {
    return { success: true, message: `Lead reprocessado (${await processLead(database, payload as MetaLead, userId)}).` };
  } catch {
    return { success: false, message: "Falha ao reprocessar o lead." };
  }
}

// ---- Consultas das telas ----

/**
 * O payload bruto não sai nas respostas de tela. Nome e contato só para quem enxerga a oportunidade ligada
 * ou tem permissão para os contatos da Meta; o vínculo só aparece para quem enxerga a oportunidade.
 */
function rawView(w: Where, viewer: Viewer) {
  // Sem acesso ao CRM não há ficha a abrir: o vínculo não é devolvido (F02).
  const visible = can(viewer, "green_crm_view")
    ? `exists (select 1 from green.leads l where l.id=r.green_lead_id and not l.deleted and (${leadWhere(w, viewer)}))`
    : "false";
  const personal = can(viewer, "green_meta_leads_contacts") ? "true" : visible;
  const guarded = ["full_name", "phone_original", "phone_normalized", "email", "extra_fields"].map((c) => `case when ${personal} then r.${c} end as ${c}`);
  const columns = `r.id, r.facebook_lead_id, r.facebook_form_id, r.form_name, r.campaign_name, r.ad_name, r.region, r.facebook_created_time, r.imported_at,
    r.process_status, r.process_message, ${guarded.join(", ")}, case when ${visible} then r.green_lead_id end as green_lead_id, r.green_lead_id is not null as has_lead`;
  return { columns, visible, personal };
}

export function rawList(viewer: Viewer, filters: Input = {}): ListSql {
  const w = new Where();
  const view = rawView(w, viewer);
  for (const field of ["process_status", "facebook_form_id", "campaign_name"] as const) {
    const value = String(filters[field] ?? "");
    if (value) w.add(`r.${field}=${w.param(value)}`);
  }
  for (const [field, op] of [["captured_from", ">="], ["captured_to", "<="]] as const) {
    const date = parseDate(filters[field]);
    if (date) w.add(`r.facebook_created_time::date ${op} ${w.param(date)}::date`);
  }
  const search = String(filters.search ?? "");
  if (search) {
    const p = w.param(search);
    // A busca não alcança o que está oculto: senão revelaria que o contato existe.
    const personal = ["full_name", "email", "phone_normalized"].map((c) => `green.contains(r.${c},${p})`).join(" or ");
    w.add(`green.contains(r.campaign_name,${p}) or ((${view.personal}) and (${personal}))`);
  }
  restrictToPanel(w, viewer, filters, "meta");
  // A busca e a ordenação da tabela olham o resultado, já com o que está oculto em branco.
  return {
    sql: `select ${view.columns} from green.meta_raw_leads r where not r.deleted${w.and()}`,
    params: w.params,
    order: "x.id desc",
    tiebreak: "x.id desc",
    search: ["x.full_name", "x.phone_original", "x.phone_normalized", "x.email", "x.region", "x.campaign_name", "x.form_name", "x.facebook_form_id", "x.process_status", shownDate("coalesce(x.facebook_created_time, x.imported_at)")],
    sorts: {
      captured: "coalesce(x.facebook_created_time, x.imported_at)", full_name: "green.fold(x.full_name)", phone: "x.phone_normalized",
      email: "lower(x.email)", region: "green.fold(x.region)", campaign_name: "green.fold(x.campaign_name)",
      form_name: "green.fold(x.form_name)", process_status: "x.process_status",
    },
  };
}

export const listRaw = (db: Db, viewer: Viewer, filters: Input = {}) => all(db, rawList(viewer, filters));

export function getRaw(db: Db, viewer: Viewer, id: number) {
  const w = new Where();
  const key = w.param(id);
  const view = rawView(w, viewer);
  return db.one(
    `select ${view.columns}, case when ${view.visible} then (select lead_code from green.leads where id=r.green_lead_id) end as lead_code
       from green.meta_raw_leads r where r.id=${key} and not r.deleted`,
    w.params,
  );
}

export async function overview(db: Db) {
  const summary = (await db.one(
    `select count(*) as total, count(*) filter (where process_status='created') as created, count(*) filter (where process_status='linked') as linked,
            count(*) filter (where process_status='error') as errors, count(*) filter (where process_status='pending') as pending
       from green.meta_raw_leads where not deleted`,
  ))!;
  const runs = await db.query("select * from green.meta_sync_runs order by started_at desc nulls last, id desc limit 8");
  const campaigns = await db.query("select distinct campaign_name from green.meta_raw_leads where not deleted and coalesce(campaign_name,'')<>'' order by campaign_name");
  const forms = await db.query(
    `select facebook_form_id, max(form_name) as form_name from green.meta_raw_leads
      where not deleted and coalesce(facebook_form_id,'')<>'' group by facebook_form_id order by form_name`,
  );
  return {
    summary: { ...summary, duplicated: runs[0]?.duplicate_updates ?? 0 },
    last_run: runs[0] ?? null,
    // Há quanto tempo o processador deu sinal: sem ele, um pedido fica parado na fila.
    worker_seconds_ago: ((await db.one("select extract(epoch from now() - beat_at)::int as s from green.worker_heartbeats where worker_name='meta-leads'"))?.s ?? null) as number | null,
    campaigns: campaigns.map((c) => c.campaign_name as string),
    forms: forms.map((f) => ({ id: f.facebook_form_id as string, label: (f.form_name || f.facebook_form_id) as string })),
  };
}

export async function queueStats(db: Db) {
  const queue = (await db.one(
    `select count(*) filter (where status='pending') as pending, count(*) filter (where status='processing') as processing,
            count(*) filter (where status='failed') as failed,
            coalesce(extract(epoch from now() - min(created_at) filter (where status in ('pending','processing'))), 0)::int as oldest_seconds
       from green.meta_webhook_events`,
  ))!;
  const worker = await db.one(
    `select beat_at, processed, errors, extract(epoch from now() - beat_at)::int as seconds_ago
       from green.worker_heartbeats where worker_name='meta-leads'`,
  );
  return { ...queue, worker };
}

export const heartbeat = (db: Db, processed: number, errors: number, starting = false) =>
  db.query(
    `insert into green.worker_heartbeats (worker_name, processed, errors) values ('meta-leads', $1, $2)
     on conflict (worker_name) do update set beat_at=now(), processed=green.worker_heartbeats.processed + $1,
       errors=green.worker_heartbeats.errors + $2, started_at=case when $3 then now() else green.worker_heartbeats.started_at end`,
    [processed, errors, starting],
  );
