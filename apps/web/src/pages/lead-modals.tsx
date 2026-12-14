/** modal_lead, modal_contact, modal_life, modal_interaction e modal_task (criação pela ficha). */
import { asciiKey, INTERNAL_NOTE, PRIORITIES, TASK_PURPOSES, TEMPERATURES } from "@green/domain";
import { api, post } from "../api";
import { useSession } from "../session";
import { entries, Field, FormModal, Modal, Options, useFields, useFresh, useLookups, type Lookups } from "../ui";

const PRIORITY_OPTIONS = Object.entries(PRIORITIES).map(([id, p]) => ({ id, label: p.label }));
const isLost = (status: any) => !!status.is_lost || asciiKey(status.title) === "PERDIDO";

export function LeadModal({ id, onClose }: { id?: number; onClose: () => void }) {
  const lookups = useLookups();
  const lead = useFresh<{ data: any }>(`/leads/${id}/form`, !!id);
  if (!lookups.data || (id && !lead.data)) {
    return (
      <Modal title={id ? "Editar lead" : "Novo cliente"} onClose={onClose}>
        <div className="modal-body">
          {lead.error || lookups.error
            ? <div className="alert alert-danger" role="alert">{((lead.error || lookups.error) as Error).message}</div>
            : <span className="text-off">Carregando…</span>}
        </div>
      </Modal>
    );
  }
  return <LeadForm lead={lead.data?.data} lookups={lookups.data} onClose={onClose} />;
}

function LeadForm({ lead, lookups, onClose }: { lead?: any; lookups: Lookups; onClose: () => void }) {
  const defaultStatus = lookups.statuses.find((s) => s.title === "Novo")?.id;
  const f = useFields(
    lead
      ? { ...lead, name: lead.client_name, phone: lead.phone_original ?? lead.phone_normalized }
      : { client_type: "NAO_INFORMADO", source_id: 1, status_id: defaultStatus, temperature: "sem_classificacao" },
  );
  const input = (name: string, props: Record<string, unknown> = {}) => <input className="form-control" {...f.bind(name)} {...props} />;
  const byName = (list: any[]) => list.map((i) => ({ id: i.id, label: i.name ?? i.title }));
  // Mudar para Perdido pede o motivo (a mesma regra do funil).
  const chosen = lookups.statuses.find((s) => s.id === Number(f.values.status_id));
  const lostStatus = !!chosen && isLost(chosen) && chosen.id !== lead?.status_id;

  return (
    <FormModal
      title={lead ? "Editar lead" : "Novo cliente"}
      onClose={onClose}
      onSubmit={() => {
        const v = f.values;
        const fields = [
          "id", "client_id", "client_code", "client_type", "document_number", "name", "legal_name", "phone", "email", "source_id", "source_lead_id",
          "status_id", "temperature", "current_operator_id", "current_plan_name", "desired_plan_type", "lives_qty", "ages_text", "renewal_month",
          "current_paid_value", "proposed_value", "region", "preferred_hospital_text", "notes", "lost_reason",
        ];
        return post("/leads", Object.fromEntries(fields.map((k) => [k, v[k] ?? ""])));
      }}
    >
      <h5>Dados do cliente</h5>
      <Field label="Cod Cliente" col={12}>{input("client_code", { placeholder: "Gerado automaticamente (CLI-AAAA-000000)" })}</Field>
      <Field label="Tipo" col={4}>
        <select className="form-select" {...f.bind("client_type")}>
          <option value="NAO_INFORMADO">Nao informado</option><option value="PF">PF</option><option value="PJ">PJ</option>
        </select>
      </Field>
      <Field label="CPF/CNPJ" col={8}>{input("document_number")}</Field>
      <Field label="Nome">{input("name", { required: true })}</Field>
      <Field label="Razao social">{input("legal_name")}</Field>
      <h5>Contatos</h5>
      <Field label="WhatsApp/Telefone" col={6}>{input("phone")}</Field>
      <Field label="Email" col={6}>{input("email", { type: "email" })}</Field>
      <h5>Comercial</h5>
      <Field label="Origem" col={6}><select className="form-select" {...f.bind("source_id")}><Options items={byName(lookups.sources)} blank={false} /></select></Field>
      <Field label="ID origem" col={6}>{input("source_lead_id")}</Field>
      <Field label="Status" col={6}><select className="form-select" {...f.bind("status_id")}><Options items={byName(lookups.statuses.filter((s) => s.active || s.id === Number(f.values.status_id)))} /></select></Field>
      {lostStatus && (
        <Field label="Motivo da perda">{input("lost_reason", { required: true, maxLength: 255 })}</Field>
      )}
      <Field label="Temperatura" col={6}>
        <select className="form-select" {...f.bind("temperature")}>
          <Options blank={false} items={Object.entries(TEMPERATURES).map(([id, t]) => ({ id, label: t.label }))} />
        </select>
      </Field>
      <h5>Plano atual / necessidade</h5>
      <Field label="Operadora atual" col={6}><select className="form-select" {...f.bind("current_operator_id")}><Options items={byName(lookups.operators)} /></select></Field>
      <Field label="Plano atual" col={6}>{input("current_plan_name")}</Field>
      <Field label="Tipo de plano desejado">{input("desired_plan_type", { placeholder: "Ex.: Individual, Familiar, Empresarial, Adesao..." })}</Field>
      <Field label="Qtd vidas" col={4}>{input("lives_qty", { type: "number", min: 0 })}</Field>
      <Field label="Idades" col={4}>{input("ages_text")}</Field>
      <Field label="Mes reajuste" col={4}>{input("renewal_month", { type: "number", min: 1, max: 12 })}</Field>
      <Field label="Valor pago" col={4}>{input("current_paid_value", { inputMode: "decimal" })}</Field>
      <Field label="Valor proposta" col={4}>{input("proposed_value", { inputMode: "decimal" })}</Field>
      <Field label="Regiao" col={4}>{input("region")}</Field>
      <Field label="Hospital de preferencia">{input("preferred_hospital_text")}</Field>
      <Field label="Observacoes"><textarea className="form-control" rows={3} {...f.bind("notes")} /></Field>
    </FormModal>
  );
}

