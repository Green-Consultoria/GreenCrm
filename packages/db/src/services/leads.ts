/** Porte de Green_leads (controller) e Green_leads_model (R011–R026). */
import { digits, normalizeDocument, normalizeEmail, normalizePhone, parseDate, parseDateTimeInput, parseMoney, parseTaskDue, text, toInt, validMonth } from "@green/domain";
import { Where, type Db, type Row } from "../db";
import { BusinessError, notFound } from "../errors";
import { audit, logChanges } from "./audit";
import { statusIdByTitle } from "./catalog";

export type Input = Record<string, unknown>;

// Contato principal exibido (o GROUP BY do legado escolhia um só).
const PRIMARY_CONTACT = `left join lateral (
    select phone_normalized, phone_original, email from green.client_contacts
     where client_id=c.id and not deleted and is_primary order by id limit 1
  ) ct on true`;

const LEAD_SELECT = `select l.*, c.client_code, c.name as client_name, c.legal_name, c.client_type, c.document_type, c.document_number,
    ct.phone_normalized, ct.phone_original, ct.email, st.title as status_title, so.title as source_title, op.name as operator_name,
    nullif(trim(u.first_name || ' ' || u.last_name), '') as owner_name
  from green.leads l
  join green.clients c on c.id=l.client_id
  ${PRIMARY_CONTACT}
  left join green.lead_statuses st on st.id=l.status_id and not st.deleted
  left join green.sources so on so.id=l.source_id and not so.deleted
  left join green.operators op on op.id=l.current_operator_id and not op.deleted
  left join green.profiles u on u.id=l.owner_id and not u.deleted`;

export async function listLeads(db: Db, filters: Input = {}) {
  const w = new Where();
  for (const [field, column] of [["id", "l.id"], ["client_id", "l.client_id"], ["status_id", "l.status_id"], ["source_id", "l.source_id"], ["operator_id", "l.current_operator_id"], ["renewal_month", "l.renewal_month"], ["lives_qty", "l.lives_qty"]] as const) {
    const value = toInt(filters[field]);
    if (value) w.add(`${column}=${w.param(value)}`);
  }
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

  const search = String(filters.search ?? "");
  if (search) {
    const term = w.param(search);
    const phoneTerm = w.param(digits(search) || search);
    w.add(`green.contains(l.lead_code, ${term}) or green.contains(c.name, ${term})
      or ${contact(`(green.contains(x.email, ${term}) or green.contains(x.phone_normalized, ${phoneTerm}))`)}`);
  }
  return db.query(`${LEAD_SELECT} where not l.deleted${w.and()} order by l.id desc`, w.params);
}

export async function getLead(db: Db, id: number): Promise<Row | null> {
  return id > 0 ? db.one(`${LEAD_SELECT} where not l.deleted and l.id=$1`, [id]) : null;
}

export async function requireLead(db: Db, id: number): Promise<Row> {
  const lead = await getLead(db, id);
  if (!lead) throw notFound("Lead não encontrado.");
  return lead;
}

export async function findExistingClient(db: Db, document: ReturnType<typeof normalizeDocument>, phone: string | null, email: string | null): Promise<Row | null> {
  if (document.documentNumber) {
    const row = await db.one("select * from green.clients where document_type=$1 and document_number=$2 and not deleted order by id limit 1", [document.documentType, document.documentNumber]);
    if (row) return row;
  }
  const byContact = (column: "phone_normalized" | "email", value: string) =>
    db.one(
      `select c.* from green.clients c join green.client_contacts x on x.client_id=c.id
        where not c.deleted and not x.deleted and x.${column}=$1 order by x.is_primary desc, x.id limit 1`,
      [value],
    );
  return (phone ? await byContact("phone_normalized", phone) : null) ?? (email ? await byContact("email", email) : null);
}

export const clientCode = (year: string, id: number) => `CLI-${year}-${String(id).padStart(6, "0")}`;
export const leadCode = (id: number) => `GREEN-${String(id).padStart(6, "0")}`;

