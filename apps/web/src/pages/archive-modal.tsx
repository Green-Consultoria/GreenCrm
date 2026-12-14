/** Exclusão de oportunidade: mostra o que fica para trás e pede destino para as tarefas abertas. */
import { useState } from "react";
import { del } from "../api";
import { Loading, Modal, useAction, useApi } from "../ui";

interface Impact { lead_code: string; client_name: string; open_tasks: number; sales: number; quotes: number }

export function ArchiveModal({ leadId, onClose }: { leadId: number; onClose: () => void }) {
  const impact = useApi<Impact>(`/leads/${leadId}/archive`);
  const action = useAction();
  const [destination, setDestination] = useState("");
  const [busy, setBusy] = useState(false);

  const remove = async () => {
    setBusy(true);
    if (await action(() => del(`/leads/${leadId}${destination ? `?tarefas=${destination}` : ""}`))) onClose();
    else setBusy(false);
  };

  return (
    <Modal title="Excluir oportunidade?" size="md" onClose={onClose}>
      <div className="modal-body">
        <Loading query={impact}>
          {(data) => (
            <>
              <p><strong>{data.client_name}</strong> ({data.lead_code}) sai da carteira, do funil e das listas.</p>
              <ul>
                <li>{data.open_tasks} tarefa(s) aberta(s)</li>
                <li>{data.sales} venda(s), que continuam registradas</li>
                <li>{data.quotes} cotação(ões), que ficam como histórico</li>
              </ul>
              {data.open_tasks > 0 && (
                <fieldset>
                  <legend className="fs-6">O que fazer com as tarefas abertas?</legend>
                  {[["cancelar", "Cancelar as tarefas"], ["desvincular", "Manter como tarefas gerais, com o mesmo responsável"]].map(([value, label]) => (
                    <label key={value} className="d-block">
                      <input type="radio" name="tarefas" value={value} checked={destination === value} onChange={() => setDestination(value!)} /> {label}
                    </label>
                  ))}
                </fieldset>
              )}
            </>
          )}
        </Loading>
      </div>
      <div className="modal-footer">
        <button type="button" className="btn btn-default" onClick={onClose}>Voltar</button>
        <button type="button" className="btn btn-danger" disabled={busy || !impact.data || (impact.data.open_tasks > 0 && !destination)} onClick={remove}>Excluir</button>
      </div>
    </Modal>
  );
}
