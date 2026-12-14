/** Ficha da venda: o contrato, a implantação e, para quem pode ver, a comissão e o histórico. */
import type { ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { ArrowLeft, DollarSign, Eye, Pencil } from "lucide-react";
import { formatDate, formatMoney, IMPLANTATION_STATUSES, SALE_STATUSES } from "@green/domain";
import { useAbilities } from "../session";
import { Badge, Grid, Loading, show, SimpleTable, StatusBadge, useApi, useModal } from "../ui";
import { AppliedRule } from "./commission-preview";
import { Checklist, CommissionGenerationModal, SaleModal } from "./sales";

const badge = (map: Record<string, { label: string; badge: string }>, value: string) => <Badge className={map[value]?.badge ?? "bg-secondary"}>{map[value]?.label ?? value}</Badge>;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="green-crm-section-panel" aria-label={title}>
      <h4>{title}</h4>
      {children}
    </section>
  );
}

/** O vínculo entre um contrato e o que o renova aparece dos dois lados. */
function renewalItems(renewal: any): [string, ReactNode][] {
  const sale = (row: any) => <Link to={`/green_crm/sales/${row.id}`}>{row.sale_code}</Link>;
  const items: [string, ReactNode][] = [];
  if (renewal.previous) items.push(["Renovação de", sale(renewal.previous)]);
  if (renewal.opportunity) items.push(["Oportunidade de renovação", <Link to={`/green_crm/lead/${renewal.opportunity.id}`}>{renewal.opportunity.lead_code}</Link>]);
  if (renewal.next) items.push(["Renovada pela venda", sale(renewal.next)]);
  return items;
}

export function SaleRecordPage() {
  const id = Number(useParams().id);
  const installment = Number(useSearchParams()[0].get("parcela"));
  const record = useApi<any>(`/sales/${id}`);
  const modal = useModal();
  const may = useAbilities();

  return (
    <Loading query={record}>
      {(data) => {
        const { sale, client, lead, commissions, audit, access } = data;
        // Oportunidade excluída só abre para quem vê a auditoria.
        const opens = lead && (!lead.archived || access.audit);
        const leadLink = lead ? `/green_crm/lead/${lead.id}${lead.archived ? "?historico=1" : ""}` : "";
        const cancelled = ["Cancelada", "Estornada"].includes(sale.status);
        const unconfigured = access.commissions && !cancelled && !commissions.length;
        return (
          <div className="card green-inner-card">
            <header className="green-crm-page-header">
              <div>
                <h1>{sale.sale_code || `Venda #${sale.id}`}</h1>
                <div className="text-off">{sale.client_name}</div>
              </div>
              <div className="green-crm-title-actions">
                <Link className="btn btn-default" to="/green_crm/sales" title="Voltar para vendas"><ArrowLeft size={16} /> Vendas</Link>
                {opens && installment > 0 && <Link className="btn btn-default" to={`${leadLink}${lead.archived ? "&" : "?"}aba=commissions`}><ArrowLeft size={16} /> Voltar à ficha</Link>}
                {opens && <Link className="btn btn-default" to={leadLink}><Eye size={16} /> Abrir oportunidade</Link>}
                {may.manageCommissions && access.commissions && (
                  <button type="button" className="btn btn-default" onClick={() => modal((close) => <CommissionGenerationModal saleId={id} onClose={close} />)}><DollarSign size={16} /> Gerar comissões</button>
                )}
                {may.manageSales && <button type="button" className="btn btn-primary" onClick={() => modal((close) => <SaleModal id={id} onClose={close} />)}><Pencil size={16} /> Editar venda</button>}
              </div>
            </header>
            <div className="green-crm-content-panel">
              <div className="green-chip-row">
                {badge(SALE_STATUSES, sale.status)} {badge(IMPLANTATION_STATUSES, sale.implantation_status)}
              </div>
              {unconfigured && (
                <div className="alert alert-warning" role="status">
                  Comissão a configurar: a venda ainda não tem parcelas. Escolha a grade ao editar a venda ou gere a agenda.
                </div>
              )}
              <Section title="Contrato">
                <Grid items={[
                  ["Cliente", show(client?.name ?? sale.client_name)], ["Telefone", show(client?.phone_normalized || client?.phone_original)],
                  ["Operadora", show(sale.operator_name)], ["Plano", show(sale.plan_registered_name || sale.plan_name)],
                  ["Valor mensal", formatMoney(sale.sale_value)], ["Data da venda", formatDate(sale.sale_date)],
                  ["Data de implantação", formatDate(sale.implantation_date)], ["Fidelidade até", formatDate(sale.fidelity_until)],
                  ["Contrato / proposta", show(sale.contract_number)], ["Consultor", show(sale.consultant_name)],
                  ["Responsável pela implantação", show(sale.implantation_owner_name)],
                  ...renewalItems(data.renewal),
                  ["Oportunidade", !lead ? "-" : <>
                    {opens ? <Link to={leadLink}>{lead.lead_code || `GREEN-${lead.id}`}</Link> : lead.lead_code || `GREEN-${lead.id}`}
                    {lead.archived && " (excluída)"}
                  </>],
                ]} />
                {sale.notes && <p className="mt-3 mb-0"><strong>Observações</strong><br /><span className="green-pre">{sale.notes}</span></p>}
              </Section>
              <Section title="Implantação">
                <fieldset disabled={!may.manageSales}><Checklist saleId={id} /></fieldset>
              </Section>
              {access.commissions && (
                <Section title="Comissões">
                  {data.commission_rule && <AppliedRule rule={data.commission_rule} multiplier={sale.total_commission_multiplier} />}
                  <SimpleTable
                    head={["Parcela", "Competência", "Tipo", "Esperado", "Recebido", "Status"]}
                    empty="Nenhuma parcela gerada."
                    rows={commissions.map((c: any) => ({
                      key: c.id,
                      cells: [c.id === installment ? <mark aria-current="true">{c.installment_no}</mark> : c.installment_no, `${String(c.due_month).padStart(2, "0")}/${c.due_year}`, c.commission_type, formatMoney(c.expected_amount), formatMoney(c.received_amount), <StatusBadge status={c.status} />],
                    }))}
                  />
                </Section>
              )}
              {access.audit && (
                <Section title="Auditoria">
                  <SimpleTable
                    head={["Data", "Ação", "Antes", "Depois", "Usuário"]}
                    empty="Nenhum registro de auditoria."
                    rows={audit.map((a: any) => ({
                      key: a.id,
                      cells: [formatDate(a.created_at, true), a.action, <pre className="mb-0">{a.old_data}</pre>, <pre className="mb-0">{a.new_data}</pre>, show(a.user_name)],
                    }))}
                  />
                </Section>
              )}
            </div>
          </div>
        );
      }}
    </Loading>
  );
}
