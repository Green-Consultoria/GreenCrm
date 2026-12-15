/** lista_sales, modal_sale, implantation_checklist e modal_commission_generation. */
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Check, CircleCheck, CirclePlus, CircleX, DollarSign, Eye, List, Pencil, RefreshCw, Repeat, Search, Upload } from "lucide-react";
import { addMonths, checklistProgress, CHECKLIST_STATUSES, competence, formatDate, formatMoney, IMPLANTATION_STATUSES, MONTH_NAMES, modalRatesFromMultiplier, parseMoney, SALE_STATUSES } from "@green/domain";
import { api, newKey, post, qs } from "../api";
import { usePanel } from "../panel";
import { useAbilities, useSession } from "../session";
import { DataTable, useServerList, type Column } from "../table";
import { ImportModal } from "./import-modal";
import { CommissionPreview } from "./commission-preview";
import { SearchBox } from "../search-box";
import { Badge, entries, Field, FormModal, IconButton, Modal, moneyInput, Options, Page, useAction, useFields, useFresh, useLookups, useModal, useToast, type Lookups, offered } from "../ui";

const SALE_STATUS_OPTIONS = Object.entries(SALE_STATUSES).map(([id, s]) => ({ id, label: s.label }));
const IMPLANTATION_OPTIONS = Object.entries(IMPLANTATION_STATUSES).map(([id, s]) => ({ id, label: s.label }));

// ---- Checklist ----

function ChecklistRow({ item, members, onSaved }: { item: any; members: { id: number; label: string }[]; onSaved: (data: any) => void }) {
  const toast = useToast();
  const [status, setStatus] = useState<string>(item.status);
  const [notes, setNotes] = useState<string>(item.notes ?? "");
  const [assignee, setAssignee] = useState<string>(String(item.assignee_id ?? ""));
  const [due, setDue] = useState<string>(item.due_date ?? "");
  const save = async () => {
    try {
      const result = await post(`/checklist/${item.id}`, { status, notes, assignee_id: assignee, due_date: due });
      toast(result.message);
      onSaved(result);
    } catch (e) {
      toast((e as Error).message, "danger");
    }
  };
  return (
    <tr>
      <td data-green-label="Item"><div><strong>{item.title}</strong><div className="small">{item.required ? <span className="badge bg-warning">Obrigatório</span> : <span className="text-off">Opcional</span>}</div></div></td>
      <td data-green-label="Status"><select className="form-select" aria-label={`Status: ${item.title}`} value={status} onChange={(e) => setStatus(e.target.value)}><Options blank={false} items={entries(CHECKLIST_STATUSES)} /></select></td>
      <td data-green-label="Responsável"><select className="form-select" aria-label={`Responsável: ${item.title}`} value={assignee} onChange={(e) => setAssignee(e.target.value)}><Options items={members} /></select></td>
      <td data-green-label="Prazo">
        <div>
          <input className="form-control" type="date" aria-label={`Prazo: ${item.title}`} value={due} onChange={(e) => setDue(e.target.value)} />
          {item.overdue && <div className="text-danger small">Vencido</div>}
        </div>
      </td>
      <td data-green-label="Nota"><textarea className="form-control" rows={2} aria-label={`Nota: ${item.title}`} placeholder="Pendência ou observação" value={notes} onChange={(e) => setNotes(e.target.value)} /></td>
      <td data-green-label="Conclusão"><div>{item.status === "concluido" ? <>{formatDate(item.completed_at, true)}<br /><span className="text-off">{item.completed_by_name || "-"}</span></> : "-"}</div></td>
      <td className="option text-center"><IconButton title={`Salvar item: ${item.title}`} onClick={save}><CircleCheck size={16} /></IconButton></td>
    </tr>
  );
}

type ChecklistData = {
  items: any[]; progress: { completed: number; total: number }; missing: string[];
  implanted: boolean; cancelled: boolean; implantation_status: string;
  reopenings: { created_at: string; user_name: string | null; reason: string; previous_date: string | null }[];
};

function ReopenModal({ saleId, onClose }: { saleId: number; onClose: () => void }) {
  const [reason, setReason] = useState("");
  return (
    <FormModal title="Reabrir implantação" size="md" submitLabel="Reabrir" onClose={onClose} onSubmit={() => post(`/sales/${saleId}/reopen-implantation`, { reason })}>
      <Field label="Motivo" hint="A data de implantação atual fica registrada junto com o motivo.">
        <textarea className="form-control" rows={3} required value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormModal>
  );
}

