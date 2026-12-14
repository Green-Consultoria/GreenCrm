/** Distribuir ou transferir uma oportunidade: impacto à vista, motivo obrigatório e versão conferida. */
import { post } from "../api";
import { Field, FormModal, Modal, Options, useFields, useFresh } from "../ui";

interface Preview {
  lead: { id: number; lead_code: string; client_name: string; owner_id: number | null; owner_name: string | null };
  version: string;
  members: { id: number; name: string }[];
  impact: { open_tasks: number; quotes: number; sales: number };
}

export function TransferModal({ leadId, onClose }: { leadId: number; onClose: () => void }) {
  const preview = useFresh<Preview>(`/leads/${leadId}/transfer`);
  if (!preview.data) {
    return (
      <Modal title="Responsável pela oportunidade" size="md" onClose={onClose}>
        <div className="modal-body">
          {preview.error ? <div className="alert alert-danger" role="alert">{(preview.error as Error).message}</div> : <span className="text-off">Carregando…</span>}
        </div>
      </Modal>
    );
  }
  return <TransferForm preview={preview.data} onClose={onClose} />;
}

function TransferForm({ preview, onClose }: { preview: Preview; onClose: () => void }) {
  const f = useFields({ owner_id: "", reason: "" });
  const { lead, impact } = preview;
  const assigning = !lead.owner_id;
  return (
    <FormModal
      title={assigning ? "Distribuir oportunidade" : "Transferir oportunidade"}
      submitLabel={assigning ? "Distribuir" : "Transferir"}
      size="md"
      onClose={onClose}
      onSubmit={() => post(`/leads/${lead.id}/transfer`, { owner_id: f.values.owner_id, reason: f.values.reason, version: preview.version })}
    >
      <div className="col-12 mb-3">
        <strong>{lead.client_name}</strong> <span className="text-off">{lead.lead_code}</span>
        <div>Responsável atual: {lead.owner_name ?? "sem responsável (na triagem)"}</div>
      </div>
      <Field label="Novo responsável">
        <select className="form-select" required {...f.bind("owner_id")}>
          <Options items={preview.members.filter((m) => m.id !== lead.owner_id).map((m) => ({ id: m.id, label: m.name }))} />
        </select>
      </Field>
      <Field label="Motivo"><textarea className="form-control" rows={2} required maxLength={500} {...f.bind("reason")} /></Field>
      <div className="col-12">
        <div className="alert alert-info mb-0">
          Passam junto: {impact.open_tasks} tarefa(s) em aberto. Vinculadas: {impact.quotes} cotação(ões) e {impact.sales} venda(s);
          as vendas continuam com quem vendeu.
        </div>
      </div>
    </FormModal>
  );
}
