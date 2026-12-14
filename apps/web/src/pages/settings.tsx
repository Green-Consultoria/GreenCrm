/** settings_statuses, settings_operators, settings_plans e seus modais. */
import { useState } from "react";
import { NavLink, useParams } from "react-router";
import { CirclePlus, Pencil } from "lucide-react";
import { post } from "../api";
import { formatDate, CHECKLIST_ITEMS, FINAL_ITEM } from "@green/domain";
import { useAbilities } from "../session";
import { DataTable, type Column } from "../table";
import { Field, FormModal, IconButton, Options, Page, useAction, useApi, useFields, useLookups, useModal } from "../ui";

const ACTIVE = [{ id: "Ativo", label: "Ativo" }, { id: "Inativo", label: "Inativo" }];
const yesNo = (value: unknown) => (value ? "Sim" : "Não");

function StatusModal({ row, stages, onClose }: { row?: any; stages: any[]; onClose: () => void }) {
  const f = useFields(row ? { ...row, is_final: row.is_final ? 1 : 0, is_won: row.is_won ? 1 : 0, is_lost: row.is_lost ? 1 : 0, active: row.active ? 1 : 0 } : { sort: 0, active: 1 });
  const { title, sort, is_final, is_won, is_lost, active, destination_id } = f.values;
  // Inativar etapa em uso: as oportunidades precisam de outra etapa.
  const moving = !!row?.active && !Number(active) && !!row.uses;
  const destinations = stages.filter((s) => s.id !== row?.id && s.active && !s.is_won && !s.is_lost);
  return (
    <FormModal title={row ? "Editar status" : "Novo status"} onClose={onClose} onSubmit={() => post("/settings/statuses", { id: row?.id, title, sort, is_final, is_won, is_lost, active: Number(active), destination_id })}>
      <Field label="Titulo"><input className="form-control" required {...f.bind("title")} /></Field>
      <Field label="Ordem" col={4}><input className="form-control" type="number" {...f.bind("sort")} /></Field>
      <div className="col-12 mb-3">
        <span className="d-block mb-1">Flags</span>
        <label className="me-3"><input {...f.check("is_final")} /> Final</label>
        <label className="me-3"><input {...f.check("is_won")} /> Ganho</label>
        <label><input {...f.check("is_lost")} /> Perdido</label>
      </div>
      {row && (
        <div className="col-12 mb-3">
          <label><input {...f.check("active")} /> Etapa ativa</label>
        </div>
      )}
      {moving && (
        <Field label={`Levar para (${row.uses})`}>
          <select className="form-select" required {...f.bind("destination_id")}><Options items={destinations.map((s) => ({ id: s.id, label: s.title }))} /></select>
        </Field>
      )}
    </FormModal>
  );
}

type Fields = ReturnType<typeof useFields>;
const Validity = ({ f }: { f: Fields }) => (
  <>
    <Field label="Vigente de" col={6}><input className="form-control" type="date" {...f.bind("valid_from")} /></Field>
    <Field label="Vigente até" col={6}><input className="form-control" type="date" {...f.bind("valid_until")} /></Field>
  </>
);
const period = (r: any) => (r.valid_from || r.valid_until ? `${r.valid_from ? formatDate(r.valid_from) : "…"} a ${r.valid_until ? formatDate(r.valid_until) : "…"}` : "Sem limite");

function OperatorModal({ row, onClose }: { row?: any; onClose: () => void }) {
  const f = useFields(row ?? { status: "Ativo" });
  const { name, aliases, status, valid_from, valid_until } = f.values;
  return (
    <FormModal title={row ? "Editar operadora" : "Nova operadora"} onClose={onClose} onSubmit={() => post("/settings/operators", { id: row?.id, name, aliases, status, valid_from, valid_until })}>
      <Field label="Nome"><input className="form-control" required {...f.bind("name")} /></Field>
      <Field label="Aliases"><textarea className="form-control" rows={2} {...f.bind("aliases")} /></Field>
      <Field label="Status"><select className="form-select" {...f.bind("status")}><Options blank={false} items={ACTIVE} /></select></Field>
      <Validity f={f} />
    </FormModal>
  );
}

