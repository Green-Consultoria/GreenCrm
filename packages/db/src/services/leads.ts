/** Porte de Green_leads (controller) e Green_leads_model (R011–R026). */
import { digits, formatDate, normalizeDocument, normalizeEmail, normalizePhone, parseDate, parseDateTimeInput, parseMoney, parseTaskDue, text, toInt, validMonth, INTERNAL_NOTE } from "@green/domain";
import { likeTerm, Where, type Db, type Row } from "../db";
import { BusinessError, notFound } from "../errors";
import type { Viewer } from "../viewer";
import { audit, logChanges } from "./audit";
import { statusIdByTitle } from "./catalog";
import { findExistingClient, flagClientMatches, flagRepeatedOpportunity, PLACEHOLDER_NAME, type Incoming } from "./identity";
import { restrictToPanel } from "./panel";
import { guardClient, leadWhere, requireAssignee, sharedBeyond, teamOf } from "./scope";
import { checkTransition, getStatus, transitionLead } from "./status";

export type Input = Record<string, unknown>;

// Contato principal exibido (o GROUP BY do legado escolhia um só).
const PRIMARY_CONTACT = `left join lateral (
    select phone_normalized, phone_original, email from green.client_contacts
     where client_id=c.id and not deleted and is_primary order by id limit 1
  ) ct on true`;

const LEAD_COLUMNS = `l.*, c.client_code, c.name as client_name, c.legal_name, c.client_type, c.document_type, c.document_number,
    ct.phone_normalized, ct.phone_original, ct.email, st.title as status_title, so.title as source_title, op.name as operator_name,
    nullif(trim(u.first_name || ' ' || u.last_name), '') as owner_name`;

const STATUS_JOIN = "left join green.lead_statuses st on st.id=l.status_id and not st.deleted";
const OWNER_JOIN = "left join green.profiles u on u.id=l.owner_id and not u.deleted";
const LEAD_JOINS = `join green.clients c on c.id=l.client_id
  ${PRIMARY_CONTACT}
  ${STATUS_JOIN}
  left join green.sources so on so.id=l.source_id and not so.deleted
  left join green.operators op on op.id=l.current_operator_id and not op.deleted
  ${OWNER_JOIN}`;
const LEAD_FROM = `from green.leads l ${LEAD_JOINS}`;
/** Só o que a ordenação consulta: os nomes e o contato são buscados apenas para a página. */
const LEAD_SORT_FROM = `from green.leads l join green.clients c on c.id=l.client_id ${STATUS_JOIN} ${OWNER_JOIN}`;
/** Só o que os filtros consultam: contar não precisa montar contato, etapa nem responsável. */
const LEAD_COUNT_FROM = "from green.leads l join green.clients c on c.id=l.client_id";

/**
 * Oportunidades em que o termo aparece (nome, códigos, e-mail ou telefone). Não aplica acesso: o resultado só
 * estreita o recorte de quem consulta depois. Executada uma vez por pedido, um ramo por índice.
 */
export async function findLeadIds(db: Db, search: unknown): Promise<number[] | null> {
  const term = String(search ?? "");
  if (!term) return null;
  // Só o nome precisa ignorar acento; códigos e e-mail bastam em minúsculas e o telefone é só dígito.
  const byClient = (condition: string) => `select l.id from green.clients c join green.leads l on l.client_id=c.id where ${condition}`;
  const byContact = (condition: string) =>
    `select l.id from green.client_contacts k join green.leads l on l.client_id=k.client_id where not k.deleted and k.is_primary and ${condition}`;
  const rows = await db.query<{ id: number }>(
    `select l.id from green.leads l where lower(l.lead_code) like lower($1)
     union ${byClient("green.fold(c.name) like green.fold($1)")}
     union ${byClient("lower(c.client_code) like lower($1)")}
     union ${byContact("lower(k.email) like lower($1)")}
     union ${byContact("k.phone_normalized like $2")}`,
    [likeTerm(term), likeTerm(digits(term) || term)],
  );
  return rows.map((r) => r.id);
}

