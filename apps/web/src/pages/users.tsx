/** Usuários, cargos e permissões (no legado: papéis do RISE com os blocos "Green CRM" e "Leads Facebook"). */
import { useState } from "react";
import { useSearchParams } from "react-router";
import { CirclePlus, LogOut, Pencil, ShieldCheck, Trash2 } from "lucide-react";
import { ALL_PERMISSION_KEYS, effectivePermissions, grants, GREEN_PERMISSIONS, META_PERMISSIONS, type PermissionKey } from "@green/domain";
import { del, post } from "../api";
import { DataTable, type Column } from "../table";
import { Badge, Field, FormModal, IconButton, Options, Page, useAction, useApi, useConfirm, useFields, useModal, useToast } from "../ui";
import { AccessHistory, AccessModal, AccessReview, changeLabel, ScopeSelects, TeamsPanel } from "./access";

const GROUPS = [["Green CRM:", GREEN_PERMISSIONS], ["Leads Facebook:", META_PERMISSIONS]] as const;
const TABS = [["pessoas", "Pessoas"], ["cargos", "Cargos"], ["equipes", "Equipes"], ["historico", "Histórico"]] as const;

interface Role { id: number; name: string; permissions: Record<string, unknown>; scopes: Record<string, string>; users: number }
const filled = (scopes: Record<string, string>) => Object.fromEntries(Object.entries(scopes).filter(([, level]) => level));
/** "1" permite, "" nega; chave ausente segue o cargo. */
type Exceptions = Partial<Record<PermissionKey, "1" | "">>;

/** O que um conjunto de flags permite de fato, inclusive o que nunca foi configurado. */
const allowed = (permissions: Record<string, unknown> | undefined) => new Set(ALL_PERMISSION_KEYS.filter((k) => grants(permissions ?? {}, k)));
const asExceptions = (permissions: Record<string, unknown> | undefined): Exceptions =>
  Object.fromEntries(ALL_PERMISSION_KEYS.filter((k) => k in (permissions ?? {})).map((k) => [k, grants(permissions!, k) ? "1" : ""]));

function Groups({ render }: { render: (key: PermissionKey, label: string) => React.ReactNode }) {
  return (
    <>
      {GROUPS.map(([title, permissions]) => (
        <fieldset key={title} className="col-12 mb-3">
          <legend className="fs-6">{title}</legend>
          {Object.entries(permissions).map(([key, label]) => render(key as PermissionKey, label))}
        </fieldset>
      ))}
    </>
  );
}

function Checks({ granted, onChange }: { granted: Set<PermissionKey>; onChange: (next: Set<PermissionKey>) => void }) {
  const toggle = (key: PermissionKey) => {
    const next = new Set(granted);
    if (!next.delete(key)) next.add(key);
    onChange(next);
  };
  return <Groups render={(key, label) => <label key={key} className="d-block"><input type="checkbox" className="form-check-input me-1" checked={granted.has(key)} onChange={() => toggle(key)} /> {label}</label>} />;
}

