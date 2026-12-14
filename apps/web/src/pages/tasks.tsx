/** lista_tasks.php e modal_task.php. */
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Check, CirclePlus, Pencil, Search, Trash2 } from "lucide-react";
import { formatDate, PRIORITIES, TASK_PURPOSES, TASK_STATUSES } from "@green/domain";
import { api, del, post, qs } from "../api";
import { SearchBox, type SearchItem } from "../search-box";
import { usePanel } from "../panel";
import { useSession } from "../session";
import { DataTable, useServerList, type Column } from "../table";
import { Badge, dateTimeInput, entries, Field, FormModal, IconButton, Modal, Options, Page, useAction, useApi, useFields, useFresh, useModal } from "../ui";

const options = (record: Record<string, { label: string }>) => Object.entries(record).map(([id, v]) => ({ id, label: v.label }));
const OPEN = ["aberta", "em_andamento"];
const VIEWS = [["", "Todas"], ["hoje", "Hoje"], ["atrasadas", "Atrasadas"], ["proximas", "Próximas"], ["concluidas", "Concluídas"]] as const;

export function TaskModal({ id, onClose }: { id?: number; onClose: () => void }) {
  const meta = useApi<{ members: any[] }>("/tasks/options");
  const task = useFresh<{ data: any }>(`/tasks/${id}`, !!id);
  if (!meta.data || (id && !task.data)) return <Modal title="Tarefa" onClose={onClose}><div className="modal-body text-off">Carregando…</div></Modal>;
  return <TaskForm task={task.data?.data} meta={meta.data} onClose={onClose} />;
}

const findLeads = async (q: string) =>
  (await api<{ leads: { id: number; label: string }[] }>(`/tasks/options${qs({ q })}`)).leads.map((l) => ({ id: l.id, text: l.label }));

function TaskForm({ task, meta, onClose }: { task?: any; meta: { members: any[] }; onClose: () => void }) {
  const { me } = useSession();
  const f = useFields(task ? { ...task, due_date: dateTimeInput(task.due_date) } : { priority: "media", purpose: "contato", responsible_id: me.user.id });
  const [lead, setLead] = useState<SearchItem | null>(task?.lead_id ? { id: task.lead_id, text: task.lead_label ?? `Oportunidade ${task.lead_id}` } : null);
  const rescheduling = !!task?.due_date && OPEN.includes(task.status) && OPEN.includes(f.values.status ?? task.status) && f.values.due_date !== dateTimeInput(task.due_date);
  return (
    <FormModal
      title={task ? "Editar tarefa" : "Nova tarefa"}
      onClose={onClose}
      onSubmit={() => {
        const v = f.values;
        return post("/tasks", { id: task?.id, lead_id: lead?.id ?? "", title: v.title, description: v.description, due_date: v.due_date, priority: v.priority, purpose: v.purpose, responsible_id: v.responsible_id, status: v.status, notes: v.notes, reason: v.reason });
      }}
    >
      <div className="col-12 mb-3">
        <span className="d-block mb-1">Lead</span>
        <SearchBox label="Lead" find={findLeads} selected={lead} onSelect={setLead} />
      </div>
      <Field label="Título"><input className="form-control" required {...f.bind("title")} /></Field>
      <Field label="Descrição"><textarea className="form-control" rows={2} {...f.bind("description")} /></Field>
      <Field label="Vencimento" col={6}><input className="form-control" type="datetime-local" {...f.bind("due_date")} /></Field>
      {rescheduling && <Field label="Motivo do reagendamento"><input className="form-control" required maxLength={255} {...f.bind("reason")} /></Field>}
      <Field label="Prioridade" col={6}><select className="form-select" {...f.bind("priority")}><Options blank={false} items={options(PRIORITIES)} /></select></Field>
      {task?.purpose !== "renovacao" && <Field label="Tipo" col={6}><select className="form-select" {...f.bind("purpose")}><Options blank={false} items={entries(TASK_PURPOSES)} /></select></Field>}
      <Field label="Responsável" col={6}><select className="form-select" {...f.bind("responsible_id")}><Options items={meta.members.map((m) => ({ id: m.id, label: m.name }))} /></select></Field>
      {task && <Field label="Status" col={6}><select className="form-select" {...f.bind("status")}><Options blank={false} items={options(TASK_STATUSES)} /></select></Field>}
      <Field label="Observações"><textarea className="form-control" rows={2} {...f.bind("notes")} /></Field>
    </FormModal>
  );
}

