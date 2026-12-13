/** lista_leads.php: capa comercial com filtros. */
import { useState } from "react";
import { Link } from "react-router";
import { CirclePlus, Eye, FileText, Pencil, Search, ShoppingCart, Trash2 } from "lucide-react";
import { formatDocument, formatNumber, MONTH_NAMES, TEMPERATURES } from "@green/domain";
import { del, qs } from "../api";
import { useAbilities } from "../session";
import { DataTable, type Column } from "../table";
import { Field, IconButton, Options, Page, StatusBadge, TemperatureBadge, useAction, useApi, useFields, useLookups, useModal } from "../ui";
import { LeadModal } from "./lead-modals";
import { QuoteModal } from "./quotes";
import { SaleModal } from "./sales";

const leadLabel = (row: any) => row.client_code || row.lead_code || `LEAD-${row.id}`;
const money = (v: unknown) => formatNumber(v as string);

export function LeadsPage() {
  const modal = useModal();
  const action = useAction();
  const may = useAbilities();
  const lookups = useLookups();
  const filters = useFields({});
  const [applied, setApplied] = useState<Record<string, unknown>>({});
  const list = useApi<{ data: any[] }>(`/leads${qs(applied)}`);

  const columns: Column<any>[] = [
    { title: "Cod Cliente", value: leadLabel, sort: (r) => r.id, className: "green-col-code" },
    { title: "Cliente", value: (r) => r.client_name, className: "green-col-client" },
    { title: "CPF/CNPJ", value: (r) => formatDocument(r.document_number, r.document_type) },
    { title: "Telefone", value: (r) => r.phone_normalized || r.phone_original, className: "green-col-phone" },
    { title: "Email", value: (r) => r.email, className: "green-col-email" },
    { title: "Status", value: (r) => r.status_title || "Novo", cell: (r) => <StatusBadge status={r.status_title || "Novo"} />, className: "green-col-status" },
    { title: "Temperatura", value: (r) => TEMPERATURES[r.temperature as keyof typeof TEMPERATURES]?.label, cell: (r) => <TemperatureBadge value={r.temperature} />, className: "green-col-temperature" },
    { title: "Operadora", value: (r) => r.operator_name, className: "green-col-operator" },
    { title: "Plano", value: (r) => r.current_plan_name, className: "green-col-plan" },
    { title: "Vidas", value: (r) => r.lives_qty, className: "text-center green-col-small" },
    { title: "Valor pago", value: (r) => money(r.current_paid_value), sort: (r) => Number(r.current_paid_value ?? 0), className: "text-end green-col-money" },
    { title: "Valor proposta", value: (r) => money(r.proposed_value), sort: (r) => Number(r.proposed_value ?? 0), className: "text-end green-col-money" },
    { title: "Reajuste", value: (r) => r.renewal_month, className: "text-center green-col-small" },
    { title: "Regiao", value: (r) => r.region, className: "green-col-region" },
    { title: "Hospital", value: (r) => r.preferred_hospital_text, className: "green-col-hospital" },
    {
      title: "Ações",
      className: "option",
      cell: (r) => (
        <div className="green-crm-action-group">
          <Link className="btn btn-default btn-sm" title="Abrir ficha" aria-label="Abrir ficha" to={`/green_crm/lead/${r.id}`}><Eye size={16} /></Link>
          {may.manageLeads && <IconButton title="Editar lead" onClick={() => modal((close) => <LeadModal id={r.id} onClose={close} />)}><Pencil size={16} /></IconButton>}
          {may.manageSales && <IconButton title="Criar cotação" onClick={() => modal((close) => <QuoteModal leadId={r.id} onClose={close} />)}><FileText size={16} /></IconButton>}
          {may.manageSales && r.status_title !== "Vendido" && (
            <IconButton title="Converter em venda" onClick={() => modal((close) => <SaleModal leadId={r.id} onClose={close} />)}><ShoppingCart size={16} /></IconButton>
          )}
          {may.manageLeads && <IconButton title="Excluir" onClick={() => action(() => del(`/leads/${r.id}`), { title: "Excluir cliente?", label: "Excluir" })}><Trash2 size={16} /></IconButton>}
        </div>
      ),
    },
  ];

  const text = (label: string, name: string, type = "text") => (
    <Field label={label} col={3}><input className="form-control" type={type} {...filters.bind(name)} /></Field>
  );
  const select = (label: string, name: string, items: { id: string | number; label: string }[]) => (
    <Field label={label} col={3}><select className="form-select" {...filters.bind(name)}><Options items={items} blank={label} /></select></Field>
  );
  const named = (list: any[] | undefined) => (list ?? []).map((i) => ({ id: i.id, label: i.name ?? i.title }));

  return (
    <Page
      title="Clientes / Capa comercial"
      subtitle={'Capa de atendimento com os dados principais do cliente e filtros por coluna. Use "Filtros da capa" para buscar por cada campo apresentado.'}
      actions={may.manageLeads && <button type="button" className="btn btn-primary" onClick={() => modal((close) => <LeadModal onClose={close} />)}><CirclePlus size={16} /> Novo cliente</button>}
    >
      <div className="green-crm-content-panel">
        <details className="green-crm-section-panel">
          <summary>Filtros da capa</summary>
          <form className="row mt-3" onSubmit={(e) => { e.preventDefault(); setApplied({ ...filters.values }); }}>
            {text("Cod Cliente", "client_code")}
            {text("Nome", "client_name")}
            {text("CPF/CNPJ", "document_number")}
            {text("Telefone", "phone")}
            {text("Email", "email")}
            {select("Status", "status_id", named(lookups.data?.statuses))}
            {select("Temperatura", "temperature", Object.entries(TEMPERATURES).map(([id, t]) => ({ id, label: t.label })))}
            {select("Origem", "source_id", named(lookups.data?.sources))}
            {select("Operadora", "operator_id", named(lookups.data?.operators))}
            {text("Plano", "plan")}
            {text("Qtd de vidas", "lives_qty", "number")}
            {text("Idades", "ages")}
            {select("Mes de reajuste", "renewal_month", MONTH_NAMES.slice(1).map((label, i) => ({ id: i + 1, label })))}
            {text("Valor pago (min)", "current_paid_min")}
            {text("Valor pago (max)", "current_paid_max")}
            {text("Valor proposta (min)", "proposed_min")}
            {text("Valor proposta (max)", "proposed_max")}
            {text("Regiao", "region")}
            {text("Hospital de preferencia", "hospital")}
            {text("Observacoes", "notes")}
            {text("Busca geral", "search")}
            <div className="green-crm-filter-actions">
              <button type="submit" className="btn btn-primary"><Search size={16} /> Aplicar filtros</button>
              <button type="button" className="btn btn-default" onClick={() => { filters.set(Object.fromEntries(Object.keys(filters.values).map((k) => [k, ""]))); setApplied({}); }}>Limpar</button>
            </div>
          </form>
        </details>
        <DataTable columns={columns} rows={list.data?.data} error={list.error} onRefresh={() => list.refetch()} exportName="leads" tableClass="green-table-leads" />
      </div>
    </Page>
  );
}
