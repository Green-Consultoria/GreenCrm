/** Usuários e permissões (no legado: papéis do RISE com os blocos "Green CRM" e "Leads Facebook"). */
import { useState } from "react";
import { CirclePlus, LogOut, Pencil } from "lucide-react";
import { GREEN_PERMISSIONS, META_PERMISSIONS } from "@green/domain";
import { post } from "../api";
import { DataTable, type Column } from "../table";
import { Badge, Field, FormModal, IconButton, Options, Page, useAction, useApi, useFields, useModal, useToast } from "../ui";

const GROUPS = [["Green CRM:", GREEN_PERMISSIONS], ["Leads Facebook:", META_PERMISSIONS]] as const;

function UserModal({ row, passwordLogin, onClose }: { row?: any; passwordLogin: boolean; onClose: () => void }) {
  const f = useFields(row ? { ...row, auth_user_id: row.auth_user_id ?? "", is_admin: row.is_admin ? 1 : 0 } : { status: "active", is_admin: 0 });
  const [granted, setGranted] = useState<Set<string>>(() => new Set(Object.entries(row?.permissions ?? {}).filter(([, v]) => v === "1" || v === true || v === 1).map(([k]) => k)));
  const toggle = (key: string) => setGranted((current) => {
    const next = new Set(current);
    if (!next.delete(key)) next.add(key);
    return next;
  });
  const { first_name, last_name, email, is_admin, status, auth_user_id, password } = f.values;
  const implicit = row && !Object.keys(row.permissions ?? {}).length;
  return (
    <FormModal title={row ? "Editar usuário" : "Novo usuário"} onClose={onClose} onSubmit={() => post("/users", { id: row?.id, first_name, last_name, email, is_admin, status, auth_user_id, password, permissions: [...granted] })}>
      <div className="row">
        <Field label="Nome" col={6}><input className="form-control" required {...f.bind("first_name")} /></Field>
        <Field label="Sobrenome" col={6}><input className="form-control" {...f.bind("last_name")} /></Field>
        <Field label="E-mail" col={6}><input className="form-control" type="email" required {...f.bind("email")} /></Field>
        <Field label="Situação" col={6}><select className="form-select" {...f.bind("status")}><Options blank={false} items={[{ id: "active", label: "Ativo" }, { id: "inactive", label: "Inativo" }]} /></select></Field>
        <Field label="ID da conta no Supabase Auth" col={12} hint="Sem este vínculo a pessoa não consegue entrar em produção."><input className="form-control" {...f.bind("auth_user_id")} /></Field>
        {passwordLogin && <Field label="Senha (modo local)" col={6}><input className="form-control" type="password" autoComplete="new-password" {...f.bind("password")} /></Field>}
        <div className="col-12 mb-3"><label><input {...f.check("is_admin")} /> Administrador (acesso total)</label></div>
      </div>
      {implicit && <div className="alert alert-info">Este perfil não tem permissões gravadas: o que não é estrito está liberado. Ao salvar, passam a valer exatamente as marcadas.</div>}
      {GROUPS.map(([title, permissions]) => (
        <fieldset key={title} className="mb-3">
          <legend className="fs-6">{title}</legend>
          {Object.entries(permissions).map(([key, label]) => (
            <label key={key} className="d-block"><input type="checkbox" className="form-check-input me-1" checked={granted.has(key)} onChange={() => toggle(key)} /> {label}</label>
          ))}
        </fieldset>
      ))}
    </FormModal>
  );
}

export function UsersPage() {
  const list = useApi<{ data: any[]; password_login: boolean }>("/users");
  const modal = useModal();
  const action = useAction();
  const toast = useToast();
  const edit = (row?: any) => modal((close) => <UserModal row={row} passwordLogin={!!list.data?.password_login} onClose={close} />);
  const columns: Column<any>[] = [
    { title: "Nome", value: (u) => `${u.first_name} ${u.last_name}`.trim() },
    { title: "E-mail", value: (u) => u.email },
    { title: "Perfil", value: (u) => (u.is_admin ? "Administrador" : u.user_type === "staff" ? "Equipe" : "Cliente") },
    { title: "Acesso", value: (u) => (u.auth_user_id ? "Ligado" : "Sem vínculo") },
    { title: "Situação", value: (u) => u.status, cell: (u) => <Badge className={u.status === "active" ? "bg-success" : "bg-secondary"}>{u.status === "active" ? "Ativo" : "Inativo"}</Badge> },
    {
      title: "Ações",
      className: "option",
      cell: (u) => (
        <div className="green-crm-action-group">
          <IconButton title={`Editar ${u.first_name}`} onClick={() => edit(u)}><Pencil size={16} /></IconButton>
          <IconButton title={`Encerrar sessões de ${u.first_name}`} onClick={() => action(async () => toast((await post(`/users/${u.id}/revoke`, {})).message))}><LogOut size={16} /></IconButton>
        </div>
      ),
    },
  ];
  return (
    <Page title="Usuários e permissões" actions={<button type="button" className="btn btn-primary" onClick={() => edit()}><CirclePlus size={16} /> Novo usuário</button>}>
      <div className="green-crm-content-panel">
        <DataTable columns={columns} rows={list.data?.data} error={list.error} onRefresh={() => list.refetch()} />
      </div>
    </Page>
  );
}
