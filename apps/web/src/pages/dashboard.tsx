/** index.php, dashboard_cards.php e partials/dashboard_management.php. */
import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { CirclePlus, Eye, Filter, RefreshCw, Share2, ShoppingCart, Upload, Users, XCircle, type LucideIcon } from "lucide-react";
import { formatDate, formatMoney, formatNumber, TEMPERATURES } from "@green/domain";
import { qs } from "../api";
import { PANEL_CARDS, PANEL_FILTERS, panelLink, periodText, type CardGroup, type PanelCard } from "../panel";
import { useSession } from "../session";
import { Field, IconButton, Loading, Options, Page, useApi, useFields, useLookups, useModal } from "../ui";
import { ImportModal } from "./import-modal";
import { LeadModal } from "./lead-modals";
import { SaleModal } from "./sales";

/** Sem base de cálculo o número é "indisponível", não zero. */
const format = (value: unknown, kind: PanelCard["kind"]) =>
  value === null ? "Indisponível" : kind === "money" ? formatMoney(value as string) : kind === "percent" ? `${formatNumber(value as number)}%` : String(value);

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
          <table className="table table-hover mb-0 green-crm-table green-board-table">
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

interface Board {
  data: Record<string, any>;
  blocks: Record<string, any[] | undefined>;
  filters: Record<string, unknown>;
  updated_at: string;
  access: { leads: boolean; sales: boolean; commissions: boolean; meta: boolean };
}

/** O cartão leva à lista com os mesmos registros que ele contou. Indicador sem acesso não vem na resposta. */
function Cards({ group, board }: { group: CardGroup; board: Board }) {
  return (
    <div className="row">
      {PANEL_CARDS.filter((c) => c.group === group && c.key in board.data).map((c) => (
        <div key={c.key} className="col-xl-3 col-sm-6">
          <Link to={panelLink(c, board.filters)} className="card green-crm-kpi-widget green-kpi-link" data-testid={`card-${c.key}`}>
            <div className="green-crm-kpi-content">
              <div className={`widget-icon bg-${c.color}`}><c.icon size={20} aria-hidden /></div>
              <div className="widget-details">
                <h1>{format(board.data[c.key], c.kind)}</h1>
                <span>{c.label}</span>
                <small className="d-block text-off">
                  {c.key === "conversion_rate" ? `${board.data.converted_leads} de ${board.data.total_leads}. ` : ""}
                  {c.key === "total_sales" && board.data.direct_sales > 0 ? `${board.data.direct_sales} sem oportunidade. ` : ""}
                  {c.base}
                </small>
              </div>
            </div>
          </Link>
        </div>
      ))}
    </div>
  );
}

function Section({ title, note, action, children }: { title: string; note: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="mt-3">
      <div className="d-flex flex-wrap align-items-baseline gap-2 mb-2">
        <h2 className="h5 mb-0">{title}</h2>
        <span className="text-off small">{note}</span>
        {action && <span className="ms-auto">{action}</span>}
      </div>
      {children}
    </section>
  );
}

export function DashboardPage() {
  const modal = useModal();
  const { me } = useSession();
  const [params, setParams] = useSearchParams();
  const current = Object.fromEntries(PANEL_FILTERS.map((k) => [k, params.get(k) ?? ""]));
  const board = useApi<Board>(`/dashboard${qs(current)}`);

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
        <Loading query={board}>
          {(result) => {
            const { blocks } = result;
            const period = periodText(result.filters.date_from as string, result.filters.date_to as string);
            return (
              <>
                <div className="text-off small" data-testid="panel-updated">Período: {period} · Atualizado em {formatDate(result.updated_at, true)}</div>

                <Section title="Fila de trabalho" note="O que está aberto agora." action={<Link to="/green_crm/my_day">Abrir Meu dia</Link>}>
                  <Cards group="fila" board={result} />
                  <div className="row">
                    <Block wide title="Tarefas atrasadas" rows={blocks.overdue_tasks!} empty="Nenhuma tarefa atrasada." columns={[
                      { head: "Tarefa", cell: (r) => r.title },
                      { head: "Cliente", cell: (r) => r.client_name || "-" },
                      { head: "Vencimento", cell: (r) => formatDate(r.due_date, true) },
                      { head: "Responsavel", cell: (r) => r.responsible_name || "-" },
                      { head: "Acao", cell: (r) => (r.lead_id ? <OpenLead id={r.lead_id} /> : <span className="text-off">-</span>) },
                    ]} />
                  </div>
                </Section>

                <Section title="Gestão no período" note={`Período: ${period}.`}>
                  <Cards group="gestao" board={result} />
                  <div className="row mt-3">
                    {blocks.funnel_by_status && (
                      <Block title="Leads por status" rows={blocks.funnel_by_status} empty="Nenhum lead no periodo." columns={[
                        { head: "Status", cell: (r) => r.label },
                        { head: "Leads", end: true, cell: (r) => r.total },
                      ]} />
                    )}
                    {blocks.leads_by_source && (
                      <Block title="Leads por origem" rows={blocks.leads_by_source} empty="Nenhum lead por origem." columns={[
                        { head: "Origem", cell: (r) => r.label },
                        { head: "Leads", end: true, cell: (r) => r.total },
                      ]} />
                    )}
                    {blocks.sales_by_operator && (
                      <Block title="Vendas por operadora" rows={blocks.sales_by_operator} empty="Nenhuma venda por operadora." columns={[
                        { head: "Operadora", cell: (r) => r.label },
                        { head: "Vendas", end: true, cell: (r) => r.total_sales },
                        { head: "Valor", end: true, cell: (r) => formatMoney(r.total_value) },
                      ]} />
                    )}
                    {blocks.pending_implantations && (
                      <Block title="Implantações pendentes" rows={blocks.pending_implantations} empty="Nenhuma implantacao pendente." columns={[
                        { head: "Venda", cell: (r) => r.sale_code || `SALE-${r.id}` },
                        { head: "Cliente", cell: (r) => r.client_name },
                        { head: "Operadora", cell: (r) => r.operator_name || "-" },
                        { head: "Progresso", cell: (r) => `${r.completed_items}/${r.total_items}` },
                        { head: "Acao", cell: (r) => <IconButton title="Abrir venda" onClick={() => modal((close) => <SaleModal id={r.id} onClose={close} />)}><Eye size={16} /></IconButton> },
                      ]} />
                    )}
                    <Block title="Reajustes próximos" rows={blocks.upcoming_renewals!} empty="Nenhum reajuste proximo." columns={[
                      { head: "Cliente", cell: (r) => r.client_name },
                      { head: "Operadora", cell: (r) => r.operator_name || "-" },
                      { head: "Fidelidade", cell: (r) => formatDate(r.fidelity_until) },
                      { head: "Follow-up", cell: (r) => formatDate(r.next_followup_at, true) },
                      { head: "Acao", cell: (r) => (r.sale_id
                        ? <Link to={`/green_crm/sales/${r.sale_id}`} className="btn btn-sm btn-default" title="Abrir venda" aria-label="Abrir venda"><Eye size={16} /></Link>
                        : <OpenLead id={r.lead_id} />) },
                    ]} />
                  </div>
                </Section>

                {result.access.commissions && (
                  <Section title="Financeiro" note={`Comissões pelo vencimento. Período: ${period}.`}>
                    <Cards group="financeiro" board={result} />
                    <div className="row mt-3">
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
                    </div>
                  </Section>
                )}
              </>
            );
          }}
        </Loading>
      </div>
    </Page>
  );
}