/** Filtros da tela somados ao alcance de quem pede. `found` é o resultado de `findLeadIds`. */
function leadFilters(viewer: Viewer, filters: Input, found: number[] | null): Where {
  const w = new Where();
  w.add(leadWhere(w, viewer));
  for (const [field, column] of [["id", "l.id"], ["client_id", "l.client_id"], ["status_id", "l.status_id"], ["source_id", "l.source_id"], ["operator_id", "l.current_operator_id"], ["renewal_month", "l.renewal_month"], ["lives_qty", "l.lives_qty"], ["owner_id", "l.owner_id"]] as const) {
    const value = toInt(filters[field]);
    if (value) w.add(`${column}=${w.param(value)}`);
  }
  if (toInt(filters.unassigned)) w.add("l.owner_id is null");
  const temperature = text(filters.temperature);
  if (temperature) w.add(`l.temperature=${w.param(temperature)}`);

  for (const [field, column] of [["client_code", "c.client_code"], ["client_name", "c.name"], ["plan", "l.current_plan_name"], ["ages", "l.ages_text"], ["region", "l.region"], ["hospital", "l.preferred_hospital_text"], ["notes", "l.notes"]] as const) {
    const value = String(filters[field] ?? "");
    if (value) w.add(`green.contains(${column}, ${w.param(value)})`);
  }
  const contact = (condition: string) => `exists (select 1 from green.client_contacts x where x.client_id=c.id and not x.deleted and x.is_primary and ${condition})`;
  const email = String(filters.email ?? "");
  if (email) w.add(contact(`green.contains(x.email, ${w.param(email)})`));
  const document = String(filters.document_number ?? "");
  if (document) w.add(`green.contains(c.document_number, ${w.param(digits(document) || document)})`);
  const phone = String(filters.phone ?? "");
  if (phone) w.add(contact(`green.contains(x.phone_normalized, ${w.param(digits(phone) || phone)})`));

  for (const [field, column, op] of [["current_paid_min", "l.current_paid_value", ">="], ["current_paid_max", "l.current_paid_value", "<="], ["proposed_min", "l.proposed_value", ">="], ["proposed_max", "l.proposed_value", "<="]] as const) {
    const amount = parseMoney(filters[field]);
    if (amount !== null) w.add(`${column} ${op} ${w.param(amount)}::numeric`);
  }

  if (found) w.add(`l.id = any(${w.param(found)}::int[])`);
  restrictToPanel(w, viewer, filters, "leads");
  return w;
}

/** Colunas pelas quais a lista pode ser ordenada: a expressão e o tipo com que o cursor volta. */
export const LEAD_SORTS = {
  id: ["l.id", "int"],
  client_name: ["green.fold(c.name)", "text"],
  status_title: ["st.sort", "int"],
  temperature: ["case l.temperature when 'quente' then 1 when 'morno' then 2 when 'frio' then 3 else 4 end", "int"],
  owner_name: ["green.fold(nullif(trim(u.first_name || ' ' || u.last_name), ''))", "text"],
  next_followup_at: ["l.next_followup_at", "timestamp"],
  proposed_value: ["l.proposed_value", "numeric"],
  current_paid_value: ["l.current_paid_value", "numeric"],
  renewal_month: ["l.renewal_month", "int"],
  created_at: ["l.created_at", "timestamptz"],
} as const;

/** Colunas sempre preenchidas: sem o tratamento de vazios, a ordem sai direto do índice. */
const FILLED: ReadonlySet<string> = new Set(["id", "client_name"]);
export const PAGE_SIZE = 25;
const MAX_PAGE = 100;

type Cursor = [sort: string, dir: string, empty: number, value: string | null, id: number];

const encodeCursor = (cursor: Cursor) => Buffer.from(JSON.stringify(cursor)).toString("base64url");

function decodeCursor(value: unknown, sort: string, dir: string): Cursor | null {
  if (!value) return null;
  try {
    const cursor = JSON.parse(Buffer.from(String(value), "base64url").toString("utf8")) as Cursor;
    if (cursor[0] === sort && cursor[1] === dir && Number.isInteger(cursor[4])) return cursor;
  } catch {
    /* tratado abaixo */
  }
  throw new BusinessError("Página inválida. Volte ao início da lista.");
}

