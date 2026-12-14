/** Porte de Green_tasks (R084–R089), complete_task (R026) e Green_kanban (R009–R010). */
import { parseDate, parseTaskDue, text, toInt } from "@green/domain";
import { Where, type Db, type Row } from "../db";
import { BusinessError, notFound } from "../errors";
import type { Viewer } from "../viewer";
import { audit } from "./audit";
import { getLead, listLeads, requireLead, settleFollowup, validPriority, type Input } from "./leads";
import { listStatuses } from "./catalog";
import { leadWhere, requireAssignee, taskWhere } from "./scope";
import { isLostStatus, isWonStatus, transitionLead } from "./status";

export { isLostStatus, isWonStatus };

const OPEN = "t.status in ('aberta','em_andamento')";
const RESPONSIBLE = "nullif(trim(u.first_name || ' ' || u.last_name), '') as responsible_name";

/** A oportunidade já foi autorizada por quem chama. */
export const listLeadTasks = (db: Db, leadId: number) =>
  db.query(
    `select t.*, ${RESPONSIBLE} from green.tasks t left join green.profiles u on u.id=t.responsible_id and not u.deleted
      where not t.deleted and t.lead_id=$1 order by case when ${OPEN} then 0 else 1 end, t.due_date nulls first, t.id desc`,
    [leadId],
  );

/** Todos os leads do alcance: com o corte em 500 do legado, salvar a tarefa de um lead antigo desfazia o vínculo. */
export function leadOptions(db: Db, viewer: Viewer) {
  const w = new Where();
  w.add(leadWhere(w, viewer));
  return db.query(
    `select l.id, coalesce(nullif(l.lead_code, ''), 'GREEN-' || l.id) || ' - ' || c.name as label
       from green.leads l join green.clients c on c.id=l.client_id where not l.deleted${w.and()} order by l.id desc`,
    w.params,
  );
}

export async function getTask(db: Db, viewer: Viewer, id: number): Promise<Row | null> {
  if (id <= 0) return null;
  const w = new Where();
  const key = w.param(id);
  w.add(taskWhere(w, viewer));
  return db.one(`select t.* from green.tasks t where t.id=${key} and not t.deleted${w.and()}`, w.params);
}

export async function listTasks(db: Db, viewer: Viewer, filters: Input = {}) {
  const w = new Where();
  w.add(taskWhere(w, viewer));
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

export async function saveGeneralTask(database: Db, viewer: Viewer, input: Input): Promise<number> {
  const userId = viewer.id;
  const title = String(input.title ?? "").trim();
  if (!title) throw new BusinessError("Informe o titulo da tarefa.");
  return database.tx(async (db) => {
    const id = toInt(input.id);
    const leadId = toInt(input.lead_id) || null;
    const lead = leadId ? await getLead(db, viewer, leadId) : null;
    if (leadId && !lead) throw new BusinessError("Lead invalido.");
    const old = id ? await getTask(db, viewer, id) : null;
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
    if (data.responsible_id !== userId && data.responsible_id !== old?.responsible_id) await requireAssignee(db, viewer, data.responsible_id);
    // Tarefa vinculada só a cliente/venda mantém o vínculo quando editada sem lead.
    if (!leadId && old) delete data.client_id;
    data.status = id ? validStatus(input.status) : "aberta";
    const taskId = id || (await db.insert("tasks", { ...data, created_by: userId }));
    if (id) await db.update("tasks", id, data);
    if (old && old.status !== data.status) await settleFollowup(db, taskId, userId);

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

export async function updateTaskStatus(database: Db, viewer: Viewer, id: number, status: unknown, action = "task_status_changed"): Promise<void> {
  if (!id) throw new BusinessError("Tarefa invalida.");
  await database.tx(async (db) => {
    const task = await getTask(db, viewer, id);
    if (!task) throw notFound("Tarefa invalida.");
    const next = validStatus(status);
    await db.update("tasks", id, { status: next, updated_by: viewer.id });
    if (task.status !== next) await settleFollowup(db, id, viewer.id);
    if (task.lead_id) await audit(db, "lead", task.lead_id, action, { status: task.status }, { status: next }, viewer.id);
  });
}

export async function deleteTask(database: Db, viewer: Viewer, id: number): Promise<void> {
  await database.tx(async (db) => {
    if (!(await getTask(db, viewer, id))) throw new BusinessError("Tarefa invalida.");
    await db.update("tasks", id, { deleted: true, updated_by: viewer.id });
  });
}

// ---- Funil ----

export async function kanban(db: Db, viewer: Viewer) {
  const statuses = await listStatuses(db);
  const leads = await listLeads(db, viewer);
  return {
    columns: statuses.map((s) => ({
      id: s.id, title: s.title, isWon: isWonStatus(s), isLost: isLostStatus(s),
      leads: leads.filter((l) => l.status_id === s.id),
    })),
  };
}

export async function updateLeadStatus(database: Db, viewer: Viewer, leadId: number, statusId: number, lostReason: unknown) {
  if (!leadId || !statusId) throw new BusinessError("Lead ou status invalido.");
  return database.tx(async (db) => {
    const lead = await requireLead(db, viewer, leadId, { lock: true });
    const oldStatusId: number = lead.status_id ?? 0;
    const { changed } = await transitionLead(db, lead, statusId, lostReason, viewer.id);
    return { message: changed ? "Status atualizado." : "Status mantido.", lead_id: leadId, status_id: statusId, old_status_id: oldStatusId };
  });
}