const TEMPERATURE = new Set(["quente", "morno", "frio", "sem_classificacao"]);
const TRACKED = ["current_operator_id", "current_plan_name", "desired_plan_type", "lives_qty", "renewal_month", "current_paid_value", "proposed_value", "region", "preferred_hospital_text", "notes"];

export async function saveLead(database: Db, input: Input, userId: number): Promise<number> {
  const name = String(input.name ?? "").trim();
  if (!name) throw new BusinessError("Informe o nome.");

  return database.tx(async (db) => {
    const id = toInt(input.id);
    const oldLead = id ? await requireLead(db, id) : null;
    const document = normalizeDocument(input.document_number);
    const phoneOriginal = String(input.phone ?? "").trim();
    const phone = normalizePhone(phoneOriginal);
    const email = normalizeEmail(input.email);
    const year = (await db.one("select to_char(now(), 'YYYY') as y"))!.y as string;

    const explicitClient = toInt(input.client_id);
    let existing: Row | null = null;
    if (explicitClient) {
      existing = await db.one("select * from green.clients where id=$1 and not deleted", [explicitClient]);
      if (!existing) throw new BusinessError("Cliente inválido.");
    } else {
      existing = await findExistingClient(db, document, phone, email);
    }
    let clientId: number = explicitClient || existing?.id || 0;
    // D-002: cliente localizado por deduplicação (não editado) não tem dados apagados por campos vazios.
    const matched = !explicitClient && !oldLead && !!existing;

    const legalName = text(input.legal_name);
    const clientData: Row = {
      client_type: ["PF", "PJ", "NAO_INFORMADO"].includes(String(input.client_type)) ? input.client_type : "NAO_INFORMADO",
      name,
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

    if (clientId) await db.update("clients", clientId, clientData);
    else clientId = await db.insert("clients", { ...clientData, created_by: userId });
    await db.exec("update green.clients set client_code=$2 where id=$1 and coalesce(client_code,'')=''", [clientId, clientCode(year, clientId)]);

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

    const statusId = toInt(input.status_id) || (await statusIdByTitle(db, "Novo"));
    const temperature = TEMPERATURE.has(String(input.temperature)) ? String(input.temperature) : "sem_classificacao";
    const ownerId = toInt(input.owner_id) || (oldLead?.owner_id ?? userId);
    const statusChanged = !!oldLead && (oldLead.status_id ?? 0) !== (statusId ?? 0);
    const temperatureChanged = !!oldLead && oldLead.temperature !== temperature;
    const ownerChanged = !!oldLead && (oldLead.owner_id ?? 0) !== ownerId;
    const now = (await db.one("select now()::text as now"))!.now as string;

    const data: Row = {
      client_id: clientId,
      source_id: toInt(input.source_id) || 1,
      source_lead_id: text(input.source_lead_id),
      status_id: statusId,
      temperature,
      owner_id: ownerId,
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
      status_changed_at: !oldLead || statusChanged ? now : undefined,
      temperature_changed_at: !oldLead || temperatureChanged ? now : undefined,
      updated_by: userId,
      deleted: false,
    };

    let leadId = id;
    if (oldLead) {
      await db.update("leads", id, data);
      if (statusChanged) await audit(db, "lead", id, "status_changed", { status_id: oldLead.status_id ?? 0 }, { status_id: statusId ?? 0 }, userId);
      if (temperatureChanged) await audit(db, "lead", id, "temperature_changed", { temperature: oldLead.temperature }, { temperature }, userId);
      if (ownerChanged) await audit(db, "lead", id, "owner_changed", { owner_id: oldLead.owner_id ?? 0 }, { owner_id: ownerId }, userId);
      const before = Object.fromEntries(TRACKED.map((k) => [k, oldLead[k] ?? null]));
      const after = Object.fromEntries(TRACKED.map((k) => [k, data[k] ?? null]));
      await logChanges(db, "lead", id, before, after, userId, "updated");
    } else {
      leadId = await db.insert("leads", { ...data, created_by: userId });
      await db.update("leads", leadId, { lead_code: leadCode(leadId) });
      await audit(db, "lead", leadId, "created", null, { lead_code: leadCode(leadId), status_id: statusId, temperature }, userId);
    }
    return leadId;
  });
}

export async function deleteLead(database: Db, id: number, userId: number): Promise<void> {
  if (!id) throw new BusinessError("Lead invalido.");
  await database.tx(async (db) => {
    const changed = await db.exec("update green.leads set deleted=true, updated_by=$2 where id=$1 and not deleted", [id, userId]);
    if (!changed) throw notFound("Lead não encontrado.");
    await audit(db, "lead", id, "deleted", null, null, userId);
  });
}

// ---- Contatos, vidas, interações e tarefas da ficha ----

export const getContact = (db: Db, id: number) => db.one("select * from green.client_contacts where id=$1 and not deleted", [id]);

export async function saveContact(database: Db, input: Input, userId: number): Promise<number> {
  const clientId = toInt(input.client_id);
  if (!clientId) throw new BusinessError("Cliente invalido.");
  return database.tx(async (db) => {
    // A trava no cliente serializa duas trocas simultâneas do contato principal.
    if (!(await db.one("select 1 from green.clients where id=$1 and not deleted for update", [clientId]))) throw new BusinessError("Cliente invalido.");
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
    if (id) {
      const current = await getContact(db, id);
      if (!current || current.client_id !== clientId) throw notFound("Contato invalido.");
      await db.update("client_contacts", id, data);
    }
    const saveId = id || (await db.insert("client_contacts", { ...data, created_by: userId }));
    if (data.is_primary) {
      await db.exec("update green.client_contacts set is_primary=false, updated_by=$3 where client_id=$1 and id<>$2 and is_primary and not deleted", [clientId, saveId, userId]);
    }
    return saveId;
  });
}

export async function deleteContact(db: Db, id: number, userId: number): Promise<void> {
  if (!id || !(await db.exec("update green.client_contacts set deleted=true, updated_by=$2 where id=$1 and not deleted", [id, userId]))) {
    throw new BusinessError("Contato invalido.");
  }
}

export async function saveLife(database: Db, leadId: number, input: Input, userId: number): Promise<number> {
  return database.tx(async (db) => {
    await requireLead(db, leadId);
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

export async function saveInteraction(database: Db, leadId: number, input: Input, userId: number): Promise<number> {
  const subject = String(input.subject ?? "").trim();
  if (!leadId || !subject) throw new BusinessError("Informe o lead e o assunto.");
  return database.tx(async (db) => {
    await requireLead(db, leadId);
    const id = await db.insert("interactions", {
      lead_id: leadId,
      interaction_type: text(input.interaction_type) ?? "manual",
      subject,
      description: text(input.description),
      created_by: userId,
      updated_by: userId,
    });
    await db.exec("update green.leads set last_interaction_at=now() where id=$1", [leadId]);
    await audit(db, "lead", leadId, "interaction_added", null, { subject }, userId);
    return id;
  });
}

export const addSystemInteraction = (db: Db, leadId: number, subject: string, description: string, userId: number) =>
  db.insert("interactions", { lead_id: leadId, interaction_type: "system", subject, description, created_by: userId });

export const validPriority = (p: unknown) => (["baixa", "media", "alta", "urgente"].includes(String(p)) ? String(p) : "media");

/** save_task (tarefa criada a partir da ficha ou do funil). */
export async function saveLeadTask(database: Db, leadId: number, input: Input, userId: number): Promise<number> {
  const title = String(input.title ?? "").trim();
  if (!leadId || !title) throw new BusinessError("Informe o lead e o titulo.");
  return database.tx(async (db) => {
    const lead = await requireLead(db, leadId);
    const id = await db.insert("tasks", {
      lead_id: leadId,
      client_id: lead.client_id,
      title,
      description: text(input.description),
      due_date: parseTaskDue(input.due_date),
      responsible_id: toInt(input.responsible_id) || userId,
      priority: validPriority(input.priority),
      status: "aberta",
      notes: text(input.notes),
      created_by: userId,
      updated_by: userId,
    });
    await audit(db, "lead", leadId, "task_created", null, { task_id: id, title }, userId);
    return id;
  });
}
