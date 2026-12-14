/** lista_renewals.php. O prompt() da data do follow-up virou uma janela com campo de data. */
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Calendar, Eye, FileText, MessageCircle, ShoppingCart } from "lucide-react";
import { formatDate, formatMoney, MONTH_NAMES, temperatureInfo, TEMPERATURES } from "@green/domain";
import { post } from "../api";
import { useAbilities } from "../session";
import { DataTable, useServerList, type Column } from "../table";
import { Badge, Field, FormModal, IconButton, Options, Page, StatusBadge, TemperatureBadge, useFields, useLookups, useModal } from "../ui";
import { InteractionModal } from "./lead-modals";
import { QuoteModal } from "./quotes";
import { SaleModal } from "./sales";

const inOneWeek = () => {
  const date = new Date(Date.now() + 7 * 86_400_000);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

function FollowupModal({ leadId, onClose }: { leadId: number; onClose: () => void }) {
  const f = useFields({ due_at: inOneWeek() });
  return (
    <FormModal title="Follow-up de reajuste" size="md" onClose={onClose} onSubmit={() => post("/renewals/followup", { lead_id: leadId, due_at: f.values.due_at })} submitLabel="Criar tarefa">
      <Field label="Data do follow-up"><input className="form-control" type="date" required {...f.bind("due_at")} /></Field>
    </FormModal>
  );
}

export function RenewalsPage() {
  const may = useAbilities();
  const modal = useModal();
  const lookups = useLookups();
  const f = useFields({ fidelity_days: "90", inactive_days: "30" });
  const [applied, setApplied] = useState<Record<string, unknown>>(f.values);
  useEffect(() => {
    const timer = setTimeout(() => setApplied(f.values), 300);
    return () => clearTimeout(timer);
  }, [f.values]);
  const list = useServerList("/renewals", applied, "reajustes");

  const columns: Column<any>[] = [
    {
      title: "Cliente",
      className: "green-col-client",
      field: "client_name",
      value: (r) => r.client_name,
      cell: (r) => (
        <>
          {r.client_name}
          {r.lead_id && !!(r.no_future_task || r.no_recent_contact) && (
            <div className="mt-1">
              {!!r.no_future_task && <Badge className="bg-warning me-1">Sem tarefa futura</Badge>}
              {!!r.no_recent_contact && <Badge className="bg-danger">Sem contato recente</Badge>}
            </div>
          )}
        </>
      ),
    },
    { title: "Telefone", field: "phone", value: (r) => r.phone_normalized || r.phone_original || "-" },
    { title: "Lead", field: "lead_code", value: (r) => (r.lead_id ? r.lead_code || `LEAD-${r.lead_id}` : "-") },
    { title: "Operadora atual", field: "operator_name", value: (r) => r.operator_name || "-" },
    { title: "Plano atual", field: "plan_name", value: (r) => r.plan_name || "-" },
    { title: "Valor pago atual", field: "current_paid_value", className: "text-end", value: (r) => formatMoney(r.current_paid_value), sort: (r) => Number(r.current_paid_value ?? 0) },
    { title: "Valor proposta", field: "proposed_value", className: "text-end", value: (r) => formatMoney(r.proposed_value), sort: (r) => Number(r.proposed_value ?? 0) },
    { title: "Mês reajuste", field: "renewal_month", className: "text-center", value: (r) => MONTH_NAMES[r.renewal_month ?? 0]?.replace("Marco", "Março") || "-", sort: (r) => r.renewal_month ?? 0 },
    { title: "Fidelidade até", field: "fidelity_until", value: (r) => formatDate(r.fidelity_until), sort: (r) => r.fidelity_until ?? "" },
    { title: "Temperatura", field: "temperature", value: (r) => temperatureInfo(r.temperature).label, cell: (r) => <TemperatureBadge value={r.temperature} /> },
    { title: "Status", field: "status_title", value: (r) => r.status_title || "-", cell: (r) => (r.status_title ? <StatusBadge status={r.status_title} /> : "-") },
    { title: "Último contato", field: "last_contact_at", value: (r) => formatDate(r.last_contact_at, true), sort: (r) => r.last_contact_at ?? "" },
    { title: "Próximo follow-up", field: "next_followup_at", value: (r) => formatDate(r.next_followup_at, true), sort: (r) => r.next_followup_at ?? "" },
    { title: "Responsável", field: "owner_name", value: (r) => r.owner_name || "-" },
    {
      title: "Ações",
      className: "option",
      cell: (r) =>
        r.lead_id ? (
          <div className="green-crm-action-group">
            <Link to={`/green_crm/lead/${r.lead_id}`} className="btn btn-sm btn-default" title="Abrir lead" aria-label="Abrir lead"><Eye size={16} /></Link>
            {may.manageLeads && <IconButton title="Criar tarefa de follow-up" onClick={() => modal((close) => <FollowupModal leadId={r.lead_id} onClose={close} />)}><Calendar size={16} /></IconButton>}
            {may.manageLeads && <IconButton title="Registrar interação" onClick={() => modal((close) => <InteractionModal leadId={r.lead_id} onClose={close} />)}><MessageCircle size={16} /></IconButton>}
            {may.manageSales && <IconButton title="Criar cotação" onClick={() => modal((close) => <QuoteModal leadId={r.lead_id} onClose={close} />)}><FileText size={16} /></IconButton>}
            {may.manageSales && !["Vendido", "Vendida"].includes(r.status_title) && (
              <IconButton title="Converter em venda" onClick={() => modal((close) => <SaleModal leadId={r.lead_id} onClose={close} />)}><ShoppingCart size={16} /></IconButton>
            )}
          </div>
        ) : <span className="text-off">Venda sem lead</span>,
    },
  ];

  const select = (label: string, name: string, items: { id: string | number; label: string }[]) => (
    <Field label={label} col={2}><select className="form-select" {...f.bind(name)}><Options items={items} /></select></Field>
  );

  return (
    <Page title="Reajustes" subtitle="Leads e clientes com oportunidade de contato por reajuste ou fidelidade.">
      <div className="green-crm-content-panel">
        <div className="row">
          {select("Mês de reajuste", "renewal_month", MONTH_NAMES.slice(1).map((name, i) => ({ id: i + 1, label: name.replace("Marco", "Março") })))}
          {select("Operadora", "operator_id", (lookups.data?.operators ?? []).map((o) => ({ id: o.id, label: o.name })))}
          {select("Status", "status_id", (lookups.data?.statuses ?? []).map((s) => ({ id: s.id, label: s.title })))}
          {select("Temperatura", "temperature", Object.entries(TEMPERATURES).map(([id, t]) => ({ id, label: t.label })))}
          {select("Consultor", "consultant_id", (lookups.data?.members ?? []).map((m) => ({ id: m.id, label: m.name })))}
          <Field label="Fidelidade" col={2}>
            <select className="form-select" {...f.bind("fidelity_days")}>
              <Options blank={false} items={[30, 60, 90, 120, 180].map((n) => ({ id: n, label: `Próximos ${n} dias` }))} />
            </select>
          </Field>
        </div>
        <div className="row align-items-end">
          <div className="col-md-3 mb-3"><label><input {...f.check("only_without_future_task")} /> Somente sem tarefa futura</label></div>
          <div className="col-md-4 mb-3"><label><input {...f.check("only_without_recent_contact")} /> Somente sem contato recente</label></div>
          <Field label="Dias sem contato" col={2}><input className="form-control" type="number" min={1} max={365} {...f.bind("inactive_days")} /></Field>
        </div>
        <DataTable columns={columns} server={list} rowKey={(r) => `${r.row_source}-${r.lead_id ?? r.sale_id}`} exportName="reajustes" />
      </div>
    </Page>
  );
}
