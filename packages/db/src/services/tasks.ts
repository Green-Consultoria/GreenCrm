/** Porte de Green_tasks (R084–R089), complete_task (R026) e Green_kanban (R009–R010). */
import { formatDate, parseDate, parseTaskDue, text, toInt } from "@green/domain";
import { Where, type Db, type Row } from "../db";
import { BusinessError, notFound } from "../errors";
import { all, shownDate, type ListSql } from "../paging";
import type { Viewer } from "../viewer";
import { audit } from "./audit";
import { addSystemInteraction, findLeadIds, getLead, pageLeads, proposedByStatus, requireLead, requireReason, sameMoment, settleFollowup, validPriority, type Input } from "./leads";
import { listStatuses } from "./catalog";
import { restrictToPanel, TASK_TODAY } from "./panel";
import { requireAssignee, taskWhere } from "./scope";
import { isLostStatus, isWonStatus, transitionLead } from "./status";

export { isLostStatus, isWonStatus };

const OPEN = "t.status in ('aberta','em_andamento')";
const isOpen = (status: unknown) => status === "aberta" || status === "em_andamento";
/** Visões da agenda, sem sobreposição (F18): o que venceu mais cedo hoje está em "Atrasadas", não em "Hoje". */
const VIEWS: Record<string, string> = {
  hoje: `${OPEN} and ${TASK_TODAY}`,
  atrasadas: `${OPEN} and t.due_date < now()`,
  proximas: `${OPEN} and t.due_date::date > current_date`,
  concluidas: "t.status = 'concluida'",
};
const RESPONSIBLE = "nullif(trim(u.first_name || ' ' || u.last_name), '') as responsible_name";

/** A oportunidade já foi autorizada por quem chama. */
export const listLeadTasks = (db: Db, leadId: number) =>
  db.query(
    `select t.*, ${RESPONSIBLE} from green.tasks t left join green.profiles u on u.id=t.responsible_id and not u.deleted
      where not t.deleted and t.lead_id=$1 order by case when ${OPEN} then 0 else 1 end, t.due_date nulls first, t.id desc`,
    [leadId],
  );

export const LEAD_OPTIONS = 30;

/**
 * Os mais recentes ou os que batem com a busca: a carteira não vai inteira para o formulário, e qualquer
 * oportunidade do alcance continua alcançável pelo nome ou pelo código.
 */
export async function leadOptions(db: Db, viewer: Viewer, term: unknown = "") {
  const page = await pageLeads(db, viewer, { search: String(term ?? "").trim(), limit: LEAD_OPTIONS });
  return page.data.map((l) => ({ id: l.id as number, label: `${l.lead_code || `GREEN-${l.id}`} - ${l.client_name}` }));
}

export async function getTask(db: Db, viewer: Viewer, id: number): Promise<Row | null> {
  if (id <= 0) return null;
  const w = new Where();
  const key = w.param(id);
  w.add(taskWhere(w, viewer));
  // O rótulo da oportunidade acompanha a tarefa, para a edição não perder o vínculo.
  return db.one(
    `select t.*, (select coalesce(nullif(l.lead_code, ''), 'GREEN-' || l.id) || ' - ' || c.name
                    from green.leads l join green.clients c on c.id=l.client_id where l.id=t.lead_id and not l.deleted) as lead_label
       from green.tasks t where t.id=${key} and not t.deleted${w.and()}`,
    w.params,
  );
}

export function taskList(viewer: Viewer, filters: Input = {}): ListSql {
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

  const view = String(filters.view ?? "");
  if (Object.hasOwn(VIEWS, view)) w.add(VIEWS[view]!);

  const search = String(filters.search ?? "");
  if (search) {
    const term = w.param(search);
    w.add(`green.contains(t.title,${term}) or green.contains(t.description,${term}) or green.contains(c.name,${term}) or green.contains(l.lead_code,${term})`);
  }
  restrictToPanel(w, viewer, filters, "tasks");
  return {
    sql: `select t.*, l.lead_code, c.name as client_name, ${RESPONSIBLE}
       from green.tasks t
       left join green.leads l on l.id=t.lead_id and not l.deleted
       left join green.clients c on c.id=coalesce(t.client_id, l.client_id) and not c.deleted
       left join green.profiles u on u.id=t.responsible_id and not u.deleted
      where not t.deleted${w.and()}`,
    params: w.params,
    order: "case when x.status in ('aberta','em_andamento') then 0 else 1 end, (x.due_date is null), x.due_date, x.id desc",
    tiebreak: "x.id desc",
    search: ["x.title", "x.client_name", "x.lead_code", "'GREEN-' || x.lead_id", "x.priority", "replace(x.status, '_', ' ')", "x.responsible_name", shownDate("x.due_date")],
    sorts: {
      title: "green.fold(x.title)", client_name: "green.fold(x.client_name)", lead_code: "x.lead_code",
      priority: "case x.priority when 'urgente' then 0 when 'alta' then 1 when 'media' then 2 else 3 end", status: "x.status",
      responsible_name: "green.fold(x.responsible_name)", due_date: "x.due_date",
    },
  };
}

