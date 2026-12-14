/** importar_modal, importar_preview e importar_relatorio: nada é gravado antes da confirmação. */
import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { CircleCheck, Search } from "lucide-react";
import { formatDate, formatMoney, formatNumber, type ImportTotals, type PreviewRow } from "@green/domain";
import { api, post } from "../api";
import { Grid, Loading, Modal, Page, SimpleTable, useApi, useToast } from "../ui";

const money = (v: string | null) => (v === null ? "-" : formatNumber(v));
const rate = (v: string | null) => (v === null ? "-" : new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 }).format(Number(v)));
const monthName = (m: { year: number; month: number }) => `${String(m.month).padStart(2, "0")}/${m.year}`;
const HEADERS = [
  "Linha", "Cliente", "Documento", "Operadora original", "Operadora normalizada", "Plano original", "Plano normalizado", "Valor venda", "Data venda",
  "Implantacao", "Fidelidade", "Comissao total", "Bonus", "Total legado", "Parcelas detectadas", "Total esperado calculado", "Total legado informado",
  "Diferenca", "Acao prevista", "Erros", "Avisos",
];
const PAGE_SIZE = 50;

interface Repeated {
  lines: number[];
  file: { batch_id: number; imported_at: string; imported_by: string | null } | null;
}
type Decision = "" | "skip" | "import";
interface Preview {
  name: "preview";
  id: string;
  rows: PreviewRow[];
  hasErrors: boolean;
  repeated: Repeated;
  totals: ImportTotals;
}
type Step = { name: "file" } | Preview | { name: "report"; batch: any; rows: any[] };

const DECIDED: Record<string, string> = { skip: "Linhas repetidas ignoradas", import: "Importado mesmo repetindo o que já estava gravado" };

/** Prévia e gravado lado a lado: a diferença vem das linhas ignoradas ou que falharam. */
function Reconciliation({ planned, recorded }: { planned: ImportTotals; recorded: ImportTotals }) {
  const written = new Map(recorded.months.map((m) => [monthName(m), m]));
  const total = (m?: { commission: string; bonus: string }) => (m ? formatMoney(Number(m.commission) + Number(m.bonus)) : formatMoney(0));
  return (
    <>
      <h6 className="mt-3">Conciliação por mês</h6>
      <SimpleTable
        head={["Mês", "Parcelas na prévia", "Previsto na prévia", "Parcelas gravadas", "Previsto gravado"]}
        empty="Nenhuma parcela neste lote."
        rows={planned.months.map((m, i) => ({
          key: i,
          cells: [monthName(m), m.installments, total(m), written.get(monthName(m))?.installments ?? 0, total(written.get(monthName(m)))],
        }))}
      />
    </>
  );
}

function ImportReport({ batch, rows }: { batch: any; rows: any[] }) {
  return (
    <>
      <h5>Relatorio de importacao</h5>
      <p><strong>Batch:</strong> {batch.id}</p>
      <p><strong>Arquivo:</strong> {batch.file_name} · {formatDate(batch.created_at, true)}{batch.imported_by_name ? ` · ${batch.imported_by_name}` : ""}</p>
      <p><strong>Sucessos:</strong> {batch.success_rows}</p>
      <p><strong>Erros:</strong> {batch.error_rows}</p>
      <p><strong>Ignoradas:</strong> {batch.skipped_rows}</p>
      {batch.repeated_decision && (
        <div className="alert alert-warning" data-testid="import-decision">
          {DECIDED[batch.repeated_decision]}.{batch.decision_reason ? ` Motivo: ${batch.decision_reason}` : ""}
        </div>
      )}
      <div className="table-responsive">
        <table className="table table-bordered">
          <thead><tr><th>Linha</th><th>Acao</th><th>Entidade</th><th>ID</th><th>Erro</th><th>Aviso</th></tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}><td>{row.row_number}</td><td>{row.action}</td><td>{row.entity_type}</td><td>{row.target_id}</td><td>{row.error_message}</td><td>{row.warning_message}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      {batch.totals && <Reconciliation {...batch.totals} />}
    </>
  );
}

/** R033 · relatório de um lote já confirmado. */
export function ImportReportPage() {
  const report = useApi<{ batch: any; rows: any[] }>(`/imports/${useParams().id}`);
  return (
    <Page title="Relatorio de importacao">
      <div className="green-crm-content-panel"><Loading query={report}>{(data) => <ImportReport {...data} />}</Loading></div>
    </Page>
  );
}

