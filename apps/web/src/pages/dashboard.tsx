/** index.php, dashboard_cards.php e partials/dashboard_management.php. */
import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import {
  Activity, Calendar, CircleAlert, CircleCheck, CirclePlus, Clock, CreditCard, DollarSign, Eye, FileText, Filter, OctagonAlert, Percent, PhoneOff,
  RefreshCw, Share2, ShoppingCart, SquareCheck, Thermometer, TrendingUp, TriangleAlert, Upload, UserPlus, Users, XCircle, type LucideIcon,
} from "lucide-react";
import { formatDate, formatMoney, formatNumber, TEMPERATURES } from "@green/domain";
import { qs } from "../api";
import { useSession } from "../session";
import { Field, IconButton, Loading, Options, Page, useApi, useFields, useLookups, useModal } from "../ui";
import { ImportModal } from "./import-modal";
import { LeadModal } from "./lead-modals";
import { SaleModal } from "./sales";

const FILTERS = ["date_from", "date_to", "source_id", "consultant_id", "operator_id", "status_id", "temperature"] as const;

type Kind = "int" | "money" | "percent";
const CARDS: [key: string, label: string, icon: LucideIcon, color: string, kind: Kind][] = [
  ["total_leads", "Leads no período", Users, "primary", "int"],
  ["leads_novos", "Leads novos", UserPlus, "info", "int"],
  ["leads_quentes", "Leads quentes", Thermometer, "danger", "int"],
  ["leads_sem_contato", "Leads sem contato", PhoneOff, "warning", "int"],
  ["leads_qualificados", "Leads qualificados", CircleCheck, "success", "int"],
  ["tasks_today", "Tarefas para hoje", Calendar, "info", "int"],
  ["meta_processed", "Meta Ads processados", Share2, "primary", "int"],
  ["meta_errors", "Meta Ads com erro", OctagonAlert, "danger", "int"],
  ["proposals_sent", "Propostas enviadas", FileText, "info", "int"],
  ["total_sales", "Vendas fechadas", ShoppingCart, "success", "int"],
  ["conversion_rate", "Taxa lead para venda", Percent, "info", "percent"],
  ["total_sale_value", "Valor vendido", TrendingUp, "success", "money"],
  ["average_ticket", "Ticket medio", CreditCard, "info", "money"],
  ["commission_expected", "Comissao prevista", DollarSign, "primary", "money"],
  ["commission_received", "Comissao recebida", SquareCheck, "success", "money"],
  ["commission_open", "Comissao em aberto", Clock, "warning", "money"],
  ["commission_overdue", "Comissao vencida", TriangleAlert, "danger", "money"],
  ["commission_difference", "Diferença previsto x recebido", Activity, "info", "money"],
  ["pending_implantations", "Implantações pendentes", CircleAlert, "warning", "int"],
  ["upcoming_renewals", "Reajustes próximos", RefreshCw, "info", "int"],
  ["overdue_tasks", "Tarefas atrasadas", TriangleAlert, "danger", "int"],
];

const format = (value: unknown, kind: Kind) =>
  kind === "money" ? formatMoney(value as string) : kind === "percent" ? `${formatNumber(value as number)}%` : String(value ?? 0);

export function KpiCard({ label, value, icon: Icon, color, col = "col-xl-3 col-sm-6" }: { label: string; value: ReactNode; icon: LucideIcon; color: string; col?: string }) {
  return (
    <div className={col}>
      <div className="card green-crm-kpi-widget">
        <div className="green-crm-kpi-content">
          <div className={`widget-icon bg-${color}`}><Icon size={20} aria-hidden /></div>
          <div className="widget-details"><h1>{value}</h1><span>{label}</span></div>
        </div>
      </div>
    </div>
  );
}

type Cell = { head: string; end?: boolean; cell: (row: any) => ReactNode };

