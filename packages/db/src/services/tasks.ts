/** Porte de Green_tasks (R084–R089), complete_task (R026) e Green_kanban (R009–R010). */
import { asciiKey, parseDate, parseTaskDue, text, toInt } from "@green/domain";
import { Where, type Db, type Row } from "../db";
import { BusinessError, notFound } from "../errors";
import { audit } from "./audit";
import { addSystemInteraction, getLead, listLeads, validPriority, type Input } from "./leads";
import { listStatuses } from "./catalog";

const OPEN = "t.status in ('aberta','em_andamento')";
const RESPONSIBLE = "nullif(trim(u.first_name || ' ' || u.last_name), '') as responsible_name";

export const listLeadTasks = (db: Db, leadId: number) =>
  db.query(
    `select t.*, ${RESPONSIBLE} from green.tasks t left join green.profiles u on u.id=t.responsible_id and not u.deleted
      where not t.deleted and t.lead_id=$1 order by case when ${OPEN} then 0 else 1 end, t.due_date nulls first, t.id desc`,
    [leadId],
  );

/** Todos os leads: com o corte em 500 do legado, salvar a tarefa de um lead antigo desfazia o vínculo. */
export const leadOptions = (db: Db) =>
  db.query(
    `select l.id, coalesce(nullif(l.lead_code, ''), 'GREEN-' || l.id) || ' - ' || c.name as label
       from green.leads l join green.clients c on c.id=l.client_id where not l.deleted order by l.id desc`,
  );

export const getTask = (db: Db, id: number) => db.one("select * from green.tasks where id=$1 and not deleted", [id]);

export async function listTasks(db: Db, filters: Input = {}) {
  const w = new Where();
  for (const [field, column] of [["responsible_id", "t.responsible_id"], ["lead_id", "t.lead_id"]] as const) {
    const value = toInt(filters[field]);
    if (value) w.add(`${column}=${w.param(value)}`);
  }
  for (const [field, column] of [["status", "t.status"], ["priority", "t.priority"]] as const) {
    const value = text(filters[field]);
    if (value) w.add(`${column}=${w.param(value)}`);
  }
  const due = String(filters.due_filter ?? "");
  if (due === "overdue") w.add(`${OPEN} and t.due_date is not null and t.due_date < now()`);
  else if (due === "today") w.add("t.due_date is not null and t.due_date::date = current_date");
  else if (due === "upcoming") w.add(`${OPEN} and t.due_date is not null and t.due_date > now()`);

  const search = String(filters.search ?? "");
  if (search) {
    const term = w.param(search);
    w.add(`green.contains(t.title,${term}) or green.contains(t.description,${term}) or green.contains(c.name,${term}) or green.contains(l.lead_code,${term})`);
  }
  return db.query(
    `select t.*, l.lead_code, c.name as client_name, ${RESPONSIBLE}
       from green.tasks t
       left join green.leads l on l.id=t.lead_id and not l.deleted
       left join green.clients c on c.id=coalesce(t.client_id, l.client_id) and not c.deleted
       left join green.profiles u on u.id=t.responsible_id and not u.deleted
      where not t.deleted${w.and()}
      order by case when ${OPEN} then 0 else 1 end, (t.due_date is null), t.due_date, t.id desc`,
    w.params,
  );
}

const validStatus = (s: unknown) => (["aberta", "em_andamento", "concluida", "cancelada"].includes(String(s)) ? String(s) : "aberta");