export function ContactModal({ clientId, contact, onClose }: { clientId: number; contact?: any; onClose: () => void }) {
  const f = useFields(contact ? { ...contact, phone: contact.phone_original ?? contact.phone_normalized, is_primary: contact.is_primary ? 1 : 0 } : {});
  return (
    <FormModal
      title={contact ? "Editar contato" : "Adicionar contato"}
      onClose={onClose}
      onSubmit={() => post("/contacts", { id: contact?.id, client_id: clientId, name: f.values.name, role: f.values.role, phone: f.values.phone, email: f.values.email, is_primary: f.values.is_primary ?? 0 })}
    >
      <Field label="Nome"><input className="form-control" {...f.bind("name")} /></Field>
      <Field label="Cargo/função"><input className="form-control" {...f.bind("role")} /></Field>
      <Field label="Telefone" col={6}><input className="form-control" {...f.bind("phone")} /></Field>
      <Field label="Email" col={6}><input className="form-control" type="email" {...f.bind("email")} /></Field>
      <div className="col-12"><label><input {...f.check("is_primary")} /> Principal</label></div>
    </FormModal>
  );
}

export function LifeModal({ leadId, life, onClose }: { leadId: number; life?: any; onClose: () => void }) {
  const f = useFields(life ?? {});
  return (
    <FormModal
      title={life ? "Editar vida" : "Adicionar vida"}
      onClose={onClose}
      onSubmit={() => post(`/leads/${leadId}/lives`, { id: life?.id, name: f.values.name, age: f.values.age, birth_date: f.values.birth_date, relationship: f.values.relationship })}
    >
      <Field label="Nome"><input className="form-control" {...f.bind("name")} /></Field>
      <Field label="Idade" col={4}><input className="form-control" type="number" min={0} {...f.bind("age")} /></Field>
      <Field label="Nascimento" col={8}><input className="form-control" type="date" {...f.bind("birth_date")} /></Field>
      <Field label="Parentesco"><input className="form-control" {...f.bind("relationship")} /></Field>
    </FormModal>
  );
}

