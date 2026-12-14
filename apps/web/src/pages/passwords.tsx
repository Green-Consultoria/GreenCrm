/** lista_passwords.php e modal_password.php. */
import { useEffect, useState } from "react";
import { CirclePlus, Eye, Pencil, Search, Trash2, XCircle } from "lucide-react";
import { formatDate } from "@green/domain";
import { del, post, qs } from "../api";
import { useSession } from "../session";
import { DataTable, type Column } from "../table";
import { Badge, Field, FormModal, IconButton, Modal, Options, Page, useAction, useApi, useFields, useFresh, useModal, useToast } from "../ui";

interface Meta {
  categories: string[];
  members: { id: number; name: string }[];
}

const href = (url: string) => (/^https?:\/\//i.test(url) ? url : `http://${url}`);

function PasswordModal({ id, onClose }: { id?: number; onClose: () => void }) {
  const meta = useApi<Meta>("/passwords/options");
  const record = useFresh<{ data: any }>(`/passwords/${id}`, !!id);
  if (!meta.data || (id && !record.data)) return <Modal title="Acesso" onClose={onClose}><div className="modal-body text-off">{record.error?.message ?? "Carregando…"}</div></Modal>;
  return <PasswordForm record={record.data?.data} members={meta.data.members} onClose={onClose} />;
}

function PasswordForm({ record, members, onClose }: { record?: any; members: Meta["members"]; onClose: () => void }) {
  const { me } = useSession();
  const f = useFields(record ?? { owner_user_id: me.user.id, visibility_scope: "team" });
  const canShare = !record || record.can_share;
  const [authorized, setAuthorized] = useState<Set<number>>(() => new Set(record?.authorized_ids ?? []));
  const toggle = (id: number) => setAuthorized((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const isPrivate = f.values.visibility_scope === "private";
  const others = members.filter((m) => m.id !== Number(f.values.owner_user_id));
  return (
    <FormModal
      title={record ? "Editar" : "Novo acesso"}
      onClose={onClose}
      onSubmit={() => {
        const v = f.values;
        return post("/passwords", {
          id: record?.id, title: v.title, category: v.category, system_url: v.system_url, login_username: v.login_username,
          password: v.password ?? "", owner_user_id: v.owner_user_id, visibility_scope: v.visibility_scope, notes: v.notes,
          ...(canShare ? { authorized_ids: [...authorized] } : {}),
        });
      }}
    >
      <Field label="Nome do acesso"><input className="form-control" required {...f.bind("title")} /></Field>
      <Field label="Categoria" col={6}><input className="form-control" placeholder="Ex.: Operadora, Portal, Ferramenta" {...f.bind("category")} /></Field>
      <Field label="Responsável" col={6}><select className="form-select" disabled={!canShare} {...f.bind("owner_user_id")}><Options items={members.map((m) => ({ id: m.id, label: m.name }))} /></select></Field>
      <Field label="Sistema / URL"><input className="form-control" placeholder="https://..." {...f.bind("system_url")} /></Field>
      <Field label="Usuário / Login"><input className="form-control" autoComplete="off" {...f.bind("login_username")} /></Field>
      <Field label="Senha">
        <input className="form-control" type="password" autoComplete="new-password" placeholder={record?.has_password ? "Deixe em branco para manter a senha atual" : "Digite a senha"} {...f.bind("password")} />
      </Field>
      <Field label="Visibilidade" col={6}>
        <select className="form-select" disabled={!canShare} {...f.bind("visibility_scope")}><Options blank={false} items={[{ id: "team", label: "Equipe" }, { id: "private", label: "Privado" }]} /></select>
      </Field>
      {isPrivate && canShare && (
        <fieldset className="col-12 mb-3">
          <legend className="fs-6">Pessoas autorizadas</legend>
          <div className="text-off small mb-1">Só o responsável e as pessoas marcadas veem este acesso. Administradores não entram automaticamente.</div>
          {others.map((m) => (
            <label key={m.id} className="d-block"><input type="checkbox" className="form-check-input me-1" checked={authorized.has(m.id)} onChange={() => toggle(m.id)} /> {m.name}</label>
          ))}
          {!others.length && <div className="text-off">Não há outras pessoas na equipe.</div>}
        </fieldset>
      )}
      <Field label="Observações"><textarea className="form-control" rows={2} {...f.bind("notes")} /></Field>
    </FormModal>
  );
}

/** A senha fica na tela por 10 segundos, como o aviso do legado, e não entra em cache. */
function RevealedModal({ password, onClose }: { password: string; onClose: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onClose, 10_000);
    return () => clearTimeout(timer);
  }, [onClose]);
  return (
    <Modal title="Senha" size="md" onClose={onClose}>
      <div className="modal-body">
        <output className="d-block font-monospace fs-5 text-break user-select-all">{password}</output>
        <div className="text-off small mt-2">Esta janela fecha sozinha em 10 segundos.</div>
      </div>
    </Modal>
  );
}

export function PasswordsPage() {
  const modal = useModal();
  const action = useAction();
  const toast = useToast();
  const { me } = useSession();
  const meta = useApi<Meta>("/passwords/options");
  const filters = useFields({});
  const [applied, setApplied] = useState<Record<string, unknown>>({});
  const list = useApi<{ data: any[] }>(`/passwords${qs(applied)}`);
  const { managePasswords, revealPasswords } = me.abilities;

  const reveal = async (id: number) => {
    try {
      const { password } = await post<{ password: string }>(`/passwords/${id}/reveal`, {});
      try {
        await navigator.clipboard.writeText(password);
        toast("Senha copiada para a área de transferência.");
        await post(`/passwords/${id}/copy`, {});
      } catch {
        /* sem permissão de área de transferência: a senha ainda é exibida */
      }
      modal((close) => <RevealedModal password={password} onClose={close} />);
    } catch (e) {
      toast((e as Error).message, "danger");
    }
  };

  const columns: Column<any>[] = [
    { title: "Acesso", className: "green-col-client", value: (r) => r.title, cell: (r) => <>{r.title}{r.visibility_scope === "private" && <> <Badge className="bg-secondary">Privado</Badge></>}</> },
    { title: "Categoria", value: (r) => r.category || "-" },
    { title: "Sistema/URL", value: (r) => r.system_url || "-", cell: (r) => (r.system_url ? <a href={href(r.system_url)} target="_blank" rel="noopener noreferrer">{r.system_url}</a> : "-") },
    { title: "Login", value: (r) => r.login_username || "-" },
    { title: "Senha", className: "text-center", cell: () => <span className="font-monospace">••••••••</span> },
    { title: "Responsável", value: (r) => r.owner_name || "-" },
    { title: "Atualizado", value: (r) => formatDate(r.updated_at, true), sort: (r) => r.updated_at ?? "" },
    {
      title: "Ações",
      className: "option",
      cell: (r) => (
        <div className="green-crm-action-group">
          {revealPasswords && r.has_password && <IconButton title="Revelar/copiar senha" onClick={() => reveal(r.id)}><Eye size={16} /></IconButton>}
          {managePasswords && (
            <>
              <IconButton title="Editar" onClick={() => modal((close) => <PasswordModal id={r.id} onClose={close} />)}><Pencil size={16} /></IconButton>
              {r.can_delete && <IconButton title="Excluir" onClick={() => action(() => del(`/passwords/${r.id}`), { title: "Excluir acesso?", label: "Excluir" })}><Trash2 size={16} /></IconButton>}
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    <Page
      title="Banco de senhas"
      actions={managePasswords && <button type="button" className="btn btn-primary" onClick={() => modal((close) => <PasswordModal onClose={close} />)}><CirclePlus size={16} /> Novo acesso</button>}
    >
      <div className="green-crm-content-panel">
        <div className="text-off mb-2">Os acessos são armazenados criptografados. A senha nunca aparece na listagem; use o botão revelar (gera auditoria).</div>
        <form className="row align-items-end" onSubmit={(e) => { e.preventDefault(); setApplied({ ...filters.values }); }}>
          <Field label="Categoria" col={3}><select className="form-select" {...filters.bind("category")}><Options items={(meta.data?.categories ?? []).map((c) => ({ id: c, label: c }))} blank="Categoria" /></select></Field>
          <Field label="Responsável" col={3}><select className="form-select" {...filters.bind("owner_user_id")}><Options items={(meta.data?.members ?? []).map((m) => ({ id: m.id, label: m.name }))} /></select></Field>
          <Field label="Busca" col={4}><input className="form-control" {...filters.bind("search")} /></Field>
          <div className="col-md-2 mb-3 green-crm-filter-actions">
            <button type="submit" className="btn btn-primary" title="Aplicar" aria-label="Aplicar"><Search size={16} /></button>
            <button type="button" className="btn btn-default" title="Limpar" aria-label="Limpar" onClick={() => { filters.set({ category: "", owner_user_id: "", search: "" }); setApplied({}); }}><XCircle size={16} /></button>
          </div>
        </form>
        <DataTable columns={columns} rows={list.data?.data} error={list.error} onRefresh={() => list.refetch()} />
      </div>
    </Page>
  );
}
