/** importar_modal, importar_preview e importar_relatorio: nada é gravado antes da confirmação. */
import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { CircleCheck, Search } from "lucide-react";
import { formatDate, formatNumber, type PreviewRow } from "@green/domain";
import { api, post } from "../api";
import { Loading, Modal, Page, useApi, useToast } from "../ui";

const money = (v: string | null) => (v === null ? "-" : formatNumber(v));
const rate = (v: string | null) => (v === null ? "-" : new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 }).format(Number(v)));
const HEADERS = [
  "Linha", "Cliente", "Documento", "Operadora original", "Operadora normalizada", "Plano original", "Plano normalizado", "Valor venda", "Data venda",
  "Implantacao", "Fidelidade", "Comissao total", "Bonus", "Total legado", "Parcelas detectadas", "Total esperado calculado", "Total legado informado",
  "Diferenca", "Acao prevista", "Erros", "Avisos",
];

type Step =
  | { name: "file" }
  | { name: "preview"; id: string; rows: PreviewRow[]; hasErrors: boolean }
  | { name: "report"; batch: any; rows: any[] };

function ImportReport({ batch, rows }: { batch: any; rows: any[] }) {
  return (
    <>
      <h5>Relatorio de importacao</h5>
      <p><strong>Batch:</strong> {batch.id}</p>
      <p><strong>Sucessos:</strong> {batch.success_rows}</p>
      <p><strong>Erros:</strong> {batch.error_rows}</p>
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

export function ImportModal({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState<Step>({ name: "file" });
  const [file, setFile] = useState<File | null>(null);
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
      setStep({ name: "preview", id: result.preview_id, rows: result.rows, hasErrors: result.has_errors });
    });
  };

  const confirm = (id: string) =>
    run(async () => {
      const result = await post(`/imports/preview/${id}/confirm`);
      toast(result.message, result.batch.error_rows ? "danger" : "success");
      setStep({ name: "report", batch: result.batch, rows: result.rows });
      await queryClient.invalidateQueries();
    });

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
            <small className="text-off">Gera preview antes de gravar. O Excel CRM Vendidos e lido por posicao de coluna, incluindo Comissao % repetida.</small>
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
            <div className="table-responsive">
              <table className="table table-bordered green-crm-table green-table-import">
                <thead><tr>{HEADERS.map((h) => <th key={h}>{h}</th>)}</tr></thead>
                <tbody>
                  {step.rows.map((row) => (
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
          </div>
          <div className="modal-footer">
            <button type="button" className="btn btn-default" onClick={onClose}>Cancelar</button>
            <button type="button" className="btn btn-primary" disabled={busy || step.hasErrors} onClick={() => confirm(step.id)}><CircleCheck size={16} /> Confirmar importacao</button>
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