function UserModal({ row, roles, passwordLogin, onClose }: { row?: any; roles: Role[]; passwordLogin: boolean; onClose: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const f = useFields(row ? { ...row, auth_user_id: row.auth_user_id ?? "", is_admin: row.is_admin ? 1 : 0 } : { status: "active", is_admin: 0 });
  const [roleId, setRoleId] = useState<number>(row?.role_id ?? 0);
  const [granted, setGranted] = useState(() => (row && !row.role_id ? allowed(row.permissions) : new Set<PermissionKey>()));
  const [exceptions, setExceptions] = useState<Exceptions>(() => (row?.role_id ? asExceptions(row.permissions) : {}));
  const role = roles.find((r) => r.id === roleId);
  // Usuário novo sem cargo começa vendo os próprios registros; o que for gravado aparece na tela.
  const [scopes, setScopes] = useState<Record<string, string>>(() => (row ? (row.scopes ?? {}) : { carteira: "own", vendas: "own", financeiro: "none" }));
  const [scopesTouched, setScopesTouched] = useState(false);
  const [impact, setImpact] = useState<{ gains: string[]; losses: string[] } | null>(null);
  const changeScopes = (next: Record<string, string>) => {
    setScopes(next);
    setScopesTouched(true);
  };

  const changeRole = (next: number) => {
    // Ao sair de um cargo, as caixas começam com o que a pessoa podia.
    if (!next && role) setGranted(allowed(effectivePermissions(role.permissions, exceptions)));
    if (next && !roleId) setExceptions({});
    // Sem ajuste manual, o alcance passa a seguir o cargo escolhido.
    if (next && !scopesTouched) setScopes({});
    setRoleId(next);
  };
  const setException = (key: PermissionKey, value: string) => setExceptions((current) => {
    const next = { ...current };
    if (value === "inherit") delete next[key];
    else next[key] = value === "allow" ? "1" : "";
    return next;
  });

  const { first_name, last_name, email, is_admin, status, auth_user_id, password } = f.values;
  const payload = () => ({
    id: row?.id, first_name, last_name, email, is_admin, status, auth_user_id, password,
    role_id: roleId || "",
    ...(roleId ? { exceptions } : { permissions: [...granted] }),
    // Sem mexer, o alcance gravado fica como está.
    ...(scopesTouched || (!row && !roleId) ? { scopes: filled(scopes) } : {}),
  });
  const simulate = async () => {
    try {
      setImpact(await post("/users/simulate", payload()));
    } catch (e) {
      toast((e as Error).message, "danger");
    }
  };
  /** Mudança no que a pessoa pode fazer, na situação ou na senha só grava depois de confirmada. */
  const confirmSensitive = async () => {
    if (!row) return !Number(is_admin) || confirm({ title: "Criar um administrador?", label: "Criar", body: <p>{first_name} terá acesso total a todas as carteiras, valores e usuários.</p> });
    const changes = await post<{ gains: string[]; losses: string[] }>("/users/simulate", payload());
    const notes = [
      status !== row.status && (status === "active" ? "A conta volta a entrar." : "A conta deixa de entrar."),
      !!password && "A senha será trocada.",
      !!changes.gains.length && `Passa a poder: ${changes.gains.map(changeLabel).join("; ")}.`,
      !!changes.losses.length && `Deixa de poder: ${changes.losses.map(changeLabel).join("; ")}.`,
    ].filter(Boolean) as string[];
    return !notes.length || confirm({ title: `Confirmar a mudança de acesso de ${row.first_name}?`, label: "Confirmar", body: <ul className="mb-0">{notes.map((n) => <li key={n}>{n}</li>)}</ul> });
  };
  return (
    <FormModal
      title={row ? "Editar usuário" : "Novo usuário"}
      onClose={onClose}
      onSubmit={async () => ((await confirmSensitive()) ? post("/users", payload()) : false)}
    >
      <Field label="Nome" col={6}><input className="form-control" required {...f.bind("first_name")} /></Field>
      <Field label="Sobrenome" col={6}><input className="form-control" {...f.bind("last_name")} /></Field>
      <Field label="E-mail" col={6}><input className="form-control" type="email" required {...f.bind("email")} /></Field>
      <Field label="Situação" col={6}><select className="form-select" {...f.bind("status")}><Options blank={false} items={[{ id: "active", label: "Ativo" }, { id: "inactive", label: "Inativo" }]} /></select></Field>
      <Field label="ID da conta no Supabase Auth" col={12} hint="Sem este vínculo a pessoa não consegue entrar em produção."><input className="form-control" {...f.bind("auth_user_id")} /></Field>
      {passwordLogin && <Field label="Senha (modo local)" col={6}><input className="form-control" type="password" autoComplete="new-password" {...f.bind("password")} /></Field>}
      <div className="col-12 mb-3"><label><input {...f.check("is_admin")} /> Administrador (acesso total)</label></div>
      <Field label="Cargo" col={6}>
        <select className="form-select" value={roleId || ""} onChange={(e) => changeRole(Number(e.target.value))}>
          <Options blank="Sem cargo (permissões individuais)" items={roles.map((r) => ({ id: r.id, label: r.name }))} />
        </select>
      </Field>
      {!!Number(is_admin) && <div className="col-12"><div className="alert alert-info">Administradores têm acesso total; o que está abaixo só vale se deixar de ser administrador.</div></div>}
      <ScopeSelects value={scopes} onChange={changeScopes} inherited={role ? role.scopes : null} />
      {row && (
        <div className="col-12 mb-3">
          <button type="button" className="btn btn-default btn-sm" onClick={simulate}>Simular impacto antes de salvar</button>
          {impact && (
            <div className={`alert mt-2 mb-0 ${impact.gains.length ? "alert-warning" : "alert-info"}`} role="status">
              {!impact.gains.length && !impact.losses.length && "Nada muda no que a pessoa pode fazer."}
              {!!impact.gains.length && <div><strong>Passa a poder:</strong> {impact.gains.map(changeLabel).join("; ")}</div>}
              {!!impact.losses.length && <div><strong>Deixa de poder:</strong> {impact.losses.map(changeLabel).join("; ")}</div>}
            </div>
          )}
        </div>
      )}
      {!role ? (
        <Checks granted={granted} onChange={setGranted} />
      ) : (
        <Groups
          render={(key, label) => (
            <div key={key} className="row align-items-center mb-1">
              <span className="col-md-7">{label}</span>
              <div className="col-md-5">
                <select className="form-select form-select-sm" aria-label={label} value={exceptions[key] === undefined ? "inherit" : exceptions[key] ? "allow" : "deny"} onChange={(e) => setException(key, e.target.value)}>
                  <option value="inherit">Conforme o cargo ({grants(role.permissions, key) ? "permitido" : "negado"})</option>
                  <option value="allow">Permitir</option>
                  <option value="deny">Negar</option>
                </select>
              </div>
            </div>
          )}
        />
      )}
    </FormModal>
  );
}

function RoleModal({ role, onClose }: { role?: Role; onClose: () => void }) {
  const f = useFields({ name: role?.name ?? "" });
  const [granted, setGranted] = useState(() => (role ? allowed(role.permissions) : new Set<PermissionKey>()));
  const [scopes, setScopes] = useState<Record<string, string>>(() => role?.scopes ?? { carteira: "own", vendas: "own", financeiro: "none" });
  const [scopesTouched, setScopesTouched] = useState(!role);
  const confirm = useConfirm();
  const save = async () => {
    // Cargo em uso muda o acesso de outras pessoas na hora.
    if (role?.users && !(await confirm({ title: `Salvar o cargo ${role.name}?`, label: "Confirmar", body: <p>Vale imediatamente para {role.users} pessoa(s) com este cargo.</p> }))) return false;
    return post("/roles", { id: role?.id, name: f.values.name, permissions: [...granted], ...(scopesTouched ? { scopes: filled(scopes) } : {}) });
  };
  return (
    <FormModal
      title={role ? "Editar cargo" : "Novo cargo"}
      onClose={onClose}
      onSubmit={save}
    >
      <Field label="Nome do cargo" hint="Quem tem este cargo recebe estas permissões, salvo as exceções de cada pessoa."><input className="form-control" required maxLength={120} {...f.bind("name")} /></Field>
      <ScopeSelects value={scopes} onChange={(next) => { setScopes(next); setScopesTouched(true); }} />
      <Checks granted={granted} onChange={setGranted} />
    </FormModal>
  );
}

export function UsersPage() {
  const list = useApi<{ data: any[]; password_login: boolean }>("/users");
  const roles = useApi<{ data: Role[] }>("/roles");
  const modal = useModal();
  const action = useAction();
  const toast = useToast();
  const [search, setSearch] = useSearchParams();
  const tab = TABS.find(([key]) => key === search.get("aba"))?.[0] ?? "pessoas";
  const edit = (row?: any) => modal((close) => <UserModal row={row} roles={roles.data?.data ?? []} passwordLogin={!!list.data?.password_login} onClose={close} />);
  const editRole = (role?: Role) => modal((close) => <RoleModal role={role} onClose={close} />);
  const roleName = (id: number | null) => roles.data?.data.find((r) => r.id === id)?.name ?? "-";

  const columns: Column<any>[] = [
    { title: "Nome", value: (u) => `${u.first_name} ${u.last_name}`.trim() },
    { title: "E-mail", value: (u) => u.email },
    { title: "Perfil", value: (u) => (u.is_admin ? "Administrador" : u.user_type === "staff" ? "Equipe" : "Cliente") },
    { title: "Cargo", value: (u) => roleName(u.role_id) },
    { title: "Acesso", value: (u) => (u.auth_user_id ? "Ligado" : "Sem vínculo") },
    { title: "Situação", value: (u) => u.status, cell: (u) => <Badge className={u.status === "active" ? "bg-success" : "bg-secondary"}>{u.status === "active" ? "Ativo" : "Inativo"}</Badge> },
    {
      title: "Ações",
      className: "option",
      cell: (u) => (
        <div className="green-crm-action-group">
          <IconButton title={`Editar ${u.first_name}`} onClick={() => edit(u)}><Pencil size={16} /></IconButton>
          <IconButton title={`Ver acesso de ${u.first_name}`} onClick={() => modal((close) => <AccessModal userId={u.id} onClose={close} />)}><ShieldCheck size={16} /></IconButton>
          <IconButton title={`Encerrar sessões de ${u.first_name}`} onClick={() => action(async () => toast((await post(`/users/${u.id}/revoke`, {})).message), { title: `Encerrar as sessões de ${u.first_name}?`, label: "Encerrar", body: <p>A pessoa precisará entrar de novo em todos os aparelhos.</p> })}><LogOut size={16} /></IconButton>
        </div>
      ),
    },
  ];
  const roleColumns: Column<Role>[] = [
    { title: "Cargo", value: (r) => r.name },
    { title: "Pessoas", value: (r) => r.users, className: "text-center" },
    { title: "Permissões", value: (r) => `${allowed(r.permissions).size} de ${ALL_PERMISSION_KEYS.length}`, className: "text-center" },
    {
      title: "Ações",
      className: "option",
      cell: (r) => (
        <div className="green-crm-action-group">
          <IconButton title={`Editar cargo ${r.name}`} onClick={() => editRole(r)}><Pencil size={16} /></IconButton>
          <IconButton title={`Excluir cargo ${r.name}`} onClick={() => action(() => del(`/roles/${r.id}`), { title: "Excluir cargo?", label: "Excluir" })}><Trash2 size={16} /></IconButton>
        </div>
      ),
    },
  ];

  return (
    <Page
      title="Usuários e permissões"
      actions={
        <>
          <button type="button" className="btn btn-default" onClick={() => editRole()}><CirclePlus size={16} /> Novo cargo</button>
          <button type="button" className="btn btn-primary" onClick={() => edit()}><CirclePlus size={16} /> Novo usuário</button>
        </>
      }
    >
      <ul className="nav nav-tabs green-lead-tabs" role="tablist">
        {TABS.map(([key, label]) => (
          <li key={key} className="nav-item">
            <button type="button" role="tab" aria-selected={tab === key} className={`nav-link ${tab === key ? "active" : ""}`} onClick={() => setSearch({ aba: key }, { replace: true })}>{label}</button>
          </li>
        ))}
      </ul>
      <div className="green-crm-content-panel" role="tabpanel">
        {tab === "pessoas" && (
          <>
            <AccessReview />
            <DataTable columns={columns} rows={list.data?.data} error={list.error} onRefresh={() => list.refetch()} />
          </>
        )}
        {tab === "cargos" && <DataTable columns={roleColumns} rows={roles.data?.data} error={roles.error} onRefresh={() => roles.refetch()} emptyText="Nenhum cargo cadastrado." />}
        {tab === "equipes" && <TeamsPanel people={list.data?.data ?? []} />}
        {tab === "historico" && <AccessHistory />}
      </div>
    </Page>
  );
}