/** Soma das propostas por etapa, no mesmo recorte e na mesma busca das listas. */
export async function proposedByStatus(db: Db, viewer: Viewer, found: number[] | null) {
  const w = leadFilters(viewer, {}, found);
  const rows = await db.query<{ status_id: number; value: string }>(
    `select l.status_id, coalesce(sum(l.proposed_value),0)::text as value ${LEAD_COUNT_FROM} where not l.deleted${w.and()} group by l.status_id`,
    w.params,
  );
  return new Map(rows.map((r) => [r.status_id, r.value]));
}

/** Lista paginada: o total e a página respeitam o mesmo recorte; vazios vão para o fim; o id desempata. */
export async function pageLeads(db: Db, viewer: Viewer, filters: Input = {}, options: { max?: number; found?: number[] | null } = {}) {
  const sort = Object.hasOwn(LEAD_SORTS, String(filters.sort)) ? (String(filters.sort) as keyof typeof LEAD_SORTS) : "id";
  const dir = filters.dir === "asc" ? "asc" : "desc";
  const limit = Math.min(Math.max(toInt(filters.limit) || PAGE_SIZE, 1), options.max ?? MAX_PAGE);
  const found = options.found !== undefined ? options.found : await findLeadIds(db, filters.search);
  const [expr, type] = LEAD_SORTS[sort];

  const counting = leadFilters(viewer, filters, found);
  const total = (await db.one(`select count(*) as total ${LEAD_COUNT_FROM} where not l.deleted${counting.and()}`, counting.params))!.total as number;

  const w = leadFilters(viewer, filters, found);
  const cursor = decodeCursor(filters.cursor, sort, dir);
  if (cursor) {
    const [, , empty, value, id] = cursor;
    const op = dir === "asc" ? ">" : "<";
    const last = w.param(id);
    if (sort === "id") w.add(`l.id ${op} ${last}`);
    else if (empty) w.add(`(${expr}) is null and l.id ${op} ${last}`);
    else {
      const v = `${w.param(value)}::${type}`;
      const after = `(${expr}) ${op} ${v} or ((${expr}) = ${v} and l.id ${op} ${last})`;
      w.add(FILLED.has(sort) ? after : `(${expr}) is null or ${after}`);
    }
  }
  const order = sort === "id" ? `l.id ${dir}` : `${FILLED.has(sort) ? "" : `((${expr}) is null), `}(${expr}) ${dir}, l.id ${dir}`;
  const rows = await db.query(
    `with pagina as materialized (
       select l.id, (${expr})::text as sort_value ${LEAD_SORT_FROM} where not l.deleted${w.and()} order by ${order} limit ${limit + 1}
     )
     select ${LEAD_COLUMNS}, pagina.sort_value from pagina join green.leads l on l.id=pagina.id ${LEAD_JOINS} order by ${order}`,
    w.params,
  );
  const page = rows.slice(0, limit);
  const tail = page.at(-1);
  const next = rows.length > limit && tail ? encodeCursor([sort, dir, tail.sort_value === null ? 1 : 0, tail.sort_value, tail.id]) : null;
  return { data: page.map(({ sort_value: _, ...row }) => row), total, next_cursor: next, limit, sort, dir };
}

export const EXPORT_LIMIT = 10_000;

/** Exportação: o mesmo recorte da lista, sem paginar, com registro de quem levou e quantas linhas. */
export async function exportLeads(db: Db, viewer: Viewer, filters: Input = {}) {
  const w = leadFilters(viewer, filters, await findLeadIds(db, filters.search));
  // Seleção da tela: estreita o recorte, nunca o amplia.
  if (filters.ids !== undefined) w.add(`l.id = any(${w.param(String(filters.ids).split(",").map(toInt).filter((id) => id > 0))}::int[])`);
  const rows = await db.query(`select ${LEAD_COLUMNS} ${LEAD_FROM} where not l.deleted${w.and()} order by l.id desc limit ${EXPORT_LIMIT + 1}`, w.params);
  if (rows.length > EXPORT_LIMIT) throw new BusinessError(`A exportação passa de ${EXPORT_LIMIT} linhas. Use os filtros para reduzir o recorte.`, 422);
  // Os valores dos filtros podem ter nome ou telefone: o registro guarda só quais foram usados.
  const used = Object.entries(filters).filter(([, value]) => String(value ?? "") !== "").map(([key]) => key);
  await audit(db, "lead", 0, "leads_exported", null, { total: rows.length, filtros: used }, viewer.id);
  return rows;
}