function Block({ title, wide, rows, empty, columns }: { title: string; wide?: boolean; rows: any[]; empty: string; columns: Cell[] }) {
  return (
    <section className={wide ? "col-12" : "col-lg-6"} aria-label={title}>
      <div className="green-crm-section-panel">
        <h4>{title}</h4>
        <div className="table-responsive">
          <table className="table table-hover mb-0 green-crm-table">
            <thead><tr>{columns.map((c) => <th key={c.head} className={c.end ? "text-end" : undefined}>{c.head}</th>)}</tr></thead>
            <tbody>
              {rows.map((row, i) => <tr key={i}>{columns.map((c) => <td key={c.head} className={c.end ? "text-end" : undefined}>{c.cell(row)}</td>)}</tr>)}
              {!rows.length && <tr><td colSpan={columns.length} className="text-center text-off">{empty}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

const OpenLead = ({ id }: { id: number }) => <Link to={`/green_crm/lead/${id}`} className="btn btn-sm btn-default" title="Abrir lead" aria-label="Abrir lead"><Eye size={16} /></Link>;

function FilterPanel({ current, onApply }: { current: Record<string, string>; onApply: (values: Record<string, string>) => void }) {
  const lookups = useLookups();
  const f = useFields(current);
  const select = (label: string, name: string, items: { id: string | number; label: string }[]) => (
    <Field label={label} col={2}><select className="form-select" {...f.bind(name)}><Options items={items} /></select></Field>
  );
  return (
    <form className="row align-items-end" onSubmit={(e) => { e.preventDefault(); onApply(f.values as Record<string, string>); }}>
      <Field label="Período início" col={2}><input className="form-control" type="date" {...f.bind("date_from")} /></Field>
      <Field label="Período fim" col={2}><input className="form-control" type="date" {...f.bind("date_to")} /></Field>
      {select("Origem", "source_id", (lookups.data?.sources ?? []).map((s) => ({ id: s.id, label: s.title })))}
      {select("Consultor", "consultant_id", (lookups.data?.members ?? []).map((m) => ({ id: m.id, label: m.name })))}
      {select("Operadora", "operator_id", (lookups.data?.operators ?? []).map((o) => ({ id: o.id, label: o.name })))}
      {select("Status", "status_id", (lookups.data?.statuses ?? []).map((s) => ({ id: s.id, label: s.title })))}
      {select("Temperatura", "temperature", Object.entries(TEMPERATURES).map(([id, t]) => ({ id, label: t.label })))}
      <div className="col-12 mb-3 green-crm-filter-actions">
        <button type="submit" className="btn btn-default"><Filter size={16} /> Aplicar filtros</button>
        <button type="button" className="btn btn-default" onClick={() => onApply({})}><XCircle size={16} /> Limpar</button>
      </div>
    </form>
  );
}

export function DashboardPage() {
  const modal = useModal();
  const { me } = useSession();
  const [params, setParams] = useSearchParams();
  const current = Object.fromEntries(FILTERS.map((k) => [k, params.get(k) ?? ""]));
  const board = useApi<{ data: Record<string, any>; blocks: Record<string, any[]>; access: { commissions: boolean; meta: boolean } }>(`/dashboard${qs(current)}`);

  return (
    <Page
      title="Green Dashboard"
      actions={
        <>
          <Link className="btn btn-primary" to="/green_crm/leads"><Users size={16} /> Abrir Clientes / Capa</Link>
          {me.abilities.manageLeads && <button type="button" className="btn btn-default" onClick={() => modal((close) => <LeadModal onClose={close} />)}><CirclePlus size={16} /> Novo cliente</button>}
          {me.abilities.manageSales && <button type="button" className="btn btn-default" onClick={() => modal((close) => <SaleModal onClose={close} />)}><ShoppingCart size={16} /> Nova venda</button>}
          {me.abilities.importSales && <button type="button" className="btn btn-default" title="Importar Excel CRM Vendidos" onClick={() => modal((close) => <ImportModal onClose={close} />)}><Upload size={16} /> Importar vendidos</button>}
          <Link className="btn btn-default" to="/green_crm/renewals"><RefreshCw size={16} /> Ver reajustes</Link>
          {me.abilities.metaView && <Link className="btn btn-default" to="/green_meta_leads" title="Ver leads do Facebook / Trafego Pago"><Share2 size={16} /> Ver leads Facebook</Link>}
        </>
      }
    >
      <div className="green-crm-content-panel">
        <FilterPanel key={params.toString()} current={current} onApply={(values) => setParams(new URLSearchParams(Object.entries(values).filter(([, v]) => v)))} />
        <div className="text-off small mb-2">O período considera a criação dos leads, a data das vendas e o vencimento de comissões e tarefas.</div>
        <Loading query={board}>
          {({ data, blocks, access }) => (
            <>
              <div className="row">
                {/* Indicador que a pessoa não pode ver some, em vez de aparecer zerado. */}
                {CARDS.filter(([key]) => (access.commissions || !key.startsWith("commission_")) && (access.meta || !key.startsWith("meta_"))).map(([key, label, icon, color, kind]) => (
                  <KpiCard key={key} label={label} icon={icon} color={color} value={format(data[key], kind)} />
                ))}
              </div>
              <div className="row mt-3">
                <Block title="Leads por status" rows={blocks.funnel_by_status!} empty="Nenhum lead no periodo." columns={[
                  { head: "Status", cell: (r) => r.label },
                  { head: "Leads", end: true, cell: (r) => r.total },
                ]} />
                <Block title="Leads por origem" rows={blocks.leads_by_source!} empty="Nenhum lead por origem." columns={[
                  { head: "Origem", cell: (r) => r.label },
                  { head: "Leads", end: true, cell: (r) => r.total },
                ]} />
                <Block title="Vendas por operadora" rows={blocks.sales_by_operator!} empty="Nenhuma venda por operadora." columns={[
                  { head: "Operadora", cell: (r) => r.label },
                  { head: "Vendas", end: true, cell: (r) => r.total_sales },
                  { head: "Valor", end: true, cell: (r) => formatMoney(r.total_value) },
                ]} />
                {access.commissions && (
                  <>
                  <Block title="Comissão por competência" rows={blocks.commission_by_competence!} empty="Nenhuma comissao no filtro." columns={[
                    { head: "Competencia", cell: (r) => (r.due_year ? `${String(r.due_month).padStart(2, "0")}/${r.due_year}` : "Anteriores") },
                    { head: "Prevista", end: true, cell: (r) => formatMoney(r.expected_amount) },
                    { head: "Recebida", end: true, cell: (r) => formatMoney(r.received_amount) },
                  ]} />
                  <Block title="Comissões por parceiro/grade" rows={blocks.commission_by_partner!} empty="Nenhuma comissao por parceiro." columns={[
                    { head: "Grade", cell: (r) => r.label },
                    { head: "Parceiro", cell: (r) => r.partner_name || "-" },
                    { head: "Prevista", end: true, cell: (r) => formatMoney(r.expected_amount) },
                    { head: "Recebida", end: true, cell: (r) => formatMoney(r.received_amount) },
                  ]} />
                  <Block title="Comissões por operadora" rows={blocks.commission_by_operator!} empty="Nenhuma comissao por operadora." columns={[
                    { head: "Operadora", cell: (r) => r.label },
                    { head: "Prevista", end: true, cell: (r) => formatMoney(r.expected_amount) },
                    { head: "Recebida", end: true, cell: (r) => formatMoney(r.received_amount) },
                  ]} />
                  </>
                )}
                <Block title="Implantações pendentes" rows={blocks.pending_implantations!} empty="Nenhuma implantacao pendente." columns={[
                  { head: "Venda", cell: (r) => r.sale_code || `SALE-${r.id}` },
                  { head: "Cliente", cell: (r) => r.client_name },
                  { head: "Operadora", cell: (r) => r.operator_name || "-" },
                  { head: "Progresso", cell: (r) => `${r.completed_items}/${r.total_items}` },
                  { head: "Acao", cell: (r) => <IconButton title="Abrir venda" onClick={() => modal((close) => <SaleModal id={r.id} onClose={close} />)}><Eye size={16} /></IconButton> },
                ]} />
                <Block title="Reajustes próximos" rows={blocks.upcoming_renewals!} empty="Nenhum reajuste proximo." columns={[
                  { head: "Cliente", cell: (r) => r.client_name },
                  { head: "Operadora", cell: (r) => r.operator_name || "-" },
                  { head: "Fidelidade", cell: (r) => formatDate(r.fidelity_until) },
                  { head: "Follow-up", cell: (r) => formatDate(r.next_followup_at, true) },
                  { head: "Acao", cell: (r) => (r.sale_id
                    ? <Link to={`/green_crm/sales/${r.sale_id}`} className="btn btn-sm btn-default" title="Abrir venda" aria-label="Abrir venda"><Eye size={16} /></Link>
                    : <OpenLead id={r.lead_id} />) },
                ]} />
                <Block wide title="Tarefas atrasadas" rows={blocks.overdue_tasks!} empty="Nenhuma tarefa atrasada." columns={[
                  { head: "Tarefa", cell: (r) => r.title },
                  { head: "Cliente", cell: (r) => r.client_name || "-" },
                  { head: "Vencimento", cell: (r) => formatDate(r.due_date, true) },
                  { head: "Responsavel", cell: (r) => r.responsible_name || "-" },
                  { head: "Acao", cell: (r) => (r.lead_id ? <OpenLead id={r.lead_id} /> : <span className="text-off">-</span>) },
                ]} />
              </div>
            </>
          )}
        </Loading>
      </div>
    </Page>
  );
}
