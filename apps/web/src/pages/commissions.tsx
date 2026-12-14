/** lista_commissions e modal_commission_payment. */
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Activity, Calculator, Clock, CircleCheck, CircleX, DollarSign, Eye, Gift, RotateCcw, SquareCheck, TriangleAlert, Wrench, type LucideIcon } from "lucide-react";
import { COMMISSION_STATUSES, formatDate, formatMoney, formatNumber, MONTH_NAMES } from "@green/domain";
import { newKey, post, qs } from "../api";
import { usePanel } from "../panel";
import { useAbilities } from "../session";
import { DataTable, useServerList, type Column } from "../table";
import { Badge, Field, FormModal, Grid, IconButton, Modal, moneyInput, Options, Page, SimpleTable, useAction, useApi, useFields, useFresh, useLookups, useModal } from "../ui";
import { SaleModal } from "./sales";

const CARDS: [string, string, string, LucideIcon][] = [
  ["expected_amount_total", "Comissão prevista", "bg-primary", DollarSign],
  ["received_amount_total", "Comissão recebida", "bg-success", SquareCheck],
  ["open_amount_total", "Comissão em aberto", "bg-warning", Clock],
  ["overdue_amount_total", "Comissão vencida", "bg-danger", TriangleAlert],
  ["difference_amount_total", "Diferença esperada x recebida", "bg-info", Activity],
  ["bonus_expected_total", "Bônus previsto", "bg-primary", Gift],
  ["reversal_amount_total", "Estornos", "bg-danger", RotateCcw],
];
const TYPE_LABELS = [{ id: "comissao", label: "Comissão" }, { id: "bonus", label: "Bônus" }, { id: "ajuste", label: "Ajuste" }, { id: "estorno", label: "Estorno" }];
const competence = (c: any) => `${String(c.due_month).padStart(2, "0")}/${c.due_year}`;
/** Aberta sem nenhum recebimento: o que falta é saldo, não diferença. */
const untouched = (c: any) => ["Previsto", "A receber"].includes(c.status) && !Number(c.received_amount);
/** Segunda leitura de um cartão, tirada dos mesmos totais. */
const DETAILS: Record<string, [string, string]> = {
  received_amount_total: ["partial_received_total", "em parcelas parciais"],
  difference_amount_total: ["divergence_amount_total", "recebido a mais; o resto é saldo"],
};
const statusBadge = (status: string) => <Badge className={COMMISSION_STATUSES[status as keyof typeof COMMISSION_STATUSES] ?? "bg-secondary"}>{status}</Badge>;

function Difference({ value, status }: { value: string; status: string }) {
  const difference = Number(value);
  const [badge, label] = Math.abs(difference) < 0.01 ? ["bg-success", "ok"]
    : status === "Parcial" ? ["bg-warning", "parcial"]
    : difference < 0 ? ["bg-danger", "recebeu menos"] : ["bg-info", "recebeu mais"];
  return (
    <>
      <Badge className={badge}>{label}</Badge>
      <br />
      <span className={badge === "bg-success" ? "text-off" : ""}>{formatMoney(value)}</span>
    </>
  );
}

function PaymentModal({ installment, onClose }: { installment: any; onClose: () => void }) {
  const expected = Number(installment.expected_amount);
  const received = Number(installment.received_amount);
  const open = Math.max(0, Math.round((expected - received) * 100) / 100);
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  const f = useFields({ received_amount: moneyInput(open || expected), paid_at: now.toISOString().slice(0, 16) });
  const queryClient = useQueryClient();
  const [key] = useState(newKey);
  const save = () =>
    post(`/commissions/${installment.id}/payment`, { ...f.values, operation_key: key, version: installment.version }).catch(async (error) => {
      await queryClient.invalidateQueries();
      throw error;
    });
  return (
    <FormModal title="Dar baixa" submitLabel="Salvar baixa" size="md" onClose={onClose} onSubmit={save}>
      <div className="col-12 mb-3">
        <div>Esperado: {formatMoney(expected)}</div>
        <div>Recebido: {formatMoney(received)}</div>
        <div>Diferença atual: {formatMoney(received - expected)}</div>
        <strong>Saldo: {formatMoney(open)}</strong>
      </div>
      <Field label="Valor desta baixa"><input className="form-control" inputMode="decimal" required {...f.bind("received_amount")} /></Field>
      <Field label="Pago em"><input className="form-control" type="datetime-local" required {...f.bind("paid_at")} /></Field>
      <Field label="Forma"><input className="form-control" {...f.bind("payment_method")} /></Field>
      <Field label="Notas"><textarea className="form-control" rows={3} {...f.bind("notes")} /></Field>
    </FormModal>
  );
}

