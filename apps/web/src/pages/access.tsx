/** Alcance, equipes, exceções e acesso efetivo: quem enxerga o quê e de onde isso vem. */
import { useState } from "react";
import { CirclePlus, Pencil, UserRoundPlus, X } from "lucide-react";
import { ALL_PERMISSION_KEYS, formatDate, GREEN_PERMISSIONS, META_PERMISSIONS, SCOPE_DOMAINS, SCOPE_LEVELS } from "@green/domain";
import { post } from "../api";
import { Badge, Field, FormModal, IconButton, Modal, Options, SimpleTable, useAction, useApi, useFields, useModal } from "../ui";

const PERMISSION_LABELS: Record<string, string> = { ...GREEN_PERMISSIONS, ...META_PERMISSIONS };
const domainLabel = (domain: string) => SCOPE_DOMAINS[domain as keyof typeof SCOPE_DOMAINS] ?? domain;
const levelLabel = (level: string) => SCOPE_LEVELS[level as keyof typeof SCOPE_LEVELS] ?? level;
const items = (record: Record<string, string>) => Object.entries(record).map(([id, label]) => ({ id, label }));

/** Nomes legíveis para o resultado da simulação: chave de permissão ou "domínio: de → para". */
export const changeLabel = (change: string) => {
  const [domain, rest] = change.split(": ");
  return rest ? `${domainLabel(domain!)}: ${rest}` : (PERMISSION_LABELS[change] ?? change);
};