/** `archived` inclui as excluídas, só para leitura de histórico: nenhuma gravação usa essa opção. */
export async function getLead(db: Db, viewer: Viewer, id: number, { archived = false } = {}): Promise<Row | null> {
  if (id <= 0) return null;
  const w = new Where();
  const key = w.param(id);
  w.add(leadWhere(w, viewer));
  return db.one(`select ${LEAD_COLUMNS} ${LEAD_FROM} where ${archived ? "true" : "not l.deleted"} and l.id=${key}${w.and()}`, w.params);
}

export async function requireLead(db: Db, viewer: Viewer, id: number, { lock = false } = {}): Promise<Row> {
  if (lock && id > 0) await db.query("select id from green.leads where id=$1 for update", [id]);
  const lead = await getLead(db, viewer, id);
  if (!lead) throw notFound("Lead não encontrado.");
  return lead;
}

export const clientCode = (year: string, id: number) => `CLI-${year}-${String(id).padStart(6, "0")}`;
export const leadCode = (id: number) => `GREEN-${String(id).padStart(6, "0")}`;

const TEMPERATURE = new Set(["quente", "morno", "frio", "sem_classificacao"]);
const TRACKED = ["current_operator_id", "current_plan_name", "desired_plan_type", "lives_qty", "renewal_month", "current_paid_value", "proposed_value", "region", "preferred_hospital_text", "notes"];
const IDENTITY = ["client_type", "name", "legal_name", "document_type", "document_number"];

