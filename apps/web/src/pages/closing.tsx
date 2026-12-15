/** G38 · fechamento mensal: só leitura. Explica onde previsto e recebido não fecham, sem corrigir nada. */
import { Link, useSearchParams } from "react-router";
import { Activity, CircleCheck, CircleX, Clock, DollarSign, Eye, SquareCheck, TriangleAlert } from "lucide-react";
import { formatDate, formatMoney, formatNumber, MONTH_NAMES } from "@green/domain";
import { qs } from "../api";
import { DataTable, useServerList, type Column } from "../table";
import { Badge, Field, Options, Page, SimpleTable, useApi, useLookups } from "../ui";

const KINDS: Record<string, { badge: string; todo: string }> = {
  duplicada: { badge: "bg-danger", todo: "A mesma parcela foi lançada mais de uma vez; a mantida é a que já tem baixa (ou a mais antiga). Se for cópia, cancele-a em Comissões; se alguém deu baixa na cópia, estorne com justificativa." },
  cancelamento_pendente: { badge: "bg-danger", todo: "A venda foi cancelada e a parcela ainda espera pagamento. Cancele a parcela em Comissões: o que já entrou não muda." },
  recebido_em_cancelada: { badge: "bg-warning", todo: "Há valor recebido de uma venda cancelada. Nenhum estorno é feito sozinho: decida e registre o estorno ou um ajuste." },
  recebido_a_mais: { badge: "bg-info", todo: "Recebido acima do previsto. O excedente fica separado do saldo até ser explicado por um ajuste ou uma devolução." },
  recebido_a_menos: { badge: "bg-danger", todo: "Parcela encerrada com menos que o previsto. Confira com a operadora e registre o ajuste, se for devido." },
  parcial: { badge: "bg-warning", todo: "Baixa parcial: falta receber o saldo." },
  vencida: { badge: "bg-secondary", todo: "Passou do vencimento e não tem baixa." },
};

const percent = (rate: string | null) => (rate === null ? "indisponível" : `${rate.replace(".", ",")}%`);
const money = (value: string | number | null | undefined) => formatMoney(value);

interface Group { name?: string; expected: string; applied: string; surplus: string; balance: string; shortfall: string; occurrences: number; applied_rate: string | null }

function Groups({ title, head, rows, empty }: { title: string; head: string; rows: (Group & Record<string, any>)[]; empty: string }) {
  return (
    <section className="mb-4">
      <h2 className="h5">{title}</h2>
      <SimpleTable
        head={[head, "Previsto vigente", "Recebido aplicado", "Excedente", "Saldo", "Encerrada a menos", "Ocorrências", "Aplicado do previsto"]}
        rows={rows.map((r, i) => ({
          key: i,
          cells: [r.name, money(r.expected), money(r.applied), money(r.surplus), money(r.balance), money(r.shortfall), r.occurrences, percent(r.applied_rate)],
        }))}
        empty={empty}
      />
    </section>
  );
}