export function ScopeSelects({ value, onChange, inherited }: { value: Record<string, string>; onChange: (next: Record<string, string>) => void; inherited?: Record<string, string> | null }) {
  return (
    <fieldset className="col-12 mb-3">
      <legend className="fs-6">Alcance: quais registros</legend>
      {Object.entries(SCOPE_DOMAINS).map(([domain, label]) => (
        <div key={domain} className="row align-items-center mb-1">
          <span className="col-md-7">{label}</span>
          <div className="col-md-5">
            <select className="form-select form-select-sm" aria-label={`Alcance: ${label}`} value={value[domain] ?? ""} onChange={(e) => onChange({ ...value, [domain]: e.target.value })}>
              <option value="">{inherited ? `Conforme o cargo (${levelLabel(inherited[domain] ?? "none")})` : "Não definido (nenhum)"}</option>
              {Object.entries(SCOPE_LEVELS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </div>
        </div>
      ))}
    </fieldset>
  );
}

function ExceptionModal({ userId, onClose }: { userId: number; onClose: () => void }) {
  const f = useFields({ kind: "permission", key: "", value: "1", reason: "", valid_until: "" });
  const scope = f.values.kind === "scope";
  return (
    <FormModal title="Nova exceção de acesso" size="md" onClose={onClose} onSubmit={() => post(`/users/${userId}/exceptions`, f.values)}>
      <Field label="Tipo">
        <select className="form-select" value={f.values.kind} onChange={(e) => f.set({ kind: e.target.value, key: "", value: e.target.value === "scope" ? "own" : "1" })}>
          <Options blank={false} items={[{ id: "permission", label: "Permissão" }, { id: "scope", label: "Alcance" }]} />
        </select>
      </Field>
      <Field label={scope ? "Domínio" : "Permissão"}>
        <select className="form-select" required {...f.bind("key")}>
          <Options items={items(scope ? SCOPE_DOMAINS : PERMISSION_LABELS)} />
        </select>
      </Field>
      <Field label="Valor">
        <select className="form-select" value={f.values.value} onChange={(e) => f.set({ value: e.target.value })}>
          <Options blank={false} items={scope ? items(SCOPE_LEVELS) : [{ id: "1", label: "Permitir" }, { id: "", label: "Negar" }]} />
        </select>
      </Field>
      <Field label="Motivo"><input className="form-control" required maxLength={500} {...f.bind("reason")} /></Field>
      <Field label="Válida até" hint="Vazio: vale até ser encerrada."><input className="form-control" type="date" {...f.bind("valid_until")} /></Field>
    </FormModal>
  );
}

export function AccessModal({ userId, onClose }: { userId: number; onClose: () => void }) {
  const access = useApi<any>(`/users/${userId}/access`);
  const modal = useModal();
  const action = useAction();
  const data = access.data;
  return (
    <Modal title={data ? `Acesso de ${data.profile.name}` : "Acesso efetivo"} size="xl" onClose={onClose}>
      <div className="modal-body">
        {access.error && <div className="alert alert-danger" role="alert">{(access.error as Error).message}</div>}
        {!data ? <span className="text-off">Carregando…</span> : (
          <>
            {data.inherited && <div className="alert alert-warning">Alcance geral herdado da virada para carteiras. Revise antes de liberar dados reais.</div>}
            <h5>Alcance</h5>
            <SimpleTable
              head={["Domínio", "Alcance", "Origem"]}
              empty="-"
              rows={Object.entries(data.scopes).map(([domain, s]: [string, any], i) => ({ key: i, cells: [domainLabel(domain), levelLabel(s.level), s.origin] }))}
            />
            <h5 className="mt-3">Equipes</h5>
            <p>{data.teams.length ? data.teams.map((t: any) => `${t.name}${t.is_manager ? " (gerente)" : ""}`).join(", ") : "Nenhuma equipe."}</p>
            <div className="d-flex justify-content-between align-items-center mb-2">
              <h5 className="mb-0">Exceções</h5>
              <button type="button" className="btn btn-default btn-sm" onClick={() => modal((close) => <ExceptionModal userId={userId} onClose={close} />)}><CirclePlus size={14} /> Nova exceção</button>
            </div>
            <SimpleTable
              head={["O quê", "Valor", "Motivo", "Validade", "Situação"]}
              empty="Nenhuma exceção."
              rows={data.exceptions.map((e: any) => ({
                key: e.id,
                cells: [
                  e.kind === "scope" ? domainLabel(e.key) : (PERMISSION_LABELS[e.key] ?? e.key),
                  e.kind === "scope" ? levelLabel(e.value) : e.value ? "Permitir" : "Negar",
                  e.reason,
                  e.valid_until ? formatDate(e.valid_until) : "Sem prazo",
                  e.active
                    ? <button type="button" className="btn btn-default btn-sm" onClick={() => action(() => post(`/exceptions/${e.id}/revoke`), { title: "Encerrar a exceção?", label: "Encerrar" })}>Encerrar</button>
                    : <Badge className="bg-secondary">Encerrada</Badge>,
                ],
              }))}
            />
            <details className="mt-3">
              <summary>Permissões ({ALL_PERMISSION_KEYS.filter((k) => data.permissions[k]?.allowed).length} de {ALL_PERMISSION_KEYS.length})</summary>
              <SimpleTable
                head={["Permissão", "Vale", "Origem"]}
                empty="-"
                rows={ALL_PERMISSION_KEYS.map((k, i) => ({ key: i, cells: [PERMISSION_LABELS[k] ?? k, data.permissions[k].allowed ? "Sim" : "Não", data.permissions[k].origin] }))}
              />
            </details>
          </>
        )}
      </div>
      <div className="modal-footer"><button type="button" className="btn btn-default" onClick={onClose}>Fechar</button></div>
    </Modal>
  );
}

// ---- Equipes ----

interface Member { id: number; profile_id: number; name: string; is_manager: boolean; active: boolean }
interface Team { id: number; name: string; active: boolean; rotation: boolean; load_limit: number; members: Member[]; without_manager: boolean }

function TeamModal({ team, onClose }: { team?: Team; onClose: () => void }) {
  const f = useFields({ name: team?.name ?? "", active: team?.active === false ? "0" : "1", rotation: team?.rotation ? 1 : 0, load_limit: team?.load_limit ?? 20 });
  const { name, active, rotation, load_limit } = f.values;
  return (
    <FormModal title={team ? "Editar equipe" : "Nova equipe"} size="md" onClose={onClose} onSubmit={() => post("/teams", { id: team?.id, name, active, rotation, load_limit })}>
      <Field label="Nome da equipe"><input className="form-control" required maxLength={120} {...f.bind("name")} /></Field>
      <Field label="Situação"><select className="form-select" {...f.bind("active")}><Options blank={false} items={[{ id: "1", label: "Ativa" }, { id: "0", label: "Inativa" }]} /></select></Field>
      <div className="col-12 mb-3"><label><input {...f.check("rotation")} /> Usar rodízio para distribuir a fila</label></div>
      {!!Number(rotation) && <Field label="Limite de oportunidades abertas por pessoa"><input className="form-control" type="number" min={1} max={500} required {...f.bind("load_limit")} /></Field>}
    </FormModal>
  );
}

function MemberModal({ team, people, onClose }: { team: Team; people: any[]; onClose: () => void }) {
  const [profile, setProfile] = useState("");
  const [manager, setManager] = useState(false);
  return (
    <FormModal title={`Incluir pessoa em ${team.name}`} size="md" onClose={onClose} onSubmit={() => post(`/teams/${team.id}/members`, { profile_id: profile, is_manager: manager ? 1 : 0 })}>
      <Field label="Pessoa">
        <select className="form-select" required value={profile} onChange={(e) => setProfile(e.target.value)}>
          <Options items={people.filter((p) => p.status === "active" && p.user_type === "staff").map((p) => ({ id: p.id, label: `${p.first_name} ${p.last_name}`.trim() }))} />
        </select>
      </Field>
      <div className="col-12 mb-3"><label><input type="checkbox" className="form-check-input me-1" checked={manager} onChange={(e) => setManager(e.target.checked)} /> Gerencia a equipe</label></div>
    </FormModal>
  );
}

export function TeamsPanel({ people }: { people: any[] }) {
  const teams = useApi<{ data: Team[]; ownerless_leads: number }>("/teams");
  const modal = useModal();
  const action = useAction();
  return (
    <section className="mt-4" aria-label="Equipes">
      <div className="d-flex justify-content-between align-items-center mb-2">
        <h2 className="h5 mb-0">Equipes</h2>
        <button type="button" className="btn btn-default" onClick={() => modal((close) => <TeamModal onClose={close} />)}><CirclePlus size={16} /> Nova equipe</button>
      </div>
      {!!teams.data?.ownerless_leads && <div className="alert alert-warning">{teams.data.ownerless_leads} oportunidade(s) sem responsável aguardando distribuição.</div>}
      {teams.error && <div className="alert alert-danger" role="alert">{(teams.error as Error).message}</div>}
      <SimpleTable
        head={["Equipe", "Pessoas", "Situação", "Ações"]}
        empty="Nenhuma equipe cadastrada."
        rows={(teams.data?.data ?? []).map((team) => ({
          key: team.id,
          cells: [
            team.name,
            <div className="green-chip-row mb-0">
              {team.members.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className="green-chip"
                  title={`Encerrar o vínculo de ${m.name} com ${team.name}`}
                  onClick={() => action(() => post(`/team-members/${m.id}/end`), { title: `Encerrar o vínculo de ${m.name}? O alcance por esta equipe acaba na hora.`, label: "Encerrar" })}
                >
                  {m.name}{m.is_manager && " · gerente"} <X size={14} aria-hidden />
                </button>
              ))}
              {!team.members.length && <span className="text-off">Sem pessoas</span>}
            </div>,
            !team.active ? <Badge className="bg-secondary">Inativa</Badge> : team.without_manager ? <Badge className="bg-warning">Sem gerente</Badge> : <Badge className="bg-success">Ativa</Badge>,
            <div className="green-crm-action-group">
              <IconButton title={`Incluir pessoa em ${team.name}`} onClick={() => modal((close) => <MemberModal team={team} people={people} onClose={close} />)}><UserRoundPlus size={16} /></IconButton>
              <IconButton title={`Editar equipe ${team.name}`} onClick={() => modal((close) => <TeamModal team={team} onClose={close} />)}><Pencil size={16} /></IconButton>
            </div>,
          ],
        }))}
      />
    </section>
  );
}