export async function saveLead(database: Db, viewer: Viewer, input: Input): Promise<number> {
  const userId = viewer.id;
  const name = String(input.name ?? "").trim();
  if (!name) throw new BusinessError("Informe o nome.");

  return database.tx(async (db) => {
    const id = toInt(input.id);
    const oldLead = id ? await requireLead(db, viewer, id, { lock: true }) : null;
    const document = normalizeDocument(input.document_number);
    const phoneOriginal = String(input.phone ?? "").trim();
    const phone = normalizePhone(phoneOriginal);
    const email = normalizeEmail(input.email);
    const year = (await db.one("select to_char(now(), 'YYYY') as y"))!.y as string;

    const explicitClient = toInt(input.client_id);
    const incoming: Incoming = { name, documentType: document.documentType, documentNumber: document.documentNumber, phone, email };
    let existing: Row | null = null;
    if (explicitClient) {
      // O cadastro da própria oportunidade sempre vale; outro precisa estar no alcance.
      existing = explicitClient === oldLead?.client_id
        ? await db.one("select * from green.clients where id=$1 and not deleted", [explicitClient])
        : await guardClient(db, viewer, explicitClient);
      if (!existing) throw new BusinessError("Cliente inválido.");
    } else {
      existing = await findExistingClient(db, incoming, viewer);
    }
    let clientId: number = explicitClient || existing?.id || 0;
    // D-002: cliente localizado por deduplicação (não editado) não tem dados apagados por campos vazios.
    const matched = !explicitClient && !oldLead && !!existing;

    const legalName = text(input.legal_name);
    const clientData: Row = {
      client_type: ["PF", "PJ", "NAO_INFORMADO"].includes(String(input.client_type)) ? input.client_type : "NAO_INFORMADO",
      // Cadastro achado pela deduplicação mantém o nome: corrigir identidade é edição explícita.
      name: matched && existing!.name !== PLACEHOLDER_NAME ? undefined : name,
      legal_name: matched && !legalName ? undefined : legalName,
      document_type: matched && !document.documentNumber ? undefined : document.documentType,
      document_number: matched && !document.documentNumber ? undefined : document.documentNumber || null,
      status: "Ativo",
      updated_by: userId,
      deleted: false,
    };
    const code = String(input.client_code ?? "").trim();
    if (code) clientData.client_code = code;
    if (matched && clientData.client_type === "NAO_INFORMADO") delete clientData.client_type;

    const identity = (row: Row) => Object.fromEntries(IDENTITY.map((k) => [k, row[k] ?? null]));
    const changedIdentity = !!existing && IDENTITY.some((k) => clientData[k] !== undefined && (clientData[k] ?? null) !== (existing![k] ?? null));
    if (changedIdentity && (await sharedBeyond(db, viewer, clientId))) {
      throw new BusinessError("Este cadastro também é usado fora da sua carteira. Peça a alteração de nome ou documento a quem tem acesso geral.", 403);
    }

    if (clientId) await db.update("clients", clientId, clientData);
    else clientId = await db.insert("clients", { ...clientData, created_by: userId });
    await db.exec("update green.clients set client_code=$2 where id=$1 and coalesce(client_code,'')=''", [clientId, clientCode(year, clientId)]);
    if (changedIdentity) await logChanges(db, "client", clientId, identity(existing!), identity({ ...existing!, ...JSON.parse(JSON.stringify(clientData)) }), userId, "client_updated");

    if (phone || email) {
      const contact = await db.one("select id from green.client_contacts where client_id=$1 and not deleted order by is_primary desc, id limit 1", [clientId]);
      const keep = matched && !!contact;
      const contactData: Row = {
        client_id: clientId,
        phone_original: keep && !phoneOriginal ? undefined : phoneOriginal || null,
        phone_normalized: keep && !phone ? undefined : phone,
        email: keep && !email ? undefined : email,
        is_primary: true,
        updated_by: userId,
        deleted: false,
      };
      if (contact) await db.update("client_contacts", contact.id, contactData);
      else await db.insert("client_contacts", { ...contactData, created_by: userId });
    }

    const statusId = toInt(input.status_id) || oldLead?.status_id || (await statusIdByTitle(db, "Novo"));
    const temperature = TEMPERATURE.has(String(input.temperature)) ? String(input.temperature) : "sem_classificacao";
    const temperatureChanged = !!oldLead && oldLead.temperature !== temperature;
    const now = (await db.one("select now()::text as now"))!.now as string;

    const data: Row = {
      client_id: clientId,
      source_id: toInt(input.source_id) || 1,
      source_lead_id: text(input.source_lead_id),
      temperature,
      current_operator_id: toInt(input.current_operator_id) || null,
      current_plan_name: text(input.current_plan_name),
      desired_plan_type: text(input.desired_plan_type),
      lives_qty: toInt(input.lives_qty) || null,
      ages_text: text(input.ages_text),
      renewal_month: validMonth(input.renewal_month),
      current_paid_value: parseMoney(input.current_paid_value),
      proposed_value: parseMoney(input.proposed_value),
      region: text(input.region),
      preferred_hospital_text: text(input.preferred_hospital_text),
      notes: text(input.notes),
      // D-003: o formulário não envia o follow-up; o PHP apagava a data agendada a cada edição.
      next_followup_at: "next_followup_at" in input ? parseDateTimeInput(input.next_followup_at) : undefined,
      temperature_changed_at: !oldLead || temperatureChanged ? now : undefined,
      updated_by: userId,
      deleted: false,
    };

    let leadId = id;
    if (oldLead) {
      // O responsável só muda por transferência; o status, pelo mesmo caminho do funil.
      await db.update("leads", id, data);
      if (statusId && statusId !== (oldLead.status_id ?? 0)) await transitionLead(db, oldLead, statusId, input.lost_reason, userId);
      if (temperatureChanged) await audit(db, "lead", id, "temperature_changed", { temperature: oldLead.temperature }, { temperature }, userId);
      const before = Object.fromEntries(TRACKED.map((k) => [k, oldLead[k] ?? null]));
      const after = Object.fromEntries(TRACKED.map((k) => [k, data[k] ?? null]));
      await logChanges(db, "lead", id, before, after, userId, "updated");
    } else {
      const status = statusId ? await getStatus(db, statusId) : null;
      const lostReason = status ? await checkTransition(db, null, status, input.lost_reason) : "";
      const owner = userId || null;
      leadId = await db.insert("leads", {
        ...data,
        status_id: statusId,
        status_changed_at: now,
        lost_reason: lostReason || null,
        owner_id: owner,
        team_id: await teamOf(db, owner),
        assigned_at: owner ? now : null,
        created_by: userId,
      });
      await db.update("leads", leadId, { lead_code: leadCode(leadId) });
      await audit(db, "lead", leadId, "created", null, { lead_code: leadCode(leadId), status_id: statusId, temperature }, userId);
      // Quem escolheu o cliente já decidiu; o que o sistema deduziu passa pela triagem (G21).
      if (!existing) await flagClientMatches(db, incoming, { clientId, leadId, origin: "manual" });
      else if (matched) await flagRepeatedOpportunity(db, { clientId, leadId, origin: "manual" });
    }
    return leadId;
  });
}

