/** lista_quotes, modal_quote, modal_quote_option e quote_comparison. */
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ArrowLeft, Check, CircleCheck, CirclePlus, Columns2, Pencil, Send, ShoppingCart, Trash2 } from "lucide-react";
import { formatDate, formatMoney, formatNumber, QUOTE_STATUSES } from "@green/domain";
import { ApiError, del, post } from "../api";
import { usePanel } from "../panel";
import { useAbilities, useSession } from "../session";
import { SaleSummary } from "./sales";
import { DataTable, useServerList, type Column } from "../table";
import { Badge, Field, FormModal, IconButton, Loading, Modal, moneyInput, Options, Page, useAction, useApi, useFields, useFresh, useLookups, useModal, type Lookups, offered } from "../ui";

const STATUS_OPTIONS = Object.keys(QUOTE_STATUSES).map((id) => ({ id, label: id }));
/** Ordens de comparação; "preço" é a padrão. */
const OPTION_SORTS: [string, string, (a: any, b: any) => number][] = [
  ["price", "Preço", (a, b) => Number(a.monthly_value ?? Infinity) - Number(b.monthly_value ?? Infinity)],
  ["operator", "Operadora", (a, b) => String(a.operator_name ?? "").localeCompare(String(b.operator_name ?? ""), "pt-BR")],
  ["plan", "Plano", (a, b) => optionPlan(a).localeCompare(optionPlan(b), "pt-BR")],
  ["validity", "Vigência do plano", (a, b) => String(a.plan_valid_until ?? "9999").localeCompare(String(b.plan_valid_until ?? "9999"))],
];
const optionPlan = (o: any) => String(o.plan_registered_name || o.plan_name || "");
const badge = (status: string) => <Badge className={QUOTE_STATUSES[status as keyof typeof QUOTE_STATUSES] ?? "bg-secondary"}>{status}</Badge>;
const OPTION_FIELDS = [
  "operator_id", "plan_id", "plan_name", "monthly_value", "lives_qty", "product_type", "accommodation", "highlight_label",
  "coparticipation", "hospital_match", "network_notes", "preferred_hospital_notes", "pros", "cons",
];
const pick = (values: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.map((k) => [k, values[k] ?? ""]));

function OptionFields({ f, lookups, planLabel }: { f: ReturnType<typeof useFields>; lookups: Lookups; planLabel: string }) {
  const input = (name: string, props: Record<string, unknown> = {}) => <input className="form-control" {...f.bind(name)} {...props} />;
  const area = (label: string, name: string, rows = 2, placeholder?: string) => (
    <Field label={label}><textarea className="form-control" rows={rows} placeholder={placeholder} {...f.bind(name)} /></Field>
  );
  const byName = (list: any[]) => list.map((i) => ({ id: i.id, label: i.name }));
  return (
    <>
      <Field label="Operadora" col={6}><select className="form-select" {...f.bind("operator_id")}><Options items={byName(offered(lookups.operators, f.values.operator_id))} /></select></Field>
      <Field label="Plano" col={6}><select className="form-select" {...f.bind("plan_id")}><Options items={byName(offered(lookups.plans, f.values.plan_id))} /></select></Field>
      <Field label={planLabel} col={6}>{input("plan_name")}</Field>
      <Field label="Valor mensal" col={4}>{input("monthly_value", { inputMode: "decimal" })}</Field>
      <Field label="Vidas" col={2}>{input("lives_qty", { type: "number", min: 0 })}</Field>
      <Field label="Tipo de produto">{input("product_type", { placeholder: "Ex.: Saúde, Odonto, PME" })}</Field>
      <Field label="Acomodação" col={6}>{input("accommodation", { placeholder: "Ex.: Enfermaria, Apartamento" })}</Field>
      <Field label="Etiqueta" col={6}>{input("highlight_label", { placeholder: "Melhor preço, Melhor rede, Mais equilibrado, Indicado" })}</Field>
      <div className="col-md-6 mb-3"><span className="d-block">Coparticipação</span><label><input {...f.check("coparticipation")} /> Sim</label></div>
      <div className="col-md-6 mb-3"><span className="d-block">Hospital preferido</span><label><input {...f.check("hospital_match")} /> Atende</label></div>
      {area("Rede/hospitais", "network_notes", 3)}
      {area("Hospital de preferência", "preferred_hospital_notes", 2, "Hospitais/rede de preferência do cliente")}
      {area("Pontos positivos", "pros")}
      {area("Pontos negativos", "cons")}
    </>
  );
}