function ReverseModal({ installment, onClose }: { installment: any; onClose: () => void }) {
  const f = useFields({});
  const [key] = useState(newKey);
  const save = () => post(`/commissions/${installment.id}/reverse`, { ...f.values, operation_key: key, version: installment.version });
  return (
    <FormModal title="Estornar" submitLabel="Estornar" size="md" onClose={onClose} onSubmit={save}>
      <Field label="Justificativa do estorno (obrigatória)"><textarea className="form-control" rows={3} required autoFocus {...f.bind("notes")} /></Field>
    </FormModal>
  );
}

/** G33: a parcela aberta, com a conta do esperado, o saldo e o que já aconteceu. */
function InstallmentModal({ id, onClose }: { id: number; onClose: () => void }) {
  const detail = useFresh<{ data: any; calculation: { lines: string[] }; history: any[] | null }>(`/commissions/${id}`);
  const d = detail.data;
  return (
    <Modal title="Parcela" onClose={onClose}>
      <div className="modal-body">
        {!d ? <span className="text-off">{detail.error ? (detail.error as Error).message : "Carregando…"}</span> : (
          <>
            <p>
              <strong>{d.data.client_name}</strong> · <Link to={`/green_crm/sales/${d.data.sale_id}`} onClick={onClose}>{d.data.sale_code}</Link>{" "}
              · competência {competence(d.data)} · parcela {d.data.installment_no} {statusBadge(d.data.status)}
            </p>
            <Grid items={[
              ["Esperado", formatMoney(d.data.expected_amount)], ["Recebido", formatMoney(d.data.received_amount)],
              ["Saldo", formatMoney(d.data.open_amount)],
              ["Recebido − esperado", untouched(d.data) || ["Cancelado", "Estornado"].includes(d.data.status) ? "-" : formatMoney(d.data.difference_amount)],
            ]} />
            <h5 className="mt-3">Como o esperado foi calculado</h5>
            <ul>{d.calculation.lines.map((line) => <li key={line}>{line}</li>)}</ul>
            {d.history && (
              <>
                <h5>Histórico</h5>
                <SimpleTable
                  head={["Quando", "O quê", "Valor", "Pago em", "Observação", "Usuário"]}
                  empty="Nenhuma baixa registrada."
                  rows={d.history.map((event, key) => ({
                    key,
                    cells: [formatDate(event.at, true), event.label, event.amount === null ? "-" : formatMoney(event.amount),
                      event.paid_at ? formatDate(event.paid_at, true) : "-", event.notes || "-", event.user_name || "-"],
                  }))}
                />
              </>
            )}
          </>
        )}
      </div>
      <div className="modal-footer"><button type="button" className="btn btn-default" onClick={onClose}>Fechar</button></div>
    </Modal>
  );
}

/** F07: vendas em vigor sem parcelas, da mais antiga para a mais nova. */
function PendingSales({ list }: { list: ReturnType<typeof useServerList> }) {
  const modal = useModal();
  const columns: Column<any>[] = [
    { title: "Venda", field: "sale_code", value: (s) => s.sale_code, cell: (s) => <Link to={`/green_crm/sales/${s.id}`}>{s.sale_code}</Link> },
    { title: "Cliente", field: "client_name", className: "green-col-client", value: (s) => s.client_name },
    { title: "Operadora", value: (s) => s.operator_name || "-" },
    { title: "Valor", field: "sale_value", value: (s) => formatNumber(s.sale_value), sort: (s) => Number(s.sale_value), className: "text-end" },
    { title: "Data da venda", field: "sale_date", value: (s) => formatDate(s.sale_date), sort: (s) => s.sale_date },
    { title: "Responsável", field: "responsible_name", value: (s) => s.responsible_name || "-" },
    { title: "Dias", field: "age_days", value: (s) => s.age_days, className: "text-center" },
    { title: "Ações", className: "option", cell: (s) => <IconButton title="Configurar comissão" onClick={() => modal((close) => <SaleModal id={s.id} onClose={close} />)}><Wrench size={16} /></IconButton> },
  ];
  return (
    <>
      <p className="text-off">Vendas em vigor sem nenhuma parcela. Nada é calculado até alguém escolher a grade ou lançar a agenda.</p>
      <DataTable columns={columns} server={list} />
    </>
  );
}