export function TasksPage() {
  const { me } = useSession();
  const modal = useModal();
  const action = useAction();
  const meta = useApi<{ members: any[] }>("/tasks/options");
  const filters = useFields({});
  const [applied, setApplied] = useState<Record<string, unknown>>({});
  const [params, setParams] = useSearchParams();
  const view = VIEWS.find(([key]) => key === params.get("visao"))?.[0] ?? "";
  // A visão já recorta pelo vencimento: o filtro de vencimento só vale em "Todas".
  const panel = usePanel();
  const list = useServerList("/tasks", { ...(view ? { ...applied, due_filter: "", view } : applied), ...panel.filters }, "tarefas");
  const overdue = (t: any) => !!t.due_date && OPEN.includes(t.status) && new Date(t.due_date.replace(" ", "T")).getTime() < Date.now();

  const columns: Column<any>[] = [
    { title: "Título", field: "title", value: (t) => t.title },
    { title: "Cliente", field: "client_name", className: "green-col-client", value: (t) => t.client_name || "-" },
    { title: "Lead", field: "lead_code", value: (t) => (t.lead_id ? t.lead_code || `GREEN-${t.lead_id}` : "-"), cell: (t) => (t.lead_id ? <Link to={`/green_crm/lead/${t.lead_id}`}>{t.lead_code || `GREEN-${t.lead_id}`}</Link> : "-") },
    { title: "Prioridade", field: "priority", className: "text-center", value: (t) => PRIORITIES[t.priority as keyof typeof PRIORITIES]?.label, cell: (t) => <Badge className={PRIORITIES[t.priority as keyof typeof PRIORITIES]?.badge ?? "bg-secondary"}>{PRIORITIES[t.priority as keyof typeof PRIORITIES]?.label ?? "-"}</Badge> },
    { title: "Status", field: "status", className: "text-center", value: (t) => TASK_STATUSES[t.status as keyof typeof TASK_STATUSES]?.label, cell: (t) => <Badge className={TASK_STATUSES[t.status as keyof typeof TASK_STATUSES]?.badge ?? "bg-secondary"}>{TASK_STATUSES[t.status as keyof typeof TASK_STATUSES]?.label ?? t.status}</Badge> },
    { title: "Responsável", field: "responsible_name", value: (t) => t.responsible_name || "-" },
    { title: "Vencimento", field: "due_date", value: (t) => formatDate(t.due_date, true), sort: (t) => t.due_date ?? "", cell: (t) => <span className={overdue(t) ? "text-danger" : ""}>{formatDate(t.due_date, true)}</span> },
    {
      title: "Ações",
      className: "option",
      cell: (t) => (
        <div className="green-crm-action-group">
          {me.abilities.manageLeads && <IconButton title="Editar" onClick={() => modal((close) => <TaskModal id={t.id} onClose={close} />)}><Pencil size={16} /></IconButton>}
          {me.abilities.manageLeads && OPEN.includes(t.status) && <IconButton title="Concluir" onClick={() => action(() => post(`/tasks/${t.id}/status`, { status: "concluida" }))}><Check size={16} /></IconButton>}
          {me.abilities.manageLeads && <IconButton title="Excluir" onClick={() => action(() => del(`/tasks/${t.id}`), { title: "Excluir tarefa?", label: "Excluir" })}><Trash2 size={16} /></IconButton>}
        </div>
      ),
    },
  ];

  const select = (label: string, name: string, items: { id: string | number; label: string }[]) => (
    <Field label={label} col={2}><select className="form-select" {...filters.bind(name)}><Options items={items} blank={label} /></select></Field>
  );

  return (
    <Page title="Tarefas e lembretes" actions={me.abilities.manageLeads && <button type="button" className="btn btn-primary" onClick={() => modal((close) => <TaskModal onClose={close} />)}><CirclePlus size={16} /> Nova tarefa</button>}>
      <ul className="nav nav-tabs green-lead-tabs" role="tablist" aria-label="Visões da agenda">
        {VIEWS.map(([key, label]) => (
          <li key={key} className="nav-item">
            <button type="button" role="tab" aria-selected={view === key} className={`nav-link ${view === key ? "active" : ""}`} onClick={() => setParams(key ? { visao: key } : {}, { replace: true })}>{label}</button>
          </li>
        ))}
      </ul>
      <div className="green-crm-content-panel">
        {panel.banner}
        <form className="row align-items-end" onSubmit={(e) => { e.preventDefault(); setApplied({ ...filters.values }); }}>
          {select("Responsável", "responsible_id", (meta.data?.members ?? []).map((m) => ({ id: m.id, label: m.name })))}
          {select("Status", "status", options(TASK_STATUSES))}
          {select("Prioridade", "priority", options(PRIORITIES))}
          {!view && select("Vencimento", "due_filter", [{ id: "overdue", label: "Vencidas" }, { id: "today", label: "Para hoje" }, { id: "upcoming", label: "Próximas" }])}
          <Field label="Busca" col={2}><input className="form-control" {...filters.bind("search")} /></Field>
          <div className="col-md-2 mb-3 green-crm-filter-actions">
            <button type="submit" className="btn btn-primary" title="Aplicar" aria-label="Aplicar"><Search size={16} /></button>
            <button type="button" className="btn btn-default" onClick={() => { filters.set({ responsible_id: "", status: "", priority: "", due_filter: "", search: "" }); setApplied({}); }}>Limpar</button>
          </div>
        </form>
        <DataTable columns={columns} server={list} />
      </div>
    </Page>
  );
}