const OPEN_TASKS = "lead_id=$1 and not deleted and status in ('aberta','em_andamento')";

/** O que fica para trás ao excluir: tarefas abertas pedem destino; vendas e cotações ficam no histórico. */
export async function archiveImpact(db: Db, id: number) {
  return (await db.one(
    `select (select count(*) from green.tasks where ${OPEN_TASKS}) as open_tasks,
            (select count(*) from green.sales where lead_id=$1 and not deleted and status not in ('Cancelada','Estornada')) as sales,
            (select count(*) from green.quotes where lead_id=$1 and not deleted) as quotes`,
    [id],
  ))! as { open_tasks: number; sales: number; quotes: number };
}

export async function archivePreview(db: Db, viewer: Viewer, id: number) {
  const lead = await requireLead(db, viewer, id);
  return { lead_code: lead.lead_code, client_name: lead.client_name, ...(await archiveImpact(db, id)) };
}

/** O que fazer com as tarefas abertas: cancelar, ou soltar da oportunidade e manter com quem responde. */
const TASK_DESTINATIONS = ["cancelar", "desvincular"] as const;

export async function deleteLead(database: Db, viewer: Viewer, id: number, destination?: unknown): Promise<void> {
  if (!id) throw new BusinessError("Lead invalido.");
  await database.tx(async (db) => {
    await requireLead(db, viewer, id, { lock: true });
    const impact = await archiveImpact(db, id);
    const tasks = TASK_DESTINATIONS.find((d) => d === destination);
    if (impact.open_tasks && !tasks) {
      throw new BusinessError(`Há ${impact.open_tasks} tarefa(s) aberta(s): escolha o que fazer com elas antes de excluir.`, 422, { require_tasks: true, ...impact });
    }
    if (impact.open_tasks) {
      const change = tasks === "cancelar" ? "status='cancelada'" : "lead_id=null";
      await db.exec(`update green.tasks set ${change}, updated_by=$2 where ${OPEN_TASKS}`, [id, viewer.id]);
    }
    await db.exec("update green.leads set deleted=true, updated_by=$2 where id=$1", [id, viewer.id]);
    await audit(db, "lead", id, "deleted", null, { ...impact, tarefas: impact.open_tasks ? tasks : null }, viewer.id);
  });
}

// ---- Contatos, vidas, interações e tarefas da ficha ----

export const getContact = (db: Db, id: number) => db.one("select * from green.client_contacts where id=$1 and not deleted", [id]);

const PROTECTED_CONTACT = "Este cadastro também é usado fora da sua carteira: acrescente um contato novo ou peça a alteração a quem tem acesso geral.";