function PreviewBody({ step, decision, setDecision, reason, setReason }: {
  step: Preview;
  decision: Decision;
  setDecision: (value: Decision) => void;
  reason: string;
  setReason: (value: string) => void;
}) {
  const [show, setShow] = useState("todas");
  const [page, setPage] = useState(1);
  const { rows, repeated, totals } = step;
  const repeatedLines = new Set(repeated.lines);
  const shown = rows.filter((row) =>
    show === "erros" ? row.errors.length > 0 : show === "avisos" ? row.warnings.length > 0 : show === "repetidas" ? repeatedLines.has(row.line) : true,
  );
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const count = repeated.lines.length;

  return (
    <>
      <Grid items={[
        ["Linhas lidas", rows.length],
        ["Com erro", rows.filter((r) => r.errors.length).length],
        ["Com aviso", rows.filter((r) => r.warnings.length).length],
        ["Repetidas", count],
        ["Valor das vendas", formatMoney(totals.sale_value)],
        ["Comissão e bônus previstos", formatMoney(totals.expected)],
        ["Total informado na planilha", rows.some((r) => r.legacy_total !== null) ? formatMoney(totals.legacy_total) : "Não informado"],
      ]} />

      {(count > 0 || repeated.file) && (
        <fieldset className="alert alert-warning mt-3" data-testid="import-repeated">
          <legend className="fs-6 fw-bold">Há dados repetidos</legend>
          {repeated.file && (
            <p>
              Este arquivo já foi importado em {formatDate(repeated.file.imported_at, true)}
              {repeated.file.imported_by ? ` por ${repeated.file.imported_by}` : ""} (lote {repeated.file.batch_id}).
            </p>
          )}
          {count > 0 && (
            <p>
              {count === 1 ? "1 linha repete" : `${count} linhas repetem`} uma venda já gravada ou outra linha deste arquivo
              (linha{count === 1 ? "" : "s"} {repeated.lines.slice(0, 20).join(", ")}{count > 20 ? "…" : ""}).
            </p>
          )}
          {count > 0 && (
            <label className="d-block">
              <input type="radio" name="repeated" className="me-2" checked={decision === "skip"} onChange={() => setDecision("skip")} />
              Ignorar as repetidas e importar as demais
            </label>
          )}
          <label className="d-block">
            <input type="radio" name="repeated" className="me-2" checked={decision === "import"} onChange={() => setDecision("import")} />
            Importar tudo mesmo assim (cria vendas em dobro)
          </label>
          {decision === "import" && (
            <label className="d-block mt-2">
              <span className="d-block mb-1">Motivo</span>
              <textarea className="form-control" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
          )}
          <small className="d-block mt-2">A escolha fica registrada no lote.</small>
        </fieldset>
      )}

      <h6 className="mt-3">Totais por mês</h6>
      <SimpleTable
        head={["Mês", "Parcelas", "Comissão calculada", "Valor na planilha", "Diferença", "Bônus"]}
        empty="Nenhuma parcela detectada."
        rows={totals.months.map((m, i) => ({
          key: i,
          cells: [monthName(m), m.installments, formatMoney(m.commission), formatMoney(m.sheet), formatMoney(m.difference), formatMoney(m.bonus)],
        }))}
      />

      <div className="d-flex flex-wrap gap-2 align-items-center my-2">
        <label className="d-flex gap-2 align-items-center">
          <span>Mostrar</span>
          <select className="form-select w-auto" value={show} onChange={(e) => { setShow(e.target.value); setPage(1); }}>
            <option value="todas">Todas as linhas</option>
            <option value="erros">Com erro</option>
            <option value="avisos">Com aviso</option>
            <option value="repetidas">Repetidas</option>
          </select>
        </label>
        <span className="text-off">{shown.length} de {rows.length} linhas</span>
        {pages > 1 && (
          <span className="d-flex gap-2 align-items-center ms-auto">
            <button type="button" className="btn btn-default btn-sm" disabled={page === 1} onClick={() => setPage(page - 1)}>Anterior</button>
            Página {page} de {pages}
            <button type="button" className="btn btn-default btn-sm" disabled={page === pages} onClick={() => setPage(page + 1)}>Próxima</button>
          </span>
        )}
      </div>

      <div className="table-responsive">
        <table className="table table-bordered green-crm-table green-table-import">
          <thead><tr>{HEADERS.map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>
            {shown.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((row) => (
              <tr key={row.line} className={row.errors.length ? "green-row-danger" : row.warnings.length ? "green-row-warning" : ""}>
                <td>{row.line}</td>
                <td>{row.client}</td>
                <td>{row.document.documentNumber || "-"}</td>
                <td>{row.operator_original || "-"}</td>
                <td>{row.operator_normalized || "-"}</td>
                <td>{row.plan_original || "-"}</td>
                <td>{row.plan_normalized || "-"}</td>
                <td className="text-end">{money(row.sale_value)}</td>
                <td>{formatDate(row.sale_date)}</td>
                <td>{formatDate(row.implantation_date)}</td>
                <td>{formatDate(row.fidelity_until)}</td>
                <td className="text-end">{rate(row.commission_total)}</td>
                <td className="text-end">{money(row.bonus_amount)}</td>
                <td className="text-end">{money(row.legacy_total)}</td>
                <td>
                  <strong>{row.schedule.length}</strong>
                  <div className="small text-off">
                    {row.schedule.map((item) => (
                      <div key={item.installment_no}>
                        {item.legacy_month_name || item.commission_type}: {item.commission_type}, perc. {rate(item.commission_rate)}, esperado {money(item.expected_amount)}, legado {money(item.legacy_amount ?? null)}
                      </div>
                    ))}
                  </div>
                </td>
                <td className="text-end">{money(row.total_expected_calculated)}</td>
                <td className="text-end">{money(row.legacy_total)}</td>
                <td className="text-end">{money(row.difference)}</td>
                <td>{row.action}</td>
                <td>{row.errors.join("; ")}</td>
                <td>{row.warnings.join("; ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function ImportModal({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState<Step>({ name: "file" });
  const [file, setFile] = useState<File | null>(null);
  const [decision, setDecision] = useState<Decision>("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const queryClient = useQueryClient();

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const preview = (event: FormEvent) => {
    event.preventDefault();
    if (!file) return;
    void run(async () => {
      const form = new FormData();
      form.append("file", file);
      const result = await api("/imports/preview", { form });
      setDecision("");
      setReason("");
      setStep({ name: "preview", id: result.preview_id, rows: result.rows, hasErrors: result.has_errors, repeated: result.repeated, totals: result.totals });
    });
  };

  const confirm = (id: string) =>
    run(async () => {
      const result = await post(`/imports/preview/${id}/confirm`, decision ? { repeated: decision, reason } : {});
      toast(result.message, result.batch.error_rows ? "danger" : "success");
      setStep({ name: "report", batch: result.batch, rows: result.rows });
      await queryClient.invalidateQueries();
    });

  const undecided =
    step.name === "preview" && (step.repeated.lines.length > 0 || !!step.repeated.file) && (!decision || (decision === "import" && reason.trim().length < 10));

  return (
    <Modal title="Importar Excel CRM Vendidos" onClose={onClose} size="xl">
      {step.name === "file" && (
        <form onSubmit={preview}>
          <div className="modal-body">
            {error && <div className="alert alert-danger" role="alert">{error}</div>}
            <label className="d-block">
              <span className="d-block mb-1">Arquivo</span>
              <input className="form-control" type="file" accept=".xlsx,.xls,.csv" required onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </label>
            <small className="text-off">Gera preview antes de gravar. O Excel CRM Vendidos e lido por posicao de coluna, incluindo Comissao % repetida. Até 10 MB e 5.000 linhas.</small>
          </div>
          <div className="modal-footer">
            <button type="button" className="btn btn-default" onClick={onClose}>Fechar</button>
            <button type="submit" className="btn btn-primary" disabled={busy}><Search size={16} /> Gerar preview</button>
          </div>
        </form>
      )}

      {step.name === "preview" && (
        <>
          <div className="modal-body">
            {error && <div className="alert alert-danger" role="alert">{error}</div>}
            {step.hasErrors
              ? <div className="alert alert-danger">Existem erros bloqueantes. Corrija a planilha e gere um novo preview antes de confirmar.</div>
              : <div className="alert alert-info">Nenhum dado foi gravado ainda. A importacao so cria registros apos a confirmacao.</div>}
            <PreviewBody key={step.id} step={step} decision={decision} setDecision={setDecision} reason={reason} setReason={setReason} />
          </div>
          <div className="modal-footer">
            <button type="button" className="btn btn-default" onClick={onClose}>Cancelar</button>
            <button type="button" className="btn btn-primary" disabled={busy || step.hasErrors || undecided} onClick={() => confirm(step.id)}><CircleCheck size={16} /> Confirmar importacao</button>
          </div>
        </>
      )}

      {step.name === "report" && (
        <>
          <div className="modal-body">
            <ImportReport batch={step.batch} rows={step.rows} />
            <Link to={`/green_crm/import_report/${step.batch.id}`} onClick={onClose}>Abrir relatório em página</Link>
          </div>
          <div className="modal-footer">
            <button type="button" className="btn btn-default" onClick={onClose}>Fechar</button>
          </div>
        </>
      )}
    </Modal>
  );
}
