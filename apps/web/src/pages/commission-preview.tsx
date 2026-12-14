/** G32: previsão explicada (versão, vigência e regra), usada na venda, na simulação e na ficha do contrato. */
import { useState, type FormEvent } from "react";
import { formatDate, formatNumber, multiplierPercent } from "@green/domain";
import { post } from "../api";
import { Field, Modal, offered, Options, useFields, useLookups } from "../ui";

const validity = (from?: string | null, until?: string | null) =>
  from || until ? `vigência ${from ? `de ${formatDate(from)}` : "sem início"} ${until ? `até ${formatDate(until)}` : "em aberto"}` : "sem vigência definida";

export function CommissionPreview({ preview }: { preview: any }) {
  return (
    <div className={`alert ${preview.status === "ok" ? "alert-success" : "alert-warning"}`} data-testid="commission-preview">
      {preview.status !== "ok" ? (preview.message || "Sem previsão.") : (
        <>
          <strong>Versão:</strong> {preview.version_name} ({validity(preview.valid_from, preview.valid_until)}) · <strong>Total:</strong> {multiplierPercent(preview.multiplier)}
          <div><strong>Regra:</strong> {[preview.rule.operator, preview.rule.product].filter(Boolean).join(" · ") || "-"} (escolhida por {preview.rule.criterion})</div>
          <ul className="mb-1 mt-1">
            {preview.rows.map((row: any) => <li key={row.installment_no}>{row.label} ({row.competence}): {multiplierPercent(row.rate)} → R$ {formatNumber(row.expected)}</li>)}
          </ul>
          <div><strong>Soma prevista:</strong> R$ {formatNumber(preview.total)}</div>
          {preview.notes.length > 0 && <ul className="mb-0 mt-2 small">{preview.notes.map((note: string) => <li key={note}>{note}</li>)}</ul>}
        </>
      )}
    </div>
  );
}

/** A regra que gerou as parcelas, para a ficha da venda. */
export function AppliedRule({ rule, multiplier }: { rule: any; multiplier?: string | null }) {
  return (
    <p className="mb-2">
      <strong>Regra aplicada:</strong> {rule.grade_name} · versão {rule.version_name} ({validity(rule.valid_from, rule.valid_until)}) ·{" "}
      {[rule.operator_name, rule.product_name].filter(Boolean).join(" · ") || "-"}{multiplier ? ` · total ${multiplierPercent(multiplier)}` : ""}.{" "}
      <span className="text-off">As parcelas guardam os valores da geração: editar a grade não muda esta venda.{rule.removed ? " A regra foi excluída depois." : ""}</span>
    </p>
  );
}

/** Venda hipotética: consulta a mesma resolução da venda e não grava nada. */
export function SimulateModal({ gradeId, onClose }: { gradeId: number; onClose: () => void }) {
  const lookups = useLookups();
  const f = useFields({ sale_value: "", sale_date: new Date().toLocaleDateString("sv-SE"), operator_id: "", plan_id: "" });
  const [result, setResult] = useState<{ asked: string; preview: any } | null>(null);
  const [busy, setBusy] = useState(false);
  const asked = JSON.stringify(f.values);

  const simulate = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const preview = await post("/sales/preview-commission", { commission_grade_id: gradeId, ...f.values }).catch((e) => ({ status: "error", message: e.message }));
    setResult({ asked, preview });
    setBusy(false);
  };

  return (
    <Modal title="Simular comissão" onClose={onClose}>
      <form onSubmit={simulate}>
        <div className="modal-body">
          <div className="row">
            <div className="col-12 text-off mb-3">Versão, regra e parcelas de uma venda hipotética, pela data informada. Nada é gravado.</div>
            <Field label="Valor mensal" col={6}><input className="form-control" required inputMode="decimal" placeholder="R$ 0,00" {...f.bind("sale_value")} /></Field>
            <Field label="Data da venda" col={6}><input className="form-control" type="date" required {...f.bind("sale_date")} /></Field>
            <Field label="Operadora" col={6}>
              <select className="form-select" {...f.bind("operator_id")}><Options items={offered(lookups.data?.operators ?? [], f.values.operator_id).map((o) => ({ id: o.id, label: o.name }))} /></select>
            </Field>
            <Field label="Plano" col={6}>
              <select className="form-select" {...f.bind("plan_id")}>
                <Options items={offered(lookups.data?.plans ?? [], f.values.plan_id).map((p) => ({ id: p.id, label: [p.operator_name, p.name].filter(Boolean).join(" - ") }))} />
              </select>
            </Field>
            {result?.asked === asked && <div className="col-12"><CommissionPreview preview={result.preview} /></div>}
          </div>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-default" onClick={onClose}>Fechar</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>Simular</button>
        </div>
      </form>
    </Modal>
  );
}