/** Retorno marcado na oportunidade: concluir (registrando o que houve) ou marcar outra data, com o motivo. */
export function FollowupModal({ leadId, done, current, onClose }: { leadId: number; done: boolean; current?: string | null; onClose: () => void }) {
  const f = useFields({});
  const title = done ? "Concluir retorno" : current ? "Reagendar retorno" : "Marcar retorno";
  return (
    <FormModal title={title} size="md" onClose={onClose} onSubmit={() => api(`/leads/${leadId}/followup`, { body: f.values })}>
      {done && <Field label="O que aconteceu"><input className="form-control" required {...f.bind("subject")} /></Field>}
      {done && <Field label="Detalhes"><textarea className="form-control" rows={3} {...f.bind("description")} /></Field>}
      <Field label={done ? "Próximo retorno (opcional)" : current ? "Nova data" : "Data do retorno"}>
        <input className="form-control" type="datetime-local" required={!done} {...f.bind("next_followup_at")} />
      </Field>
      {!done && current && <Field label="Motivo do reagendamento"><input className="form-control" required maxLength={255} {...f.bind("reason")} /></Field>}
    </FormModal>
  );
}

export function InteractionModal({ leadId, onClose }: { leadId: number; onClose: () => void }) {
  const f = useFields({ interaction_type: "manual" });
  const send = () => {
    const { internal, ...values } = f.values;
    return post(`/leads/${leadId}/interactions`, { ...values, interaction_type: Number(internal) ? INTERNAL_NOTE : values.interaction_type });
  };
  return (
    <FormModal title="Registrar interação" onClose={onClose} onSubmit={send}>
      <Field label="Tipo"><input className="form-control" {...f.bind("interaction_type")} /></Field>
      <Field label="Assunto"><input className="form-control" required {...f.bind("subject")} /></Field>
      <Field label="Descricao"><textarea className="form-control" rows={4} {...f.bind("description")} /></Field>
      <Field label="Próximo retorno (opcional)"><input className="form-control" type="datetime-local" {...f.bind("next_followup_at")} /></Field>
      <div className="col-12 mb-3"><label><input {...f.check("internal")} /> Nota interna: não houve contato com o cliente</label></div>
    </FormModal>
  );
}

export function LeadTaskModal({ leadId, onClose }: { leadId: number; onClose: () => void }) {
  const lookups = useLookups();
  const { me } = useSession();
  const f = useFields({ priority: "media", purpose: "contato", responsible_id: me.user.id });
  return (
    <FormModal title="Criar tarefa" onClose={onClose} onSubmit={() => api(`/leads/${leadId}/tasks`, { body: f.values })}>
      <Field label="Título"><input className="form-control" required {...f.bind("title")} /></Field>
      <Field label="Descrição"><textarea className="form-control" rows={2} {...f.bind("description")} /></Field>
      <Field label="Vencimento" col={6}><input className="form-control" type="datetime-local" {...f.bind("due_date")} /></Field>
      <Field label="Prioridade" col={6}><select className="form-select" {...f.bind("priority")}><Options blank={false} items={PRIORITY_OPTIONS} /></select></Field>
      <Field label="Tipo"><select className="form-select" {...f.bind("purpose")}><Options blank={false} items={entries(TASK_PURPOSES)} /></select></Field>
      <Field label="Responsável">
        <select className="form-select" {...f.bind("responsible_id")}>
          <Options items={(lookups.data?.members ?? []).map((m) => ({ id: m.id, label: m.name }))} />
        </select>
      </Field>
      <Field label="Observações"><textarea className="form-control" rows={2} {...f.bind("notes")} /></Field>
    </FormModal>
  );
}