export function Checklist({ saleId }: { saleId: number }) {
  const queryClient = useQueryClient();
  const list = useFresh<ChecklistData>(`/sales/${saleId}/checklist`);
  const lookups = useLookups();
  const may = useAbilities();
  const modal = useModal();
  if (!list.data) return <div className="text-off">Carregando…</div>;
  const { items, progress, missing, implanted, cancelled, reopenings } = list.data;
  const members = (lookups.data?.members ?? []).map((m) => ({ id: m.id, label: m.name }));
  return (
    <div>
      <div className="d-flex justify-content-between align-items-center mb-2">
        <strong>Checklist de implantação</strong>
        <span className="badge bg-info">{checklistProgress(progress.completed, progress.total)}</span>
      </div>
      {implanted && !cancelled && (
        <div className="alert alert-success d-flex flex-wrap gap-2 align-items-center justify-content-between">
          <span>Implantação concluída. Para voltar um item obrigatório, reabra informando o motivo.</span>
          {may.manageSales && <button type="button" className="btn btn-default btn-sm" onClick={() => modal((close) => <ReopenModal saleId={saleId} onClose={close} />)}><RefreshCw size={14} /> Reabrir implantação</button>}
        </div>
      )}
      {!implanted && !cancelled && missing.length > 0 && <p className="text-off">Para concluir a implantação faltam: {missing.join(", ")}.</p>}
      <div className="table-responsive">
        <table className="table table-bordered mb-0 green-card-table green-checklist">
          <thead><tr><th>Item</th><th>Status</th><th>Responsável</th><th>Prazo</th><th>Nota</th><th>Conclusão</th><th>Ação</th></tr></thead>
          <tbody>
            {items.map((item) => (
              <ChecklistRow key={[item.id, item.status, item.completed_at, item.assignee_id, item.due_date, item.notes, item.required].join("|")} item={item} members={members} onSaved={() => queryClient.invalidateQueries()} />
            ))}
          </tbody>
        </table>
      </div>
      {reopenings.length > 0 && (
        <ul className="list-unstyled mt-2 mb-0" aria-label="Reaberturas">
          {reopenings.map((r) => (
            <li key={r.created_at}>Reaberta em {formatDate(r.created_at, true)} por {r.user_name || "-"}: {r.reason} <span className="text-off">Data anterior: {formatDate(r.previous_date)}.</span></li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---- Modal de venda ----

interface LeadHit {
  id: number; text: string; client_id: number; client_name: string; phone: string | null; current_operator_id: number;
  current_plan: string | null; current_paid_value: string | null; proposed_value: string | null;
  lead_code: string | null; lives_qty: number | null; source_title: string | null;
}
interface ClientHit { id: number; text: string }

const findLeads = (q: string) => api<LeadHit[]>("/sales/search-leads", { body: { q } });
const findClients = (q: string) => api<ClientHit[]>("/sales/search-clients", { body: { q } });

const leadHit = (lead: any): LeadHit | null => {
  if (!lead) return null;
  const phone = lead.phone_normalized || lead.phone_original;
  return {
    id: lead.id, text: [lead.lead_code || `LEAD-${lead.id}`, lead.client_name, phone].filter(Boolean).join(" - "), client_id: lead.client_id,
    client_name: lead.client_name, phone, current_operator_id: lead.current_operator_id, current_plan: lead.current_plan_name,
    current_paid_value: lead.current_paid_value, proposed_value: lead.proposed_value,
    lead_code: lead.lead_code, lives_qty: lead.lives_qty, source_title: lead.source_title,
  };
};
const clientHit = (client: any): ClientHit | null =>
  client ? { id: client.id, text: [client.name, client.document_number, client.phone_normalized || client.phone_original].filter(Boolean).join(" - ") } : null;

/** O que vai virar venda, para conferir antes de confirmar. */
export function SaleSummary({ client, lives, value, responsible, origin }: { client?: string; lives?: number | null; value: string; responsible?: string; origin: string }) {
  const rows = [["Cliente", client], ["Vidas", lives], ["Valor", value], ["Responsável", responsible], ["Origem", origin]] as const;
  return (
    <section className="green-sale-summary" aria-label="Resumo da venda">
      {rows.map(([label, shown]) => <div key={label}><span>{label}</span><strong>{shown || "-"}</strong></div>)}
    </section>
  );
}

/** G34: o que o cancelamento faz, lido antes de confirmar. */
function CancelImpact({ saleId }: { saleId: number }) {
  const impact = useFresh<{ renewal_tasks: number; commissions: null | { future: { count: number; amount: string }; overdue: { count: number; amount: string }; received: string } }>(`/sales/${saleId}/cancel-impact`);
  if (!impact.data) return <span className="text-off">{impact.error ? (impact.error as Error).message : "Conferindo o impacto…"}</span>;
  const { commissions, renewal_tasks } = impact.data;
  return (
    <ul className="mb-0" data-testid="cancel-impact">
      <li>A venda passa a Cancelada, sai das carteiras ativas e a implantação fica cancelada.</li>
      {commissions && <li>{commissions.future.count} parcela(s) futura(s) cancelada(s), encerrando {formatMoney(commissions.future.amount)} de saldo.</li>}
      {commissions && commissions.overdue.count > 0 && <li>{commissions.overdue.count} parcela(s) vencida(s) em aberto ({formatMoney(commissions.overdue.amount)}) continua(m) para conferência.</li>}
      {commissions && <li>{formatMoney(commissions.received)} já recebidos continuam registrados. Nenhum estorno é criado.</li>}
      {renewal_tasks > 0 && <li>{renewal_tasks} retorno(s) de reajuste em aberto cancelado(s).</li>}
    </ul>
  );
}

export function SaleModal({ id, leadId, onClose }: { id?: number; leadId?: number; onClose: () => void }) {
  const lookups = useLookups();
  const form = useFresh<{ sale: any; lead: any; client: any }>(`/sales/form${qs({ id, lead_id: leadId })}`);
  const title = id ? "Editar venda" : "Nova venda";
  if (!lookups.data || !form.data) {
    return (
      <Modal title={title} onClose={onClose} size="xl">
        <div className="modal-body">{form.error ? <div className="alert alert-danger">{(form.error as Error).message}</div> : <span className="text-off">Carregando…</span>}</div>
      </Modal>
    );
  }
  return <SaleForm title={title} data={form.data} leadId={leadId} lookups={lookups.data} onClose={onClose} />;
}

function SaleForm({ title, data, leadId, lookups, onClose }: { title: string; data: { sale: any; lead: any; client: any }; leadId?: number; lookups: Lookups; onClose: () => void }) {
  const { me } = useSession();
  const navigate = useNavigate();
  const sale = data.sale ?? {};
  const [lead, setLead] = useState<LeadHit | null>(leadHit(data.lead));
  const [client, setClient] = useState<ClientHit | null>(clientHit(data.client));
  const [preview, setPreview] = useState<any>(null);
  const [requestId] = useState(newKey);
  const f = useFields({
    operator_id: sale.operator_id ?? "",
    consultant_id: sale.consultant_id ?? me.user.id,
    plan_id: sale.plan_id ?? "",
    plan_name: sale.plan_name ?? "",
    sale_date: sale.sale_date ?? new Date().toLocaleDateString("sv-SE"),
    sale_value: moneyInput(sale.sale_value),
    implantation_date: sale.implantation_date ?? "",
    fidelity_until: sale.fidelity_until ?? "",
    contract_number: sale.contract_number ?? "",
    commission_grade_id: sale.commission_grade_id ?? "",
    status: sale.status ?? "Vendida",
    notes: sale.notes ?? "",
  });
  // A implantação é do checklist; o formulário só diz se a venda segue em vigor.
  const contract = useFresh<ChecklistData>(`/sales/${sale.id}/checklist`, !!sale.id);
  const implantation = contract.data?.implantation_status ?? sale.implantation_status ?? "nao_iniciada";
  const live = !sale.status || ["Cancelada", "Estornada"].includes(sale.status) ? "Vendida" : sale.status;
  // O que estava na tela ao abrir: o checklist pode mudar a venda enquanto a janela continua aberta.
  const [opened] = useState(() => ({ live, implantationDate: (sale.implantation_date ?? "") as string }));
  const quickClear = { quick_client_name: "", quick_client_phone: "", quick_client_email: "", quick_client_document: "" };

  const applyLead = (hit: LeadHit | null) => {
    if (!hit) return;
    const patch: Record<string, unknown> = {};
    if (hit.client_id) {
      setClient({ id: hit.client_id, text: [hit.client_name || `Cliente #${hit.client_id}`, hit.phone].filter(Boolean).join(" - ") });
      Object.assign(patch, quickClear);
    }
    if (hit.current_operator_id) patch.operator_id = hit.current_operator_id;
    if (hit.current_plan) patch.plan_name = hit.current_plan;
    const suggested = hit.proposed_value || hit.current_paid_value;
    if (suggested) patch.sale_value = Number(suggested) ? moneyInput(suggested) : "";
    f.set(patch);
  };

  const loadPreview = async (gradeId = f.values.commission_grade_id) => {
    if (!gradeId) return setPreview(null);
    const { sale_value, sale_date, operator_id, plan_id } = f.values;
    setPreview(await post("/sales/preview-commission", { commission_grade_id: gradeId, sale_value, sale_date, operator_id, plan_id }).catch((e) => ({ status: "error", message: e.message })));
  };

  const input = (name: string, props: Record<string, unknown> = {}) => <input className="form-control" {...f.bind(name)} {...props} />;
  const plans = offered(lookups.plans, f.values.plan_id)
    .map((p) => ({ id: p.id, label: [p.operator_name, p.name].filter(Boolean).join(" - ") }));

  return (
    <FormModal
      title={title}
      size="xl"
      readOnly={!me.abilities.manageSales}
      onClose={onClose}
      onSubmit={async () => {
        const result = await post("/sales", {
          ...f.values,
          // Só vai quando a pessoa muda: a conclusão pelo checklist não é sobrescrita por um valor antigo.
          implantation_date: f.values.implantation_date === opened.implantationDate ? undefined : f.values.implantation_date,
          implantation_status: sale.id ? undefined : sale.implantation_status,
          id: sale.id,
          request_id: sale.id ? undefined : requestId,
          quote_id: sale.quote_id,
          quote_option_id: sale.quote_option_id,
          lead_id: lead?.id ?? leadId ?? "",
          client_id: client?.id ?? "",
        });
        // Converter uma oportunidade abre a venda que acabou de nascer.
        if (leadId && !sale.id) navigate(`/green_crm/sales/${result.id}`);
        return result;
      }}
    >
      <div className="col-12 mb-3">
        <span className="d-block mb-1">Buscar lead</span>
        <div className="d-flex gap-2">
          <div className="flex-grow-1">
            <SearchBox<LeadHit> label="Buscar lead" find={findLeads} selected={lead} onSelect={(hit) => { setLead(hit); applyLead(hit); }} />
          </div>
          <button type="button" className="btn btn-default" disabled={!lead} onClick={() => applyLead(lead)}><Check size={16} /> Usar dados</button>
        </div>
      </div>
      <div className="col-12 mb-3">
        <span className="d-block mb-1">Buscar cliente</span>
        <SearchBox<ClientHit> label="Buscar cliente" find={findClients} selected={client} onSelect={(hit) => { setClient(hit); if (hit) f.set(quickClear); }} />
      </div>
      <div className="col-12"><span className="d-block mb-1">Cliente rapido</span></div>
      <div className="col-md-4 mb-3">{input("quick_client_name", { placeholder: "Nome", "aria-label": "Cliente rapido: nome", disabled: !!client })}</div>
      <div className="col-md-3 mb-3">{input("quick_client_phone", { placeholder: "Telefone", "aria-label": "Cliente rapido: telefone", disabled: !!client })}</div>
      <div className="col-md-3 mb-3">{input("quick_client_email", { placeholder: "Email", "aria-label": "Cliente rapido: email", disabled: !!client })}</div>
      <div className="col-md-2 mb-3">{input("quick_client_document", { placeholder: "CPF/CNPJ", "aria-label": "Cliente rapido: CPF/CNPJ", disabled: !!client })}</div>

      <Field label="Operadora" col={6}><select className="form-select" required {...f.bind("operator_id")}><Options items={offered(lookups.operators, f.values.operator_id).map((o) => ({ id: o.id, label: o.name }))} /></select></Field>
      <Field label="Consultor" col={6}><select className="form-select" {...f.bind("consultant_id")}><Options items={lookups.members.map((m) => ({ id: m.id, label: m.name }))} /></select></Field>
      <Field label="Plano"><select className="form-select" {...f.bind("plan_id")}><Options items={plans} /></select></Field>
      <Field label="Plano livre">{input("plan_name", { placeholder: "Use se o plano nao estiver cadastrado" })}</Field>
      <Field label="Data da venda" col={6}>{input("sale_date", { type: "date", required: true })}</Field>
      <Field label="Valor da venda" col={6}>{input("sale_value", { placeholder: "R$ 0,00", inputMode: "decimal", required: true })}</Field>
      <Field label="Data de implantacao" col={6}>{input("implantation_date", { type: "date" })}</Field>
      <Field label="Fidelidade ate" col={6}>{input("fidelity_until", { type: "date" })}</Field>
      <Field label="Contrato/proposta">{input("contract_number")}</Field>
      {me.abilities.viewCommissions && (<>
      <Field label="Grade de comissão" col={9} hint="Ao salvar, gera as parcelas previstas pela versão vigente na data da venda.">
        <select
          className="form-select"
          name="commission_grade_id"
          value={f.values.commission_grade_id ?? ""}
          onChange={(e) => { f.set({ commission_grade_id: e.target.value }); void loadPreview(e.target.value); }}
        >
          <Options items={lookups.grades} />
        </select>
      </Field>
      <div className="col-md-3 mb-3 d-flex align-items-center">
        <button type="button" className="btn btn-default w-100" onClick={() => loadPreview()}><Search size={16} /> Prever comissão</button>
      </div>
      {preview && <div className="col-12"><CommissionPreview preview={preview} /></div>}
      <Field label="Bônus manual" col={6} hint="Só anotação: vai para as observações e não entra no cálculo.">{input("bonus_amount", { placeholder: "R$ 0,00", inputMode: "decimal" })}</Field>
      <Field label="Multiplicador manual" col={6} hint="Só anotação: vai para as observações e não entra no cálculo.">{input("total_commission_multiplier", { placeholder: "Ex.: 2,8" })}</Field>
      </>)}
      <Field label="Status" col={6}><select className="form-select" {...f.bind("status")}><Options blank={false} items={[[opened.live, live], ["Cancelada", "Cancelada"], ["Estornada", "Estornada"]].map(([id, shown]) => ({ id: id!, label: SALE_STATUSES[shown as keyof typeof SALE_STATUSES]?.label ?? shown! }))} /></select></Field>
      {!!sale.id && !["Cancelada", "Estornada"].includes(sale.status) && ["Cancelada", "Estornada"].includes(f.values.status) && (
        <div className="col-12"><div className="alert alert-warning"><CancelImpact saleId={sale.id} /></div></div>
      )}
      <Field label="Implantacao" col={6} hint="Definida pelo checklist de implantação.">
        <input className="form-control" readOnly value={IMPLANTATION_STATUSES[implantation as keyof typeof IMPLANTATION_STATUSES]?.label ?? implantation} />
      </Field>
      <Field label="Observacoes"><textarea className="form-control" rows={3} {...f.bind("notes")} /></Field>
      <div className="col-12">
        {sale.id ? <Checklist saleId={sale.id} /> : <div className="alert alert-info mb-0">O checklist de implantação será gerado ao salvar a venda.</div>}
      </div>
      {!sale.id && (
        <div className="col-12">
          <SaleSummary
            client={client?.text ?? String(f.values.quick_client_name ?? "")}
            lives={lead?.lives_qty}
            value={formatMoney(parseMoney(f.values.sale_value))}
            responsible={lookups.members.find((m) => m.id === Number(f.values.consultant_id))?.name}
            origin={lead ? [lead.source_title, lead.lead_code].filter(Boolean).join(" · ") || "Oportunidade" : "Venda direta"}
          />
        </div>
      )}
    </FormModal>
  );
}

// ---- Geração manual de comissões ----

interface ScheduleRow { key: number; installment_no: number; due_month: number; due_year: number; commission_rate: string; expected_amount: string; commission_type: string; notes: string }

const TYPES = [{ id: "comissao", label: "Comissão" }, { id: "bonus", label: "Bônus" }, { id: "ajuste", label: "Ajuste" }, { id: "estorno", label: "Estorno" }];
let rowKey = 0;
const rateText = (rate: number) => String(rate).replace(".", ",");
const expectedFor = (saleValue: number, rate: string) => moneyInput(saleValue * Number(parseMoney(rate) ?? 0));

export function CommissionGenerationModal({ saleId, onClose }: { saleId: number; onClose: () => void }) {
  const data = useFresh<{ sale: any; installments: any[] }>(`/sales/${saleId}/commissions`);
  if (!data.data) return <Modal title="Gerar comissões" onClose={onClose} size="xl"><div className="modal-body text-off">Carregando…</div></Modal>;
  return <GenerationForm sale={data.data.sale} hasInstallments={data.data.installments.length > 0} onClose={onClose} />;
}

function GenerationForm({ sale, hasInstallments, onClose }: { sale: any; hasInstallments: boolean; onClose: () => void }) {
  const saleValue = Number(sale.sale_value ?? 0);
  const baseDate: string = sale.sale_date || new Date().toLocaleDateString("sv-SE");
  const base = competence(baseDate);
  // Linhas acrescentadas usam só o mês (sem transbordo do dia), como no script do modal.
  const rowAt = (index: number, rate: number, due = competence(addMonths(`${baseDate.slice(0, 7)}-01`, index))): ScheduleRow => ({
    key: ++rowKey, installment_no: index + 1, ...due, commission_rate: rateText(rate), expected_amount: moneyInput(saleValue * rate), commission_type: "comissao", notes: "",
  });
  const [rows, setRows] = useState<ScheduleRow[]>(() => [1, 1, 0.8].map((rate, i) => rowAt(i, rate, competence(addMonths(baseDate, i)))));
  const [multiplier, setMultiplier] = useState("2,8");
  const currentYear = new Date().getFullYear();

  const change = (key: number, patch: Partial<ScheduleRow>) =>
    setRows((list) => list.map((row) => {
      if (row.key !== key) return row;
      const next = { ...row, ...patch };
      if (("commission_rate" in patch || "commission_type" in patch) && next.commission_type === "comissao") next.expected_amount = expectedFor(saleValue, next.commission_rate);
      return next;
    }));

  return (
    <FormModal
      title="Gerar comissões"
      submitLabel="Gerar comissões"
      size="xl"
      onClose={onClose}
      onSubmit={() => post("/commissions/generate", { sale_id: sale.id, schedule: rows.map(({ key, ...row }) => row) })}
    >
      <div className="col-12 mb-3">
        <strong>{sale.sale_code || `SALE-${sale.id}`}</strong> <span className="text-off">- {sale.client_name}</span>
        <div>Valor da venda: {formatMoney(sale.sale_value)}</div>
      </div>
      {hasInstallments && (
        <div className="col-12">
          <div className="alert alert-warning">Parcelas previstas ou a receber desta venda serão canceladas por status ao gerar uma nova agenda. Parcelas recebidas ou parciais não serão apagadas.</div>
        </div>
      )}
      <Field label="Multiplicador total" col={3}><input className="form-control" value={multiplier} onChange={(e) => setMultiplier(e.target.value)} /></Field>
      <div className="col-md-9 mb-3 d-flex align-items-end">
        <button type="button" className="btn btn-default" onClick={() => setRows(modalRatesFromMultiplier(multiplier).map((rate, i) => rowAt(i, rate)))}>
          <Repeat size={16} /> Gerar padrão por multiplicador
        </button>
      </div>
      <div className="col-12 table-responsive">
        <table className="table table-bordered green-schedule-table">
          <thead><tr><th>Parcela</th><th>Competência</th><th>Ano</th><th>Percentual</th><th>Valor esperado</th><th>Tipo</th><th>Observação</th><th /></tr></thead>
          <tbody>
            {rows.map((row, index) => {
              const label = `parcela ${index + 1}`;
              const cell = (name: keyof ScheduleRow, title: string, type = "text") => (
                <input className="form-control" type={type} aria-label={`${title} da ${label}`} value={row[name]} onChange={(e) => change(row.key, { [name]: e.target.value } as Partial<ScheduleRow>)} />
              );
              return (
                <tr key={row.key}>
                  <td>{cell("installment_no", "Número", "number")}</td>
                  <td>
                    <select className="form-select" aria-label={`Competência da ${label}`} value={row.due_month} onChange={(e) => change(row.key, { due_month: Number(e.target.value) })}>
                      <Options blank={false} items={MONTH_NAMES.slice(1).map((name, i) => ({ id: i + 1, label: name }))} />
                    </select>
                  </td>
                  <td><input className="form-control" type="number" min={Math.min(currentYear - 2, base.due_year)} max={currentYear + 5} aria-label={`Ano da ${label}`} value={row.due_year} onChange={(e) => change(row.key, { due_year: Number(e.target.value) })} /></td>
                  <td>{cell("commission_rate", "Percentual")}</td>
                  <td>{cell("expected_amount", "Valor esperado")}</td>
                  <td>
                    <select className="form-select" aria-label={`Tipo da ${label}`} value={row.commission_type} onChange={(e) => change(row.key, { commission_type: e.target.value })}>
                      <Options blank={false} items={TYPES} />
                    </select>
                  </td>
                  <td>{cell("notes", "Observação")}</td>
                  <td className="text-center">
                    <IconButton title={`Remover ${label}`} onClick={() => rows.length > 1 && setRows(rows.filter((r) => r.key !== row.key))}><CircleX size={16} /></IconButton>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <button type="button" className="btn btn-default btn-sm" onClick={() => setRows([...rows, rowAt(rows.length, 1)])}><CirclePlus size={16} /> Adicionar parcela</button>
      </div>
    </FormModal>
  );
}

// ---- Lista ----

export function SalesPage() {
  const modal = useModal();
  const action = useAction();
  const { me } = useSession();
  const lookups = useLookups();
  const filters = useFields({});
  const [applied, setApplied] = useState<Record<string, unknown>>({});
  const panel = usePanel();
  const list = useServerList("/sales", { ...applied, ...panel.filters }, "vendas");

  const badge = (map: Record<string, { label: string; badge: string }>, value: string) => <Badge className={map[value]?.badge ?? "bg-secondary"}>{map[value]?.label ?? value}</Badge>;

  const columns: Column<any>[] = [
    { title: "Código", field: "code", value: (s) => s.sale_code || s.id, sort: (s) => s.id, cell: (s) => <Link to={`/green_crm/sales/${s.id}`}>{s.sale_code || s.id}</Link> },
    { title: "Cliente", field: "client_name", className: "green-col-client", value: (s) => s.client_name },
    { title: "Lead", field: "lead_code", value: (s) => (s.lead_id ? s.lead_code || `GREEN-${s.lead_id}` : "-"), cell: (s) => (s.lead_id ? <Link to={`/green_crm/lead/${s.lead_id}`}>{s.lead_code || `GREEN-${s.lead_id}`}</Link> : "-") },
    { title: "Operadora", field: "operator_name", value: (s) => s.operator_name },
    { title: "Plano", field: "plan", value: (s) => s.plan_registered_name || s.plan_name },
    { title: "Data venda", field: "sale_date", value: (s) => formatDate(s.sale_date), sort: (s) => s.sale_date ?? "" },
    { title: "Valor venda", field: "sale_value", value: (s) => formatMoney(s.sale_value), sort: (s) => Number(s.sale_value ?? 0), className: "text-end" },
    { title: "Data implantação", field: "implantation_date", value: (s) => formatDate(s.implantation_date), sort: (s) => s.implantation_date ?? "" },
    { title: "Fidelidade", field: "fidelity_until", value: (s) => formatDate(s.fidelity_until), sort: (s) => s.fidelity_until ?? "" },
    { title: "Status", field: "status", value: (s) => SALE_STATUSES[s.status as keyof typeof SALE_STATUSES]?.label ?? s.status, cell: (s) => badge(SALE_STATUSES, s.status) },
    { title: "Implantação", field: "implantation_status", value: (s) => IMPLANTATION_STATUSES[s.implantation_status as keyof typeof IMPLANTATION_STATUSES]?.label ?? s.implantation_status, cell: (s) => badge(IMPLANTATION_STATUSES, s.implantation_status) },
    { title: "Checklist", field: "checklist", value: (s) => checklistProgress(s.implantation_checklist_completed, s.implantation_checklist_total) },
    { title: "Pendência", value: (s) => [s.next_item_title, s.next_item_due && `até ${formatDate(s.next_item_due)}`, s.next_item_assignee].filter(Boolean).join(" · ") || "-" },
    { title: "Contrato", field: "contract_number", value: (s) => s.contract_number || "-" },
    {
      title: "Ações",
      className: "option",
      cell: (s) => (
        <div className="green-crm-action-group">
          <IconButton title={me.abilities.manageSales ? "Editar venda" : "Ver venda"} onClick={() => modal((close) => <SaleModal id={s.id} onClose={close} />)}>{me.abilities.manageSales ? <Pencil size={16} /> : <Eye size={16} />}</IconButton>
          {me.abilities.manageCommissions && <IconButton title="Gerar comissões" onClick={() => modal((close) => <CommissionGenerationModal saleId={s.id} onClose={close} />)}><DollarSign size={16} /></IconButton>}
          {me.abilities.viewCommissions && <Link className="btn btn-default btn-sm" title="Ver comissões" aria-label="Ver comissões" to={`/green_crm/commissions?sale_id=${s.id}`}><List size={16} /></Link>}
          {!!s.commission_grade_id && me.abilities.recalculateCommissions && (
            <IconButton
              title="Recalcular comissão (preserva recebidas)"
              onClick={() => action(() => post(`/sales/${s.id}/recalculate`, { operation_key: newKey(), agenda_version: s.agenda_version }), { title: "Recalcular as comissões desta venda? Parcelas previstas serão substituídas; recebidas são preservadas.", label: "Recalcular" })}
            ><RefreshCw size={16} /></IconButton>
          )}
          {me.abilities.manageSales && s.status !== "Cancelada" && (
            <IconButton title="Cancelar venda" onClick={() => action(() => post(`/sales/${s.id}/cancel`), { title: "Cancelar venda?", label: "Cancelar venda", body: <CancelImpact saleId={s.id} /> })}><CircleX size={16} /></IconButton>
          )}
        </div>
      ),
    },
  ];

  const select = (label: string, name: string, items: { id: string | number; label: string }[]) => (
    <Field label={label} col={2}><select className="form-select" {...filters.bind(name)}><Options items={items} blank={label} /></select></Field>
  );

  return (
    <Page
      title="Vendas"
      subtitle="Vendas fechadas, implantação e geração de comissões por contrato."
      actions={
        <>
          {me.abilities.importSales && <button type="button" className="btn btn-default" title="Importar Excel CRM Vendidos" onClick={() => modal((close) => <ImportModal onClose={close} />)}><Upload size={16} /> Importar vendidos</button>}
          {me.abilities.manageSales && <button type="button" className="btn btn-primary" onClick={() => modal((close) => <SaleModal onClose={close} />)}><CirclePlus size={16} /> Nova venda</button>}
        </>
      }
    >
      <div className="green-crm-content-panel">
        {panel.banner}
        <form className="row align-items-end" onSubmit={(e) => { e.preventDefault(); setApplied({ ...filters.values }); }}>
          <Field label="De" col={2}><input className="form-control" type="date" {...filters.bind("date_from")} /></Field>
          <Field label="Até" col={2}><input className="form-control" type="date" {...filters.bind("date_to")} /></Field>
          {select("Operadora", "operator_id", (lookups.data?.operators ?? []).map((o) => ({ id: o.id, label: o.name })))}
          {select("Status", "status", SALE_STATUS_OPTIONS)}
          {select("Implantação", "implantation_status", IMPLANTATION_OPTIONS)}
          <div className="col-md-2 mb-3 green-crm-filter-actions">
            <button type="submit" className="btn btn-primary" title="Aplicar filtros" aria-label="Aplicar filtros"><Search size={16} /></button>
            <button type="button" className="btn btn-default" onClick={() => { filters.set({ date_from: "", date_to: "", operator_id: "", status: "", implantation_status: "" }); setApplied({}); }}>Limpar</button>
          </div>
        </form>
        <DataTable columns={columns} server={list} exportName="vendas" tableClass="green-table-sales" />
      </div>
    </Page>
  );
}