function PlanModal({ row, onClose }: { row?: any; onClose: () => void }) {
  const lookups = useLookups();
  const f = useFields(row ?? { status: "Ativo" });
  const { name, operator_id, status, valid_from, valid_until } = f.values;
  return (
    <FormModal title={row ? "Editar plano" : "Novo plano"} onClose={onClose} onSubmit={() => post("/settings/plans", { id: row?.id, name, operator_id, status, valid_from, valid_until })}>
      <Field label="Operadora">
        <select className="form-select" required={!row} {...f.bind("operator_id")}>
          <Options items={(lookups.data?.operators ?? []).map((o) => ({ id: o.id, label: o.name }))} />
        </select>
      </Field>
      <Field label="Nome"><input className="form-control" required {...f.bind("name")} /></Field>
      <Field label="Status"><select className="form-select" {...f.bind("status")}><Options blank={false} items={ACTIVE} /></select></Field>
      <Validity f={f} />
    </FormModal>
  );
}

const WEEKDAYS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const TABS = [["statuses", "Status do funil"], ["operators", "Operadoras"], ["plans", "Planos"], ["deadlines", "Prazos"], ["implantation", "Implantação"]] as const;

function DeadlinesForm({ calendar }: { calendar: any }) {
  const may = useAbilities();
  const run = useAction();
  const f = useFields({
    start: calendar.start,
    end: calendar.end,
    firstContactHours: calendar.firstContactHours,
    holidays: (calendar.holidays as string[]).map((day) => formatDate(day)).join("\n"),
    ...Object.fromEntries(WEEKDAYS.map((_, i) => [`day${i + 1}`, calendar.weekdays.includes(i + 1) ? 1 : 0])),
  });
  const save = () =>
    post("/settings/deadlines", {
      start: f.values.start, end: f.values.end, firstContactHours: f.values.firstContactHours, holidays: f.values.holidays,
      weekdays: WEEKDAYS.map((_, i) => i + 1).filter((day) => Number(f.values[`day${day}`])),
    });
  return (
    <form onSubmit={(e) => { e.preventDefault(); void run(save); }}>
      <fieldset className="row" disabled={!may.manageSettings}>
        <div className="col-12 mb-3">
          <span className="d-block mb-1">Dias com expediente</span>
          {WEEKDAYS.map((day, i) => <label key={day} className="me-3"><input {...f.check(`day${i + 1}`)} /> {day}</label>)}
        </div>
        <Field label="Começa às" col={3}><input className="form-control" type="time" required {...f.bind("start")} /></Field>
        <Field label="Termina às" col={3}><input className="form-control" type="time" required {...f.bind("end")} /></Field>
        <Field label="Horas até o primeiro contato" col={3}><input className="form-control" type="number" min={1} max={80} required {...f.bind("firstContactHours")} /></Field>
        <Field label="Feriados" hint="Uma data por linha, como 25/12/2026."><textarea className="form-control" rows={5} {...f.bind("holidays")} /></Field>
      </fieldset>
      {may.manageSettings && <button type="submit" className="btn btn-primary">Salvar prazos</button>}
    </form>
  );
}

function RenewalWindowsForm({ windows }: { windows: number[] }) {
  const may = useAbilities();
  const run = useAction();
  const f = useFields({ windows: windows.join(", ") });
  return (
    <form className="mt-4" onSubmit={(e) => { e.preventDefault(); void run(() => post("/settings/renewal-windows", { windows: f.values.windows })); }}>
      <fieldset className="row" disabled={!may.manageSettings}>
        <Field label="Janelas de reajuste (dias antes do vencimento)" col={6} hint="Separadas por vírgula. A rotina de reajustes cria um retorno por contrato em cada janela.">
          <input className="form-control" required {...f.bind("windows")} />
        </Field>
      </fieldset>
      {may.manageSettings && <button type="submit" className="btn btn-default">Salvar janelas</button>}
    </form>
  );
}

function RenewalWindows() {
  const saved = useApi<{ data: number[] }>("/settings/renewal-windows");
  return saved.data ? <RenewalWindowsForm windows={saved.data.data} /> : null;
}

function Deadlines() {
  const saved = useApi<{ data: any }>("/settings/deadlines");
  return (
    <>
      <div className="text-off mb-3">Contam para o aviso de primeiro contato e para o rodízio. O relógio para fora do expediente e nos feriados.</div>
      {saved.error && <div className="alert alert-danger" role="alert">{(saved.error as Error).message}</div>}
      {saved.data ? <DeadlinesForm calendar={saved.data.data} /> : !saved.error && <p className="text-off" role="status">Carregando…</p>}
      <RenewalWindows />
    </>
  );
}

