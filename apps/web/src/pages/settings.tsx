/** settings_statuses, settings_operators, settings_plans e seus modais. */
import { NavLink, useParams } from "react-router";
import { CirclePlus, Pencil } from "lucide-react";
import { post } from "../api";
import { useAbilities } from "../session";
import { DataTable, type Column } from "../table";
import { Field, FormModal, IconButton, Options, Page, useApi, useFields, useLookups, useModal } from "../ui";

const ACTIVE = [{ id: "Ativo", label: "Ativo" }, { id: "Inativo", label: "Inativo" }];
const yesNo = (value: unknown) => (value ? "Sim" : "Não");

function StatusModal({ row, onClose }: { row?: any; onClose: () => void }) {
  const f = useFields(row ? { ...row, is_final: row.is_final ? 1 : 0, is_won: row.is_won ? 1 : 0, is_lost: row.is_lost ? 1 : 0 } : { sort: 0 });
  const { title, sort, is_final, is_won, is_lost } = f.values;
  return (
    <FormModal title={row ? "Editar status" : "Novo status"} onClose={onClose} onSubmit={() => post("/settings/statuses", { id: row?.id, title, sort, is_final, is_won, is_lost })}>
      <Field label="Titulo"><input className="form-control" required {...f.bind("title")} /></Field>
      <Field label="Ordem" col={4}><input className="form-control" type="number" {...f.bind("sort")} /></Field>
      <div className="col-12 mb-3">
        <span className="d-block mb-1">Flags</span>
        <label className="me-3"><input {...f.check("is_final")} /> Final</label>
        <label className="me-3"><input {...f.check("is_won")} /> Ganho</label>
        <label><input {...f.check("is_lost")} /> Perdido</label>
      </div>
    </FormModal>
  );
}

function OperatorModal({ row, onClose }: { row?: any; onClose: () => void }) {
  const f = useFields(row ?? { status: "Ativo" });
  const { name, aliases, status } = f.values;
  return (
    <FormModal title={row ? "Editar operadora" : "Nova operadora"} onClose={onClose} onSubmit={() => post("/settings/operators", { id: row?.id, name, aliases, status })}>
      <Field label="Nome"><input className="form-control" required {...f.bind("name")} /></Field>
      <Field label="Aliases"><textarea className="form-control" rows={2} {...f.bind("aliases")} /></Field>
      <Field label="Status"><select className="form-select" {...f.bind("status")}><Options blank={false} items={ACTIVE} /></select></Field>
    </FormModal>
  );
}

function PlanModal({ row, onClose }: { row?: any; onClose: () => void }) {
  const lookups = useLookups();
  const f = useFields(row ?? { status: "Ativo" });
  const { name, operator_id, status } = f.values;
  return (
    <FormModal title={row ? "Editar plano" : "Novo plano"} onClose={onClose} onSubmit={() => post("/settings/plans", { id: row?.id, name, operator_id, status })}>
      <Field label="Operadora">
        <select className="form-select" required={!row} {...f.bind("operator_id")}>
          <Options items={(lookups.data?.operators ?? []).map((o) => ({ id: o.id, label: o.name }))} />
        </select>
      </Field>
      <Field label="Nome"><input className="form-control" required {...f.bind("name")} /></Field>
      <Field label="Status"><select className="form-select" {...f.bind("status")}><Options blank={false} items={ACTIVE} /></select></Field>
    </FormModal>
  );
}

export function SettingsPage() {
  const requested = useParams().tab;
  const tab = requested === "operators" || requested === "plans" ? requested : "statuses";
  const modal = useModal();
  const list = useApi<{ data: any[] }>(`/settings/${tab}`);
  const may = useAbilities();
  const edit = (row?: any) =>
    modal((close) =>
      tab === "statuses" ? <StatusModal row={row} onClose={close} /> : tab === "operators" ? <OperatorModal row={row} onClose={close} /> : <PlanModal row={row} onClose={close} />,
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
          ...(may.manageSettings ? [actions] : []),
        ]
      : catalog;
  const label = tab === "statuses" ? "Novo status" : tab === "operators" ? "Nova operadora" : "Novo plano";

  return (
    <Page title="Configuracoes Green" actions={may.manageSettings && <button type="button" className="btn btn-primary" onClick={() => edit()}><CirclePlus size={16} /> {label}</button>}>
      <ul className="nav nav-tabs green-lead-tabs">
        {[["statuses", "Status do funil"], ["operators", "Operadoras"], ["plans", "Planos"]].map(([key, text]) => (
          <li key={key} className="nav-item"><NavLink className="nav-link" to={`/green_crm/settings/${key}`}>{text}</NavLink></li>
        ))}
      </ul>
      <div className="green-crm-content-panel">
        {tab === "statuses" && <div className="text-off mb-2">Status do funil de vendas. Configure a ordem e marque quais sao finais, ganhos ou perdidos.</div>}
        <DataTable key={tab} columns={columns} rows={list.data?.data} error={list.error} onRefresh={() => list.refetch()} tableClass="green-table-settings" />
      </div>
    </Page>
  );
}