export function ClosingPage() {
  const [params, setParams] = useSearchParams();
  const lookups = useLookups();
  const now = new Date();
  const before = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const month = Number(params.get("mes")) || before.getMonth() + 1;
  const year = Number(params.get("ano")) || before.getFullYear();
  const operator = params.get("operadora") ?? "";
  const consultant = params.get("consultor") ?? "";
  const tab = (["resumo", "vendas", "ocorrencias"] as const).find((t) => t === params.get("aba")) ?? "resumo";
  const kind = params.get("tipo") ?? "";
  const migrated = params.get("origem") === "migrada";

  const set = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
  };
  const base = { due_month: month, due_year: year, operator_id: operator, consultant_id: consultant };
  const report = useApi<{ data: any }>(`/closing${qs(base)}`);
  const sales = useServerList("/closing/sales", { ...base, kind }, "fechamento-vendas");
  const occurrences = useServerList("/closing/occurrences", { ...base, kind, origin: migrated ? "migrada" : "" }, "fechamento-ocorrencias");
  const data = report.data?.data;
  const competence = `${MONTH_NAMES[month]}/${year}`;
  const kindCount = (key: string) => data?.occurrences.find((o: any) => o.kind === key);

  const years = Array.from({ length: 6 }, (_, i) => now.getFullYear() - 4 + i);
  const columnsOfSale: Column<any>[] = [
    { title: "Venda", field: "sale_code", value: (r) => r.sale_code, cell: (r) => <Link to={`/green_crm/sales/${r.sale_id}`}>{r.sale_code}</Link> },
    { title: "Cliente", field: "client_name", className: "green-col-client", value: (r) => r.client_name },
    { title: "Previsto vigente", field: "expected", value: (r) => formatNumber(r.expected), sort: (r) => Number(r.expected), className: "text-end" },
    { title: "Recebido aplicado", field: "applied", value: (r) => formatNumber(r.applied), sort: (r) => Number(r.applied), className: "text-end" },
    { title: "Excedente", field: "surplus", value: (r) => formatNumber(r.surplus), sort: (r) => Number(r.surplus), className: "text-end" },
    { title: "Saldo", field: "balance", value: (r) => formatNumber(r.balance), sort: (r) => Number(r.balance), className: "text-end" },
    { title: "Encerrada a menos", field: "shortfall", value: (r) => formatNumber(r.shortfall), sort: (r) => Number(r.shortfall), className: "text-end" },
    {
      title: "Ocorrências", field: "occurrences", value: (r) => (r.kinds ?? "").split(",").filter(Boolean).map((k: string) => data?.occurrences.find((o: any) => o.kind === k)?.label ?? k).join("; "),
      cell: (r) => (r.kinds ? r.kinds.split(",").map((k: string) => <Badge key={k} className={KINDS[k]?.badge ?? "bg-secondary"}>{data?.occurrences.find((o: any) => o.kind === k)?.label ?? k}</Badge>) : <span className="text-off">-</span>),
    },
    { title: "Operadora", field: "operator_name", value: (r) => r.operator_name },
    { title: "Consultor", field: "consultant_name", value: (r) => r.consultant_name },
    { title: "Situação da venda", value: (r) => r.sale_status, cell: (r) => (["Cancelada", "Estornada"].includes(r.sale_status) ? <Badge className="bg-danger">{r.sale_status}</Badge> : <span className="text-off">{r.sale_status}</span>) },
    { title: "Ações", className: "option", cell: (r) => <Link className="btn btn-sm btn-default" to={`/green_crm/commissions?sale_id=${r.sale_id}`} title="Ver as parcelas da venda" aria-label="Ver as parcelas da venda"><Eye size={16} /></Link> },
  ];
  const note = (r: any) => (r.kind === "duplicada" ? `Mantida: parcela #${r.kept_id}` : r.kind === "cancelamento_pendente" ? (r.overdue ? "Já venceu" : "Ainda vai vencer") : "");
  const columnsOfOccurrence: Column<any>[] = [
    { title: "Tipo", field: "kind", value: (r) => data?.occurrences.find((o: any) => o.kind === r.kind)?.label ?? r.kind, cell: (r) => <Badge className={KINDS[r.kind]?.badge ?? "bg-secondary"}>{data?.occurrences.find((o: any) => o.kind === r.kind)?.label ?? r.kind}</Badge> },
    { title: "Venda", field: "sale_code", value: (r) => r.sale_code, cell: (r) => <Link to={`/green_crm/sales/${r.sale_id}`}>{r.sale_code}</Link> },
    { title: "Cliente", field: "client_name", className: "green-col-client", value: (r) => r.client_name },
    { title: "Parcela", value: (r) => `${r.commission_type} ${r.installment_no} (#${r.id})` },
    { title: "Vencimento", value: (r) => formatDate(r.due_date), sort: (r) => r.due_date },
    { title: "Situação", field: "status", value: (r) => `${r.status}${note(r) ? ` (${note(r)})` : ""}`, cell: (r) => <>{r.status}{note(r) && <small className="d-block text-off">{note(r)}</small>}</> },
    { title: "Previsto", field: "expected_amount", value: (r) => formatNumber(r.expected_amount), sort: (r) => Number(r.expected_amount), className: "text-end" },
    { title: "Recebido", field: "received_amount", value: (r) => formatNumber(r.received_amount), sort: (r) => Number(r.received_amount), className: "text-end" },
    { title: "Em questão", field: "at_stake", value: (r) => formatNumber(r.at_stake), sort: (r) => Number(r.at_stake), className: "text-end" },
    { title: "Origem", field: "origin", value: (r) => (r.origin === "migrada" ? "Migrada do legado" : "Criada no Green"), cell: (r) => (r.origin === "migrada" ? <Badge className="bg-warning">Migrada</Badge> : <span className="text-off">Green</span>) },
    { title: "Operadora", field: "operator_name", value: (r) => r.operator_name },
    { title: "Consultor", field: "consultant_name", value: (r) => r.consultant_name },
    { title: "Ações", className: "option", cell: (r) => <Link className="btn btn-sm btn-default" to={`/green_crm/commissions?sale_id=${r.sale_id}`} title="Ver as parcelas da venda" aria-label="Ver as parcelas da venda"><Eye size={16} /></Link> },
  ];

  const cards: [string, string, string, string, any, string][] = data && !data.empty ? [
    ["expected", "Previsto vigente", `${data.totals.installments} parcela(s) com vencimento em ${competence}`, "bg-primary", DollarSign, money(data.totals.expected)],
    ["applied", "Recebido aplicado", `${percent(data.totals.applied_rate)} do previsto`, "bg-success", SquareCheck, money(data.totals.applied)],
    ["balance", "Saldo", "previsto menos recebido aplicado", "bg-warning", Clock, money(data.totals.balance)],
    ["surplus", "Excedente", "recebido além do previsto, à parte do saldo", "bg-info", Activity, money(data.totals.surplus)],
    ["shortfall", "Encerrada a menos", "parcelas encerradas abaixo do previsto", "bg-danger", TriangleAlert, money(data.totals.shortfall)],
  ] : [];

  return (
    <Page title="Fechamento mensal" subtitle="Diferenças por competência, venda, operadora e consultor. Só leitura: nada é corrigido aqui, nem nos registros migrados.">
      <div className="green-crm-content-panel">
        <div className="row">
          <Field label="Competência (mês)" col={2}>
            <select className="form-select" value={month} onChange={(e) => set({ mes: e.target.value })}>
              <Options blank={false} items={MONTH_NAMES.slice(1).map((label, i) => ({ id: i + 1, label }))} />
            </select>
          </Field>
          <Field label="Ano" col={2}>
            <select className="form-select" value={year} onChange={(e) => set({ ano: e.target.value })}>
              <Options blank={false} items={years.map((y) => ({ id: y, label: String(y) }))} />
            </select>
          </Field>
          <Field label="Operadora" col={4}>
            <select className="form-select" value={operator} onChange={(e) => set({ operadora: e.target.value })}>
              <Options blank="Todas" items={(lookups.data?.operators ?? []).map((o) => ({ id: o.id, label: o.name }))} />
            </select>
          </Field>
          <Field label="Consultor" col={4}>
            <select className="form-select" value={consultant} onChange={(e) => set({ consultor: e.target.value })}>
              <Options blank="Todos" items={(lookups.data?.members ?? []).map((m) => ({ id: m.id, label: m.name }))} />
            </select>
          </Field>
        </div>

        {report.error && <div className="alert alert-danger" role="alert">{report.error.message}</div>}
        {!data && !report.error && <p className="text-off">Carregando…</p>}

        {data?.empty && (
          <div className="alert alert-info" role="status" data-testid="closing-empty">
            Não há parcelas com vencimento em {competence} no seu alcance. Isso não é um fechamento em zero: não há valores para comparar.
          </div>
        )}

        {data && !data.empty && (
          <>
            <div className="row green-commission-summary">
              {cards.map(([key, label, detail, color, Icon, value]) => (
                <div key={key} className="col-xl col-md-4 col-sm-6">
                  <div className="card green-crm-kpi-widget" data-testid={`closing-${key}`}>
                    <div className="green-crm-kpi-content">
                      <div className={`widget-icon ${color}`}><Icon size={22} aria-hidden /></div>
                      <div className="widget-details"><h1>{value}</h1><span>{label}</span><small className="d-block text-off">{detail}</small></div>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {(["duplicada", "cancelamento_pendente"] as const).map((key) => {
              const found = kindCount(key);
              if (!found) return null;
              const text = key === "duplicada"
                ? `${found.count} parcela(s) repetida(s)${found.migrated ? `, ${found.migrated} delas migrada(s) do legado,` : ""} somando ${money(found.amount)} a mais no previsto.`
                : `${found.count} parcela(s) de vendas canceladas ainda esperam pagamento, ${money(found.amount)} em aberto.`;
              return (
                <div key={key} className="alert alert-warning d-flex justify-content-between align-items-center gap-2 flex-wrap" role="status" data-testid={`closing-alert-${key}`}>
                  <span><strong>{found.label}.</strong> {text} Nada foi alterado.</span>
                  <button type="button" className="btn btn-default btn-sm" onClick={() => set({ aba: "ocorrencias", tipo: key })}>Ver as parcelas</button>
                </div>
              );
            })}

            <section className="mb-3" aria-label="Caixa do mês">
              <h2 className="h5">Caixa de {competence}, pela data da baixa</h2>
              <p className="mb-1" data-testid="closing-cash">
                <strong>{money(data.cash.total)}</strong> baixados no mês em {data.cash.installments} parcela(s): {money(data.cash.this_competence)} desta competência,
                {" "}{money(data.cash.earlier_competences)} de competências anteriores e {money(data.cash.later_competences)} de seguintes.
              </p>
              <small className="text-off">Soma à parte: o caixa não entra no previsto nem no recebido da competência. A parcela com mais de uma baixa conta inteira no mês da última.</small>
            </section>

            <section className="mb-3" aria-label="Conferência">
              <h2 className="h5">
                Conferência{" "}
                <Badge className={data.reconciliation.matches ? "bg-success" : "bg-danger"}>{data.reconciliation.matches ? "Fecha com a tela de Comissões" : "Não fecha"}</Badge>
              </h2>
              <ul className="list-unstyled mb-0">
                {data.reconciliation.checks.map((c: any) => (
                  <li key={c.label} className="d-flex align-items-center gap-2">
                    {c.ok ? <CircleCheck size={16} aria-label="confere" /> : <CircleX size={16} aria-label="não confere" />}
                    <span>{c.label}: {money(c.report)} {c.ok ? "=" : "≠"} {money(c.reference)}</span>
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}

        <ul className="nav nav-tabs green-lead-tabs" role="tablist">
          {([["resumo", "Resumo"], ["vendas", `Por venda (${sales.query.data?.total ?? "…"})`], ["ocorrencias", `Ocorrências (${occurrences.query.data?.total ?? "…"})`]] as const).map(([key, label]) => (
            <li key={key} className="nav-item">
              <button type="button" role="tab" aria-selected={tab === key} className={`nav-link ${tab === key ? "active" : ""}`} onClick={() => set({ aba: key === "resumo" ? null : key })}>{label}</button>
            </li>
          ))}
        </ul>

        {tab !== "resumo" && data && (
          <div className="green-chip-row mt-3" role="group" aria-label="Tipo de ocorrência">
            <button type="button" className="green-chip" aria-pressed={!kind} onClick={() => set({ tipo: null })}>Todos</button>
            {data.occurrences.map((o: any) => (
              <button key={o.kind} type="button" className="green-chip" aria-pressed={kind === o.kind} onClick={() => set({ tipo: kind === o.kind ? null : o.kind })}>
                {o.label} <strong>{o.count}</strong>
              </button>
            ))}
            {tab === "ocorrencias" && (
              <button type="button" className="green-chip" aria-pressed={migrated} onClick={() => set({ origem: migrated ? null : "migrada" })}>Só migradas do legado</button>
            )}
          </div>
        )}

        {tab === "resumo" && data && (
          data.empty ? <p className="text-off mt-3">Sem parcelas nesta competência.</p> : (
            <div className="mt-3">
              <Groups title="Por tipo de lançamento" head="Tipo" empty="Sem lançamentos." rows={data.by_type.map((r: any) => ({ ...r, name: ({ comissao: "Comissão", bonus: "Bônus", ajuste: "Ajuste", estorno: "Estorno" } as Record<string, string>)[r.commission_type] ?? r.commission_type }))} />
              <Groups title="Por operadora" head="Operadora" empty="Sem operadoras." rows={data.by_operator} />
              <Groups title="Por consultor" head="Consultor" empty="Sem consultores." rows={data.by_consultant} />
              <Groups title="Esta competência e as cinco anteriores" head="Competência" empty="Sem competências." rows={data.by_competence.map((r: any) => ({ ...r, name: `${String(r.due_month).padStart(2, "0")}/${r.due_year}${r.current ? " (esta)" : ""}` }))} />
              <details>
                <summary>Como ler cada tipo de ocorrência</summary>
                <ul className="mt-2">
                  {data.occurrences.map((o: any) => <li key={o.kind}><strong>{o.label}.</strong> {KINDS[o.kind]?.todo}</li>)}
                </ul>
              </details>
            </div>
          )
        )}
        {tab === "vendas" && <div className="mt-2"><DataTable columns={columnsOfSale} server={sales} exportName={`fechamento-vendas-${year}-${String(month).padStart(2, "0")}`} tableClass="green-table-closing" emptyText="Nenhuma venda com parcelas nesta competência." /></div>}
        {tab === "ocorrencias" && <div className="mt-2"><DataTable columns={columnsOfOccurrence} server={occurrences} exportName={`fechamento-ocorrencias-${year}-${String(month).padStart(2, "0")}`} tableClass="green-table-closing" emptyText="Nenhuma ocorrência nesta competência." /></div>}
      </div>
    </Page>
  );
}