export const listTasks = (db: Db, viewer: Viewer, filters: Input = {}) => all(db, taskList(viewer, filters));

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
      // Retorno de reajuste continua sendo de reajuste; nos demais, a pessoa diz se é contato ou tarefa interna.
      purpose: old?.purpose === "renovacao" ? "renovacao" : input.purpose === "interna" || input.purpose === "contato" ? input.purpose : (old?.purpose ?? "contato"),
      notes: text(input.notes),
      updated_by: userId,
      deleted: false,
    };
    if (data.responsible_id !== userId && data.responsible_id !== old?.responsible_id) await requireAssignee(db, viewer, data.responsible_id);
    // Tarefa vinculada só a cliente/venda mantém o vínculo quando editada sem lead.
    if (!leadId && old) delete data.client_id;
    data.status = id ? validStatus(input.status) : "aberta";
    // Tirar ou trocar o vencimento de uma tarefa que continua aberta é reagendar.
    const rescheduled = !!old?.due_date && isOpen(old.status) && isOpen(data.status) && !sameMoment(old.due_date, data.due_date);
    const reason = rescheduled ? requireReason(input.reason) : "";
    const taskId = id || (await db.insert("tasks", { ...data, created_by: userId }));
    if (id) await db.update("tasks", id, data);
    if (old && old.status !== data.status) await settleFollowup(db, taskId, userId);

    if (rescheduled) {
      // O motivo fica na auditoria; numa oportunidade, também no histórico da ficha.
      const when = (due: string | null) => (due ? formatDate(due, true) : "sem data");
      await audit(db, leadId ? "lead" : "task", leadId ?? taskId, "task_rescheduled", { task_id: taskId, due_date: old!.due_date }, { task_id: taskId, due_date: data.due_date, reason }, userId);
      if (leadId) await addSystemInteraction(db, leadId, "Tarefa reagendada", `${title}: de ${when(old!.due_date)} para ${when(data.due_date)}. Motivo: ${reason}`, userId);
    }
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
    if (task.status === next) return; // repetir o pedido não grava nem duplica o histórico
    await db.update("tasks", id, { status: next, updated_by: viewer.id });
    await settleFollowup(db, id, viewer.id);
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

export const KANBAN_PAGE = 15;
export const KANBAN_MAX = 300;

/**
 * R009: cada coluna traz os primeiros cartões e o total; quem quer mais pede só aquela coluna (status_id e
 * limite). A busca, a mesma da lista de leads, alcança qualquer cartão sem carregar a coluna inteira.
 */
export async function kanban(db: Db, viewer: Viewer, input: Input = {}) {
  const found = await findLeadIds(db, input.search); // uma vez para todas as colunas
  const column = async (statusId: number, limit: number) => {
    const page = await pageLeads(db, viewer, { status_id: statusId, limit }, { max: KANBAN_MAX, found });
    return { leads: page.data, total: page.total };
  };
  const only = toInt(input.status_id);
  if (only) return column(only, toInt(input.limite) || KANBAN_PAGE);
  const statuses = (await listStatuses(db)).filter((s) => s.active);
  const values = await proposedByStatus(db, viewer, found);
  return {
    columns: await Promise.all(statuses.map(async (s) => ({
      id: s.id, title: s.title, isWon: isWonStatus(s), isLost: isLostStatus(s), value: values.get(s.id) ?? "0", ...(await column(s.id, KANBAN_PAGE)),
    }))),
  };
}

export async function updateLeadStatus(database: Db, viewer: Viewer, leadId: number, statusId: number, lostReason: unknown, fromStatusId = 0) {
  if (!leadId || !statusId) throw new BusinessError("Lead ou status invalido.");
  return database.tx(async (db) => {
    const lead = await requireLead(db, viewer, leadId, { lock: true });
    const oldStatusId: number = lead.status_id ?? 0;
    // O quadro manda a etapa que mostrava: se o cartão já saiu dela para outra, nada é gravado.
    if (fromStatusId && fromStatusId !== oldStatusId && statusId !== oldStatusId) {
      throw new BusinessError("Esta oportunidade já saiu desta etapa. O quadro foi atualizado.", 409);
    }
    const { changed } = await transitionLead(db, lead, statusId, lostReason, viewer.id);
    return { message: changed ? "Status atualizado." : "Status mantido.", lead_id: leadId, status_id: statusId, old_status_id: oldStatusId };
  });
}