function ImplantationForm({ required }: { required: string[] }) {
  const may = useAbilities();
  const run = useAction();
  const [items, setItems] = useState(required);
  return (
    <form onSubmit={(e) => { e.preventDefault(); void run(() => post("/settings/implantation", { items })); }}>
      <fieldset className="mb-3" disabled={!may.manageSettings}>
        <legend className="fs-6">Itens obrigatórios</legend>
        {CHECKLIST_ITEMS.map(([key, title]) => (
          <label key={key} className="d-block mb-1">
            <input type="checkbox" checked={key === FINAL_ITEM || items.includes(key)} disabled={key === FINAL_ITEM} onChange={(e) => setItems(e.target.checked ? [...items, key] : items.filter((item) => item !== key))} /> {title}
          </label>
        ))}
      </fieldset>
      {may.manageSettings && <button type="submit" className="btn btn-primary">Salvar itens obrigatórios</button>}
    </form>
  );
}

function Implantation() {
  const saved = useApi<{ data: string[] }>("/settings/implantation");
  return (
    <>
      <div className="text-off mb-3">A venda passa a Implantada quando todos estes itens estiverem concluídos ou como «Não se aplica». Mudar a lista não altera vendas já concluídas.</div>
      {saved.error && <div className="alert alert-danger" role="alert">{(saved.error as Error).message}</div>}
      {saved.data ? <ImplantationForm required={saved.data.data} /> : !saved.error && <p className="text-off" role="status">Carregando…</p>}
    </>
  );
}

export function SettingsPage() {
  const requested = useParams().tab;
  const tab = TABS.find(([key]) => key === requested)?.[0] ?? "statuses";
  const modal = useModal();
  const listless = tab === "deadlines" || tab === "implantation";
  const list = useApi<{ data: any[] }>(listless ? "/settings/statuses" : `/settings/${tab}`);
  const may = useAbilities();
  const edit = (row?: any) =>
    modal((close) =>
      tab === "statuses" ? <StatusModal row={row} stages={list.data?.data ?? []} onClose={close} /> : tab === "operators" ? <OperatorModal row={row} onClose={close} /> : <PlanModal row={row} onClose={close} />,
    );
  const actions: Column<any> = {
    title: "Editar",
    className: "option",
    cell: (row) => <IconButton title={`Editar ${row.title ?? row.name}`} onClick={() => edit(row)}><Pencil size={16} /></IconButton>,
  };
  const catalog: Column<any>[] = [
    { title: "Nome", value: (r) => r.name },
    { title: "Normalizado", value: (r) => r.normalized_name },
    { title: "Status", value: (r) => r.status },
    { title: "Vigência", value: period },
    { title: "Uso", value: (r) => r.uses || "Sem uso" },
    ...(may.manageSettings ? [actions] : []),
  ];
  const columns: Column<any>[] =
    tab === "statuses"
      ? [
          { title: "Ordem", value: (r) => r.sort },
          { title: "Status", value: (r) => r.title },
          { title: "Final", value: (r) => yesNo(r.is_final) },
          { title: "Ganho", value: (r) => yesNo(r.is_won) },
          { title: "Perdido", value: (r) => yesNo(r.is_lost) },
          { title: "Situação", value: (r) => (r.active ? "Ativa" : "Inativa") },
          { title: "Uso", value: (r) => r.uses || "Sem uso" },
          ...(may.manageSettings ? [actions] : []),
        ]
      : catalog;
  const label = tab === "statuses" ? "Novo status" : tab === "operators" ? "Nova operadora" : "Novo plano";

  return (
    <Page title="Configuracoes Green" actions={may.manageSettings && !listless && <button type="button" className="btn btn-primary" onClick={() => edit()}><CirclePlus size={16} /> {label}</button>}>
      <ul className="nav nav-tabs green-lead-tabs">
        {TABS.map(([key, text]) => (
          <li key={key} className="nav-item"><NavLink className="nav-link" to={`/green_crm/settings/${key}`}>{text}</NavLink></li>
        ))}
      </ul>
      <div className="green-crm-content-panel">
        {tab === "statuses" && <div className="text-off mb-2">Status do funil de vendas. Configure a ordem e marque quais sao finais, ganhos ou perdidos.</div>}
        {tab === "implantation" ? <Implantation /> : tab === "deadlines" ? <Deadlines /> : <DataTable key={tab} columns={columns} rows={list.data?.data} error={list.error} onRefresh={() => list.refetch()} tableClass="green-table-settings" />}
      </div>
    </Page>
  );
}