export function QuoteModal({ id, leadId, onClose }: { id?: number; leadId?: number; onClose: () => void }) {
  const lookups = useLookups();
  const current = useFresh<{ quote: any }>(`/quotes/${id}`, !!id);
  if (!lookups.data || (id && !current.data)) {
    return <Modal title="Cotação" onClose={onClose}><div className="modal-body text-off">Carregando…</div></Modal>;
  }
  return <QuoteForm quote={current.data?.quote} leadId={leadId} lookups={lookups.data} onClose={onClose} />;
}

function QuoteForm({ quote, leadId, lookups, onClose }: { quote?: any; leadId?: number; lookups: Lookups; onClose: () => void }) {
  const navigate = useNavigate();
  const f = useFields(
    quote
      ? { lead_id: quote.lead_id, status: quote.status, valid_until: quote.valid_until, notes: quote.notes }
      : { lead_id: leadId ?? "", status: "Rascunho" },
  );
  return (
    <FormModal
      title={quote ? "Editar cotação" : "Nova cotação"}
      onClose={onClose}
      onSubmit={async () => {
        const result = await post("/quotes", { id: quote?.id, ...pick(f.values, ["lead_id", "status", "valid_until", "notes", ...OPTION_FIELDS]) });
        if (!quote) navigate(`/green_crm/quote/${result.id}`);
        return result;
      }}
    >
      <Field label="Lead ID" col={3}><input className="form-control" type="number" required {...f.bind("lead_id")} /></Field>
      <Field label="Status" col={5}>
        <select className="form-select" {...f.bind("status")} disabled={quote?.status === "Aceita"}>
          <Options blank={false} items={STATUS_OPTIONS.filter((o) => (quote?.status === "Aceita" ? o.id === "Aceita" : o.id !== "Aceita"))} />
        </select>
      </Field>
      <Field label="Valida ate" col={4}><input className="form-control" type="date" {...f.bind("valid_until")} /></Field>
      <Field label="Observações"><textarea className="form-control" rows={2} {...f.bind("notes")} /></Field>
      {quote?.status !== "Aceita" && (
        <>
          <h5>Opção inicial da cotação</h5>
          <OptionFields f={f} lookups={lookups} planLabel="Plano texto" />
        </>
      )}
    </FormModal>
  );
}

function OptionModal({ quoteId, option, onClose }: { quoteId: number; option?: any; onClose: () => void }) {
  const lookups = useLookups();
  const f = useFields(
    option
      ? { ...option, monthly_value: moneyInput(option.monthly_value), accommodation: option.accommodation ?? option.plan_accommodation, coparticipation: option.coparticipation ? 1 : 0, hospital_match: option.hospital_match ? 1 : 0 }
      : {},
  );
  if (!lookups.data) return <Modal title="Opção" onClose={onClose}><div className="modal-body text-off">Carregando…</div></Modal>;
  return (
    <FormModal
      title={option ? "Editar opção" : "Adicionar opção"}
      onClose={onClose}
      onSubmit={() => post("/quote-options", { option_id: option?.id, quote_id: quoteId, ...pick(f.values, OPTION_FIELDS) })}
    >
      <OptionFields f={f} lookups={lookups.data} planLabel="Plano livre" />
    </FormModal>
  );
}

const optionName = (o: any) => [o.operator_name, o.plan_registered_name || o.plan_name].filter(Boolean).join(" - ") || "Opção";

/** Aceite explícito: com mais de uma opção, a pessoa diz qual o cliente aceitou. */
function AcceptModal({ id, onClose }: { id: number; onClose: () => void }) {
  const data = useFresh<{ quote: any; options: any[] }>(`/quotes/${id}`);
  if (!data.data?.quote) {
    return (
      <Modal title="Marcar cotação como aceita" size="md" onClose={onClose}>
        <div className="modal-body">{data.error ? <div className="alert alert-danger" role="alert">{(data.error as Error).message}</div> : <span className="text-off">Carregando…</span>}</div>
      </Modal>
    );
  }
  return <AcceptForm quote={data.data.quote} options={data.data.options} onClose={onClose} />;
}