export async function saveContact(database: Db, viewer: Viewer, input: Input): Promise<number> {
  const userId = viewer.id;
  const clientId = toInt(input.client_id);
  if (!clientId) throw new BusinessError("Cliente invalido.");
  return database.tx(async (db) => {
    await guardClient(db, viewer, clientId, "Cliente invalido.");
    // A trava no cliente serializa duas trocas simultâneas do contato principal.
    await db.query("select 1 from green.clients where id=$1 for update", [clientId]);
    const id = toInt(input.id);
    const data: Row = {
      client_id: clientId,
      name: text(input.name),
      role: text(input.role),
      phone_original: text(input.phone),
      phone_normalized: normalizePhone(input.phone),
      email: normalizeEmail(input.email),
      is_primary: input.is_primary === true || toInt(input.is_primary) === 1,
      updated_by: userId,
      deleted: false,
    };
    const current = id ? await getContact(db, id) : null;
    if (id && (!current || current.client_id !== clientId)) throw notFound("Contato invalido.");
    if ((current || data.is_primary) && (await sharedBeyond(db, viewer, clientId))) throw new BusinessError(PROTECTED_CONTACT, 403);
    if (id) await db.update("client_contacts", id, data);
    const saveId = id || (await db.insert("client_contacts", { ...data, created_by: userId }));
    if (data.is_primary) {
      await db.exec("update green.client_contacts set is_primary=false, updated_by=$3 where client_id=$1 and id<>$2 and is_primary and not deleted", [clientId, saveId, userId]);
    }
    return saveId;
  });
}

export async function deleteContact(database: Db, viewer: Viewer, id: number): Promise<void> {
  await database.tx(async (db) => {
    const contact = id ? await getContact(db, id) : null;
    if (!contact) throw new BusinessError("Contato invalido.");
    await guardClient(db, viewer, contact.client_id, "Contato invalido.");
    if (await sharedBeyond(db, viewer, contact.client_id)) throw new BusinessError(PROTECTED_CONTACT, 403);
    await db.exec("update green.client_contacts set deleted=true, updated_by=$2 where id=$1", [id, viewer.id]);
  });
}

export async function saveLife(database: Db, viewer: Viewer, leadId: number, input: Input): Promise<number> {
  const userId = viewer.id;
  return database.tx(async (db) => {
    await requireLead(db, viewer, leadId);
    const id = toInt(input.id);
    const data: Row = {
      lead_id: leadId,
      name: text(input.name),
      age: toInt(input.age) || null,
      birth_date: parseDate(input.birth_date),
      relationship: text(input.relationship),
      updated_by: userId,
      deleted: false,
    };
    if (!id) return db.insert("lead_lives", { ...data, created_by: userId });
    if (!(await db.one("select 1 from green.lead_lives where id=$1 and lead_id=$2 and not deleted", [id, leadId]))) throw notFound("Vida não encontrada.");
    await db.update("lead_lives", id, data);
    return id;
  });
}

export async function saveInteraction(database: Db, viewer: Viewer, leadId: number, input: Input): Promise<number> {
  const userId = viewer.id;
  const subject = String(input.subject ?? "").trim();
  if (!leadId || !subject) throw new BusinessError("Informe o lead e o assunto.");
  const next = parseDateTimeInput(input.next_followup_at);
  return database.tx(async (db) => {
    await requireLead(db, viewer, leadId);
    const id = await db.insert("interactions", {
      lead_id: leadId,
      interaction_type: text(input.interaction_type) ?? "manual",
      subject,
      description: text(input.description),
      created_by: userId,
      updated_by: userId,
    });
    // Nota interna não é contato: o relógio do primeiro atendimento e do "sem contato" continua.
    if (text(input.interaction_type) !== INTERNAL_NOTE) {
      await db.exec("update green.leads set last_interaction_at=now(), first_contact_at=coalesce(first_contact_at, now()) where id=$1", [leadId]);
    }
    if (next) await db.exec("update green.leads set next_followup_at=$2, updated_by=$3 where id=$1", [leadId, next, userId]);
    await audit(db, "lead", leadId, "interaction_added", null, { subject, ...(next && { next_followup_at: next }) }, userId);
    return id;
  });
}

/** Datas guardadas e digitadas chegam com precisões diferentes: compara até o minuto. */
export const sameMoment = (stored: string | null, typed: string | null) =>
  (stored ?? "").slice(0, 16) === (typed?.length === 10 ? `${typed} 00:00` : (typed ?? "").slice(0, 16));

/** Mudar uma data combinada é reagendar: só grava com o motivo. */
export function requireReason(value: unknown): string {
  const reason = String(value ?? "").trim().slice(0, 255).trim();
  if (!reason) throw new BusinessError("Informe o motivo do reagendamento.", 422, { require_reason: true });
  return reason;
}