/** Situações que pedem revisão antes de liberar dados reais. */
export function AccessReview() {
  const report = useApi<{ people: any[]; admins: number }>("/access/report");
  const flagged = (report.data?.people ?? []).filter((p) => p.warnings.length);
  if (!flagged.length) return null;
  return (
    <details className="green-crm-section-panel">
      <summary>Acessos a revisar ({flagged.length})</summary>
      <ul className="mb-0 mt-2">
        {flagged.map((p) => <li key={p.profile.id}><strong>{p.profile.name}</strong>: {p.warnings.join("; ")}</li>)}
      </ul>
    </details>
  );
}

const ACTIONS: Record<string, string> = {
  user_created: "Pessoa criada", user_updated: "Pessoa alterada", password_set: "Senha redefinida", sessions_revoked: "Sessões encerradas",
  access_exception_added: "Exceção registrada", access_exception_revoked: "Exceção encerrada",
  role_created: "Cargo criado", role_updated: "Cargo alterado", role_deleted: "Cargo removido",
  team_created: "Equipe criada", team_updated: "Equipe alterada", team_member_added: "Pessoa incluída na equipe", team_member_removed: "Vínculo encerrado",
};

export function AccessHistory() {
  const history = useApi<{ data: any[] }>("/access/history");
  return (
    <section aria-label="Histórico de acessos">
      {history.error && <div className="alert alert-danger" role="alert">{(history.error as Error).message}</div>}
      <p className="text-off">As 200 mudanças mais recentes em pessoas, cargos e equipes.</p>
      <SimpleTable
        head={["Quando", "O quê", "Em", "Por", "Antes", "Depois"]}
        empty="Nenhuma mudança registrada."
        rows={(history.data?.data ?? []).map((a) => ({
          key: a.id,
          cells: [formatDate(a.created_at, true), ACTIONS[a.action] ?? a.action, a.subject_name ?? `#${a.entity_id}`, a.user_name ?? "Sistema", <pre className="mb-0">{a.old_data}</pre>, <pre className="mb-0">{a.new_data}</pre>],
        }))}
      />
    </section>
  );
}