function AcceptForm({ quote, options, onClose }: { quote: any; options: any[]; onClose: () => void }) {
  const [chosen, setChosen] = useState<number>(quote.selected_option_id ?? (options.length === 1 ? options[0].id : 0));
  return (
    <FormModal title="Marcar cotação como aceita" submitLabel="Confirmar aceite" size="md" onClose={onClose} onSubmit={() => post(`/quotes/${quote.id}/accept`, { option_id: chosen || "", version: quote.version })}>
      <fieldset className="col-12">
        <legend className="fs-6">Qual opção o cliente aceitou?</legend>
        {options.map((o) => (
          <label key={o.id} className="green-choice">
            <input type="radio" className="form-check-input" name="option_id" required checked={chosen === o.id} onChange={() => setChosen(o.id)} />
            <span><strong>{optionName(o)}</strong><br />{formatMoney(o.monthly_value)}</span>
          </label>
        ))}
        {!options.length && <p className="text-off">Cadastre uma opção antes de aceitar.</p>}
      </fieldset>
      <div className="col-12"><div className="alert alert-info mb-0">Depois do aceite as condições ficam congeladas.</div></div>
    </FormModal>
  );
}

/** Confere cliente, vidas, valor, responsável e origem antes de criar a venda; se já virou venda, abre essa. */
function ConvertModal({ id, onClose }: { id: number; onClose: () => void }) {
  const { me } = useSession();
  const navigate = useNavigate();
  const data = useFresh<{ quote: any; lead: any; options: any[] }>(`/quotes/${id}`);
  const lookups = useLookups();
  const [grade, setGrade] = useState("");
  if (!data.data?.quote || !lookups.data) {
    return (
      <Modal title="Converter em venda" size="md" onClose={onClose}>
        <div className="modal-body">{data.error ? <div className="alert alert-danger" role="alert">{(data.error as Error).message}</div> : <span className="text-off">Carregando…</span>}</div>
      </Modal>
    );
  }
  const { quote, lead, options } = data.data;
  const option = options.find((o) => o.id === quote.selected_option_id);
  return (
    <FormModal
      title="Converter em venda"
      submitLabel="Confirmar venda"
      size="md"
      readOnly={quote.status !== "Aceita"}
      onClose={onClose}
      onSubmit={async () => {
        try {
          const result = await post(`/quotes/${id}/convert`, { commission_grade_id: grade });
          navigate(`/green_crm/sales/${result.id}`);
          return result;
        } catch (e) {
          if (!(e instanceof ApiError && e.data?.sale_id)) throw e;
          navigate(`/green_crm/sales/${e.data.sale_id}`);
          return { message: e.message };
        }
      }}
    >
      {quote.status !== "Aceita" && <div className="col-12"><div className="alert alert-warning">Aceite a cotação antes de converter em venda.</div></div>}
      <div className="col-12">
        <SaleSummary
          client={quote.client_name}
          lives={option?.lives_qty ?? lead?.lives_qty}
          value={formatMoney(option?.monthly_value)}
          responsible={lead?.owner_name ?? me.user.name}
          origin={[lead?.source_title, quote.quote_code].filter(Boolean).join(" · ")}
        />
      </div>
      {me.abilities.viewCommissions && quote.status === "Aceita" && (
        <Field label="Grade de comissão" hint="Sem grade, a venda entra na fila do financeiro.">
          <select className="form-select" value={grade} onChange={(e) => setGrade(e.target.value)}>
            <Options items={lookups.data.grades} />
          </select>
        </Field>
      )}
    </FormModal>
  );
}