/**
 * Retorno marcado na oportunidade: registrar o que aconteceu (e, se for o caso, a próxima data) ou só reagendar.
 * Sem nova data, o retorno sai da fila. Mudar a data sem contar o que houve pede o motivo.
 */
export async function recordFollowup(database: Db, viewer: Viewer, leadId: number, input: Input): Promise<void> {
  const userId = viewer.id;
  const subject = String(input.subject ?? "").trim();
  const next = parseDateTimeInput(input.next_followup_at);
  if (!subject && !next) throw new BusinessError("Informe o que aconteceu ou a nova data.");
  await database.tx(async (db) => {
    const lead = await requireLead(db, viewer, leadId, { lock: true });
    const previous: string | null = lead.next_followup_at;
    const reason = !subject && previous && !sameMoment(previous, next) ? requireReason(input.reason) : "";
    if (reason) await addSystemInteraction(db, leadId, "Retorno reagendado", `De ${formatDate(previous, true)} para ${formatDate(next, true)}. Motivo: ${reason}`, userId);
    if (subject) {
      await db.insert("interactions", { lead_id: leadId, interaction_type: "retorno", subject, description: text(input.description), created_by: userId, updated_by: userId });
      await db.exec("update green.leads set last_interaction_at=now(), first_contact_at=coalesce(first_contact_at, now()) where id=$1", [leadId]);
    }
    await db.exec("update green.leads set next_followup_at=$2, updated_by=$3 where id=$1", [leadId, next, userId]);
    await audit(db, "lead", leadId, subject ? "followup_done" : "followup_rescheduled", { next_followup_at: lead.next_followup_at }, { next_followup_at: next, subject: subject || null, ...(reason && { reason }) }, userId);
  });
}

/** Tarefa encerrada atende o retorno que já venceu até o prazo dela; data marcada para depois continua. */
export async function settleFollowup(db: Db, taskId: number, userId: number): Promise<void> {
  const settled = await db.query<{ id: number }>(
    `update green.leads l set updated_by=$2,
            next_followup_at=(select min(o.due_date) from green.tasks o where o.lead_id=l.id and not o.deleted and o.status in ('aberta','em_andamento') and o.purpose<>'interna')
       from green.tasks done
      where done.id=$1 and done.status in ('concluida','cancelada') and l.id=done.lead_id
        and l.next_followup_at <= greatest(done.due_date, now())
      returning l.id`,
    [taskId, userId],
  );
  for (const lead of settled) await audit(db, "lead", lead.id, "followup_settled", null, { task_id: taskId }, userId);
}

export const addSystemInteraction = (db: Db, leadId: number, subject: string, description: string, userId: number) =>
  db.insert("interactions", { lead_id: leadId, interaction_type: "system", subject, description, created_by: userId });

export const validPriority = (p: unknown) => (["baixa", "media", "alta", "urgente"].includes(String(p)) ? String(p) : "media");

/** save_task (tarefa criada a partir da ficha ou do funil). */
export async function saveLeadTask(database: Db, viewer: Viewer, leadId: number, input: Input): Promise<number> {
  const userId = viewer.id;
  const title = String(input.title ?? "").trim();
  if (!leadId || !title) throw new BusinessError("Informe o lead e o titulo.");
  return database.tx(async (db) => {
    const lead = await requireLead(db, viewer, leadId);
    const responsible = toInt(input.responsible_id) || userId;
    if (responsible !== userId) await requireAssignee(db, viewer, responsible);
    const id = await db.insert("tasks", {
      lead_id: leadId,
      client_id: lead.client_id,
      title,
      description: text(input.description),
      due_date: parseTaskDue(input.due_date),
      responsible_id: responsible,
      priority: validPriority(input.priority),
      status: "aberta",
      purpose: input.purpose === "interna" ? "interna" : "contato",
      notes: text(input.notes),
      created_by: userId,
      updated_by: userId,
    });
    await audit(db, "lead", leadId, "task_created", null, { task_id: id, title }, userId);
    return id;
  });
}