export function CommissionsPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("aba") === "configurar" ? "configurar" : "parcelas";
  const pending = useServerList("/commissions/pending-sales", {}, "vendas-sem-comissao");
  const saleId = params.get("sale_id") ?? "";
  const modal = useModal();
  const action = useAction();
  const may = useAbilities();
  const lookups = useLookups();
  const f = useFields({});
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  // Como no legado, qualquer filtro recarrega a lista e os totais (com pequena espera na digitação).
  useEffect(() => {
    const timer = setTimeout(() => setFilters({ ...f.values }), 300);
    return () => clearTimeout(timer);
  }, [f.values]);
  const panel = usePanel();
  const query = qs({ ...filters, sale_id: saleId, ...panel.filters });
  const list = useServerList("/commissions", { ...filters, sale_id: saleId, ...panel.filters }, "comissoes");
  const summary = useApi<{ data: Record<string, string> }>(`/commissions/summary${query}`);

  const columns: Column<any>[] = [
    { title: "Competência", field: "competence", value: competence, sort: (c) => c.due_year * 100 + c.due_month },
    { title: "Cliente", field: "client_name", className: "green-col-client", value: (c) => c.client_name },
    { title: "Venda", field: "sale_code", value: (c) => c.sale_code },
    // Os valores vêm antes do cadastro da venda: mais à direita ficavam sob a coluna de ações.
    { title: "Esperado", field: "expected_amount", value: (c) => formatNumber(c.expected_amount), sort: (c) => Number(c.expected_amount), className: "text-end" },
    { title: "Recebido", field: "received_amount", value: (c) => formatNumber(c.received_amount), sort: (c) => Number(c.received_amount), className: "text-end" },
    { title: "Saldo", field: "open_amount", value: (c) => formatNumber(c.open_amount), sort: (c) => Number(c.open_amount), className: "text-end" },
    { title: "Diferença", field: "difference_amount", value: (c) => (untouched(c) ? "" : formatNumber(c.difference_amount)), sort: (c) => Number(c.difference_amount), cell: (c) => (untouched(c) || ["Cancelado", "Estornado"].includes(c.status) ? <span className="text-off">-</span> : <Difference value={c.difference_amount} status={c.status} />), className: "text-end" },
    { title: "Status", field: "status", value: (c) => c.status, cell: (c) => statusBadge(c.status) },
    { title: "Operadora", field: "operator_name", value: (c) => c.operator_name },
    { title: "Consultor", field: "consultant_name", value: (c) => c.consultant_name },
    { title: "Plano", field: "plan_name", value: (c) => c.plan_name },
    { title: "Valor venda", field: "sale_value", value: (c) => formatNumber(c.sale_value), sort: (c) => Number(c.sale_value), className: "text-end" },
    { title: "Tipo", field: "commission_type", value: (c) => c.commission_type },
    { title: "Parcela", field: "installment_no", value: (c) => c.installment_no, className: "text-center" },
    { title: "%", field: "commission_rate", value: (c) => c.commission_rate, className: "text-end" },
    { title: "Pagamento", field: "paid_at", value: (c) => (c.paid_at ? formatDate(c.paid_at, true) : ""), sort: (c) => c.paid_at ?? "" },
    {
      title: "Ações",
      className: "option",
      cell: (c) => (
        <div className="green-crm-action-group">
          <IconButton title="Ver cálculo" onClick={() => modal((close) => <InstallmentModal id={c.id} onClose={close} />)}><Calculator size={16} /></IconButton>
          <IconButton title="Ver venda" onClick={() => modal((close) => <SaleModal id={c.sale_id} onClose={close} />)}><Eye size={16} /></IconButton>
          {may.manageCommissions && !["Recebido", "Cancelado", "Estornado"].includes(c.status) && (
            <IconButton title="Dar baixa" onClick={() => modal((close) => <PaymentModal installment={c} onClose={close} />)}><CircleCheck size={16} /></IconButton>
          )}
          {may.manageCommissions && ["Previsto", "A receber", "Parcial"].includes(c.status) && (
            <IconButton title="Cancelar" onClick={() => action(() => post(`/commissions/${c.id}/cancel`, { operation_key: newKey(), version: c.version }), { title: "Cancelar esta parcela de comissão?", label: "Cancelar parcela" })}><CircleX size={16} /></IconButton>
          )}
          {may.manageCommissions && ["Recebido", "Parcial", "Divergente"].includes(c.status) && (
            <IconButton title="Estornar" onClick={() => modal((close) => <ReverseModal installment={c} onClose={close} />)}><RotateCcw size={16} /></IconButton>
          )}
        </div>
      ),
    },
  ];

  const year = new Date().getFullYear();
  const select = (label: string, name: string, items: { id: string | number; label: string }[]) => (
    <Field label={label} col={2}><select className="form-select" {...f.bind(name)}><Options items={items} blank={label} /></select></Field>
  );

  return (
    <Page title="Comissões">
      <ul className="nav nav-tabs green-lead-tabs" role="tablist">
        {([["parcelas", "Parcelas"], ["configurar", `A configurar (${pending.query.data?.total ?? "…"})`]] as const).map(([key, label]) => (
          <li key={key} className="nav-item">
            <button type="button" role="tab" aria-selected={tab === key} className={`nav-link ${tab === key ? "active" : ""}`} onClick={() => setParams(key === "configurar" ? { aba: key } : {}, { replace: true })}>{label}</button>
          </li>
        ))}
      </ul>
      {tab === "configurar" ? <div className="green-crm-content-panel"><PendingSales list={pending} /></div> : <div className="green-crm-content-panel">
        {panel.banner}
        <div className="row green-commission-summary">
          {CARDS.map(([key, label, color, Icon]) => (
            <div key={key} className="col-xl-3 col-sm-6">
              <div className="card green-crm-kpi-widget" data-testid={key}>
                <div className="green-crm-kpi-content">
                  <div className={`widget-icon ${color}`}><Icon size={22} aria-hidden /></div>
                  <div className="widget-details">
                    <h1>{formatMoney(summary.data?.data[key] ?? 0)}</h1><span>{label}</span>
                    {DETAILS[key] && <small className="d-block text-off">{formatMoney(summary.data?.data[DETAILS[key][0]] ?? 0)} {DETAILS[key][1]}</small>}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
        <div className="row align-items-center">
          <div className="col-md-3 mb-2"><input className="form-control" placeholder="Venda" aria-label="Venda" {...f.bind("sale_code")} /></div>
          <div className="col-md-3 mb-2"><input className="form-control" placeholder="Cliente" aria-label="Cliente" {...f.bind("client_search")} /></div>
          <div className="col-md-3 mb-2"><label><input {...f.check("only_overdue")} /> Somente vencidas</label></div>
          <div className="col-md-3 mb-2"><label><input {...f.check("only_divergent")} /> Somente divergentes</label></div>
        </div>
        <div className="row">
          {select("Competência", "due_month", MONTH_NAMES.slice(1).map((label, i) => ({ id: i + 1, label })))}
          {select("Ano", "due_year", Array.from({ length: 6 }, (_, i) => ({ id: year - 2 + i, label: String(year - 2 + i) })))}
          {select("Status", "status", Object.keys(COMMISSION_STATUSES).map((s) => ({ id: s, label: s })))}
          {select("Tipo", "commission_type", TYPE_LABELS)}
          {select("Operadora", "operator_id", (lookups.data?.operators ?? []).map((o) => ({ id: o.id, label: o.name })))}
          {select("Consultor", "consultant_id", (lookups.data?.members ?? []).map((m) => ({ id: m.id, label: m.name })))}
        </div>
        {saleId && (
          <div className="alert alert-info d-flex justify-content-between align-items-center">
            <span>Mostrando apenas as parcelas de uma venda.</span>
            <button type="button" className="btn btn-default btn-sm" onClick={() => setParams({})}>Mostrar todas</button>
          </div>
        )}
        <DataTable columns={columns} server={list} onRefresh={() => void summary.refetch()} tableClass="green-table-commissions" />
      </div>}
    </Page>
  );
}