export function QuotesPage() {
  const may = useAbilities();
  const modal = useModal();
  const action = useAction();
  const [status, setStatus] = useState("");
  const panel = usePanel();
  const list = useServerList("/quotes", { status, ...panel.filters }, "cotacoes");

  const columns: Column<any>[] = [
    { title: "Código", field: "code", value: (q) => q.quote_code || `#${q.id}`, sort: (q) => q.id, cell: (q) => <Link to={`/green_crm/quote/${q.id}`}>{q.quote_code || `#${q.id}`}</Link> },
    { title: "Cliente", field: "client_name", className: "green-col-client", value: (q) => q.client_name },
    { title: "Lead", field: "lead_code", value: (q) => q.lead_code || `GREEN-${q.lead_id}`, cell: (q) => <Link to={`/green_crm/lead/${q.lead_id}`}>{q.lead_code || `GREEN-${q.lead_id}`}</Link> },
    { title: "Status", field: "status", value: (q) => q.status, cell: (q) => badge(q.status) },
    { title: "Válida até", field: "valid_until", value: (q) => formatDate(q.valid_until), sort: (q) => q.valid_until ?? "" },
    {
      title: "Ações",
      className: "option",
      cell: (q) => (
        <div className="green-crm-action-group">
          <Link className="btn btn-default btn-sm" title="Abrir comparador" aria-label="Abrir comparador" to={`/green_crm/quote/${q.id}`}><Columns2 size={16} /></Link>
          {may.manageSales && <IconButton title="Editar" onClick={() => modal((close) => <QuoteModal id={q.id} onClose={close} />)}><Pencil size={16} /></IconButton>}
          {may.manageSales && q.status !== "Aceita" && <IconButton title="Marcar como enviada" onClick={() => action(() => post(`/quotes/${q.id}/send`))}><Send size={16} /></IconButton>}
          {may.manageSales && q.status !== "Aceita" && <IconButton title="Aceitar" onClick={() => modal((close) => <AcceptModal id={q.id} onClose={close} />)}><CircleCheck size={16} /></IconButton>}
          {may.manageSales && q.status === "Aceita" && (
            <IconButton title="Converter opção selecionada em venda" onClick={() => modal((close) => <ConvertModal id={q.id} onClose={close} />)}><ShoppingCart size={16} /></IconButton>
          )}
        </div>
      ),
    },
  ];

  return (
    <Page
      title="Cotações"
      subtitle="Comparador comercial de planos e propostas enviadas aos leads."
      actions={may.manageSales && <button type="button" className="btn btn-primary" onClick={() => modal((close) => <QuoteModal onClose={close} />)}><CirclePlus size={16} /> Nova cotação</button>}
    >
      <div className="green-crm-content-panel">
        {panel.banner}
        <DataTable
          columns={columns}
          server={list}
          tableClass="green-table-quotes"
          toolbar={
            <select className="form-select w-auto" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
              <Options blank="Status" items={STATUS_OPTIONS} />
            </select>
          }
        />
      </div>
    </Page>
  );
}