export async function saveGeneralTask(database: Db, input: Input, userId: number): Promise<number> {
  const title = String(input.title ?? "").trim();
  if (!title) throw new BusinessError("Informe o titulo da tarefa.");
  return database.tx(async (db) => {
    const id = toInt(input.id);
    const leadId = toInt(input.lead_id) || null;
    const lead = leadId ? await getLead(db, leadId) : null;
    if (leadId && !lead) throw new BusinessError("Lead invalido.");
    const old = id ? await getTask(db, id) : null;
    if (id && !old) throw notFound("Tarefa invalida.");

    const data: Row = {
      lead_id: leadId,
      client_id: lead?.client_id ?? null,
      title,
      description: text(input.description),
      due_date: parseDate(input.due_date) ? parseTaskDue(input.due_date) : null,
      responsible_id: toInt(input.responsible_id) || userId,
      priority: validPriority(input.priority),
      notes: text(input.notes),
      updated_by: userId,
      deleted: false,
    };
    // Tarefa vinculada só a cliente/venda mantém o vínculo quando editada sem lead.
    if (!leadId && old) delete data.client_id;
    data.status = id ? validStatus(input.status) : "aberta";
    const taskId = id || (await db.insert("tasks", { ...data, created_by: userId }));
    if (id) await db.update("tasks", id, data);

    if (leadId) {
      if (old) {
        const action = old.status !== data.status ? "task_status_changed" : "task_updated";
        await audit(db, "lead", leadId, action, { status: old.status, title: old.title }, { status: data.status, title }, userId);
      } else {
        await audit(db, "lead", leadId, "task_created", null, { task_id: taskId, title }, userId);
      }
    }
    return taskId;
  });
}

export async function updateTaskStatus(database: Db, id: number, status: unknown, userId: number, action = "task_status_changed"): Promise<void> {
  if (!id) throw new BusinessError("Tarefa invalida.");
  await database.tx(async (db) => {
    const task = await getTask(db, id);
    if (!task) throw notFound("Tarefa invalida.");
    const next = validStatus(status);
    await db.update("tasks", id, { status: next, updated_by: userId });
    if (task.lead_id) await audit(db, "lead", task.lead_id, action, { status: task.status }, { status: next }, userId);
  });
}

export async function deleteTask(db: Db, id: number, userId: number): Promise<void> {
  if (!id || !(await db.exec("update green.tasks set deleted=true, updated_by=$2 where id=$1 and not deleted", [id, userId]))) {
    throw new BusinessError("Tarefa invalida.");
  }
}

// ---- Funil ----

export const isWonStatus = (s: Row) => !!s.is_won || asciiKey(s.title) === "VENDIDO";
export const isLostStatus = (s: Row) => !!s.is_lost || asciiKey(s.title) === "PERDIDO";

export async function kanban(db: Db) {
  const statuses = await listStatuses(db);
  const leads = await listLeads(db);
  return {
    columns: statuses.map((s) => ({
      id: s.id, title: s.title, isWon: isWonStatus(s), isLost: isLostStatus(s),
      leads: leads.filter((l) => l.status_id === s.id),
    })),
  };
}

export async function updateLeadStatus(database: Db, leadId: number, statusId: number, lostReasonInput: unknown, userId: number) {
  if (!leadId || !statusId) throw new BusinessError("Lead ou status invalido.");
  const lostReason = String(lostReasonInput ?? "").trim().slice(0, 255).trim();
  return database.tx(async (db) => {
    await db.query("select id from green.leads where id=$1 for update", [leadId]);
    const lead = await getLead(db, leadId);
    const next = await db.one("select * from green.lead_statuses where id=$1 and not deleted", [statusId]);
    if (!lead || !next) throw new BusinessError("Lead ou status nao encontrado.", 404);
    const oldStatusId: number = lead.status_id ?? 0;

    if (isWonStatus(next)) {
      throw new BusinessError("Lead so pode virar Vendido quando uma venda for criada. Use a acao Converter em venda.", 409, { blocked: true, restore_status_id: oldStatusId });
    }
    if (isLostStatus(next) && !lostReason) {
      throw new BusinessError("Informe o motivo da perda para mover o lead para Perdido.", 422, { require_lost_reason: true, restore_status_id: oldStatusId });
    }
    if (oldStatusId === statusId) return { message: "Status mantido.", lead_id: leadId, status_id: statusId, old_status_id: oldStatusId };

    await db.update("leads", leadId, { status_id: statusId, updated_by: userId, lost_reason: isLostStatus(next) ? lostReason : undefined });
    let description = `Status alterado de ${lead.status_title || "Sem status"} para ${next.title || "Sem status"}`;
    if (isLostStatus(next) && lostReason) description += `. Motivo da perda: ${lostReason}`;
    await addSystemInteraction(db, leadId, "Status alterado", description, userId);
    return { message: "Status atualizado.", lead_id: leadId, status_id: statusId, old_status_id: oldStatusId };
  });
}