export function QuotePage() {
  const id = Number(useParams().id);
  const data = useApi<{ quote: any; lead: any; options: any[]; revisions: any[] }>(`/quotes/${id}`);
  const [sort, setSort] = useState("price");
  const [shown, setShown] = useState<number | null>(null);
  const may = useAbilities();
  const modal = useModal();
  const action = useAction();

  return (
    <Loading query={data}>
      {({ quote, lead, options, revisions }) => {
        if (!quote) return <div className="alert alert-warning">Cotação não encontrada.</div>;
        const info: [string, React.ReactNode][] = [
          ["Cliente", quote.client_name],
          ["Lead", <Link to={`/green_crm/lead/${quote.lead_id}`}>{quote.lead_code || `GREEN-${quote.lead_id}`}</Link>],
          ["Status", badge(quote.status)],
          ["Válida até", formatDate(quote.valid_until)],
          ["Valor pago atual", formatMoney(quote.current_paid_value)],
          ["Plano atual do cliente", [lead?.operator_name, lead?.current_plan_name].filter(Boolean).join(" - ") || "-"],
          ["Versão", quote.version],
          ["Enviada ao cliente", quote.sent_version ? `Versão ${quote.sent_version}${quote.version > quote.sent_version ? " · alterada depois do envio" : ""}` : "Não marcada"],
          ...(quote.accepted_version ? [["Aceite", `Versão ${quote.accepted_version}`] as [string, React.ReactNode]] : []),
        ];
        const ordered = [...options].sort(OPTION_SORTS.find(([key]) => key === sort)![2]);
        // No celular aparece uma opção por vez: a escolhida para ver, a aceita ou a primeira.
        const current = ordered.find((o) => o.id === shown)?.id ?? ordered.find((o) => o.is_selected)?.id ?? ordered[0]?.id;
        const difference = (value: unknown, suffix = "") => (value === null || value === undefined ? "-" : `${formatNumber(value as string)}${suffix}`);

        return (
          <Page
            title={quote.quote_code || `Cotação #${quote.id}`}
            actions={
              <>
                <Link className="btn btn-default" to="/green_crm/quotes" title="Voltar para cotações"><ArrowLeft size={16} /> Cotações</Link>
                {may.manageSales && quote.status !== "Aceita" && (
                  <>
                    <button type="button" className="btn btn-default" onClick={() => modal((close) => <OptionModal quoteId={id} onClose={close} />)}><CirclePlus size={16} /> Adicionar opção</button>
                    <button type="button" className="btn btn-default" title="Marcar cotação como enviada" onClick={() => action(() => post(`/quotes/${id}/send`))}><Send size={16} /> Marcar enviada</button>
                    <button type="button" className="btn btn-primary" title="Marcar cotação como aceita" onClick={() => modal((close) => <AcceptModal id={id} onClose={close} />)}><CircleCheck size={16} /> Marcar aceita</button>
                  </>
                )}
                {may.manageSales && (
                  <button type="button" className={`btn ${quote.status === "Aceita" ? "btn-primary" : "btn-default"}`} title="Converter opção selecionada em venda" onClick={() => modal((close) => <ConvertModal id={id} onClose={close} />)}>
                    <ShoppingCart size={16} /> Converter opção selecionada em venda
                  </button>
                )}
              </>
            }
          >
            <div className="green-crm-content-panel">
              <div className="green-lead-detail-grid">
                {info.map(([label, value]) => <div key={label} className="green-lead-field"><span>{label}</span><strong>{value}</strong></div>)}
              </div>
              <p className="mt-3"><strong>Observações da cotação</strong><br /><span className="green-pre">{quote.notes || "-"}</span></p>
              {may.manageSales && <p className="text-off small">O sistema não envia a cotação: marque como enviada depois de mandá-la ao cliente.</p>}
              {options.length > 1 && (
                <div className="green-quote-tools">
                  <label className="d-flex align-items-center gap-2">
                    Ordenar por
                    <select className="form-select w-auto" value={sort} onChange={(e) => setSort(e.target.value)}>
                      {OPTION_SORTS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                    </select>
                  </label>
                  <div className="green-option-switch" role="group" aria-label="Opção exibida">
                    {ordered.map((o) => (
                      <button key={o.id} type="button" className={`btn btn-sm ${o.id === current ? "btn-primary" : "btn-default"}`} aria-pressed={o.id === current} onClick={() => setShown(o.id)}>
                        {optionName(o)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="green-quote-option-grid">
                {ordered.map((o) => (
                  <article key={o.id} className={`green-quote-option-card ${o.is_selected ? "is-selected" : ""} ${o.id === current ? "is-current" : ""}`}>
                    <header>
                      <h4>{optionName(o)}</h4>
                      <div>
                        {o.is_selected && <Badge className="bg-success">Selecionada</Badge>}
                        {o.highlight_label && <Badge className="bg-info ms-1">{o.highlight_label}</Badge>}
                      </div>
                    </header>
                    {[
                      ["Valor mensal", formatMoney(o.monthly_value)],
                      ["Vigência do plano", o.plan_valid_until ? `até ${formatDate(o.plan_valid_until)}` : "-"],
                      ["Diferença (R$)", difference(o.economy_amount)],
                      ["Diferença (%)", difference(o.economy_percent, "%")],
                      ["Tipo de produto", o.product_type || "-"],
                      ["Coparticipação", o.coparticipation ? "Sim" : "Não"],
                      ["Acomodação", o.accommodation || o.plan_accommodation || "-"],
                      ["Hospital preferido", o.hospital_match ? "Atende" : "Não informado"],
                    ].map(([label, value]) => <div key={label} className="green-option-row"><span>{label}</span><strong>{value}</strong></div>)}
                    {[["Rede/hospitais", o.network_notes || "-"], ["Hospital de preferência", o.preferred_hospital_notes], ["Pontos positivos", o.pros || "-"], ["Pontos negativos", o.cons || "-"]]
                      .filter(([, value]) => value)
                      .map(([label, value]) => <div key={label} className="mt-2"><strong>{label}</strong><div className="green-pre">{value}</div></div>)}
                    {may.manageSales && quote.status !== "Aceita" && <div className="green-crm-action-group mt-3">
                      <button type="button" className="btn btn-default btn-sm" title="Marcar opção como selecionada" onClick={() => action(() => post(`/quote-options/${o.id}/select`))}><Check size={14} /> Selecionar</button>
                      <button type="button" className="btn btn-default btn-sm" title="Editar opção" onClick={() => modal((close) => <OptionModal quoteId={id} option={o} onClose={close} />)}><Pencil size={14} /> Editar</button>
                      <button type="button" className="btn btn-default btn-sm" title="Excluir opção" onClick={() => action(() => del(`/quote-options/${o.id}`), { title: "Excluir opção?", label: "Excluir" })}><Trash2 size={14} /> Excluir</button>
                    </div>}
                  </article>
                ))}
                {!options.length && <div className="text-off">Nenhuma opção cadastrada para comparar.</div>}
              </div>
              {!!revisions.length && (
                <section className="green-crm-section-panel mt-3" aria-label="Revisões">
                  <h4>Revisões</h4>
                  <ul className="list-unstyled mb-0">
                    {revisions.map((r) => (
                      <li key={r.id} className="green-option-row green-revision-row">
                        <span>Versão {r.version} · {r.change}</span>
                        <span>{[r.detail, formatDate(r.created_at, true), r.user_name].filter(Boolean).join(" · ")}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          </Page>
        );
      }}
    </Loading>
  );
}
