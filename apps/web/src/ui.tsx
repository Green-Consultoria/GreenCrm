/** Componentes comuns: modal, formulário, avisos, confirmação, campos e cabeçalho de página. */
import {
  createContext, useCallback, useContext, useEffect, useId, useRef, useState,
  type ChangeEvent, type FormEvent, type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { X } from "lucide-react";
import { statusBadge, temperatureInfo } from "@green/domain";
import { api } from "./api";

// ---- Avisos ----

type Toast = { id: number; text: string; kind: "success" | "danger" };
const ToastContext = createContext<(text: string, kind?: Toast["kind"]) => void>(() => {});
export const useToast = () => useContext(ToastContext);

// ---- Modais ----

type Render = (close: () => void) => ReactNode;
const ModalContext = createContext<(render: Render) => void>(() => {});
export const useModal = () => useContext(ModalContext);

export function UiProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [modals, setModals] = useState<{ id: number; render: Render; opener: HTMLElement | null }[]>([]);
  const toast = useCallback((text: string, kind: Toast["kind"] = "success") => {
    const id = Date.now() + Math.random();
    setToasts((list) => [...list, { id, text, kind }]);
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), 6000);
  }, []);
  const open = useCallback((render: Render) => {
    const opener = document.activeElement as HTMLElement | null;
    setModals((list) => [...list, { id: Date.now() + Math.random(), render, opener }]);
  }, []);
  const close = (id: number) => {
    const opener = modals.find((m) => m.id === id)?.opener;
    setModals((list) => list.filter((m) => m.id !== id));
    // O foco volta para quem abriu a janela, depois que ela sai da tela.
    if (opener) setTimeout(() => opener.isConnected && opener.focus());
  };

  return (
    <ToastContext.Provider value={toast}>
      <ModalContext.Provider value={open}>
        {children}
        {modals.map((m) => <div key={m.id}>{m.render(() => close(m.id))}</div>)}
        <div className="green-toasts" role="status">
          {toasts.map((t) => <div key={t.id} className={`alert alert-${t.kind} mb-2`}>{t.text}</div>)}
        </div>
      </ModalContext.Provider>
    </ToastContext.Provider>
  );
}

const FOCUSABLE = "a[href], button:not(:disabled), input:not(:disabled):not([type=hidden]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])";
/** Janelas abertas, da mais antiga para a de cima: só a de cima responde ao teclado. */
const openDialogs: HTMLElement[] = [];

export function Modal({ title, onClose, size = "lg", children }: { title: string; onClose: () => void; size?: "md" | "lg" | "xl"; children: ReactNode }) {
  const heading = useId();
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    openDialogs.push(node);
    // Começa no primeiro campo; sem campo, no primeiro botão do rodapé, que é o de voltar.
    if (!node.contains(document.activeElement)) {
      (node.querySelector<HTMLElement>(".modal-body :is(input:not([type=hidden]), select, textarea):not(:disabled)") ??
        node.querySelector<HTMLElement>(".modal-footer button") ?? node.querySelector<HTMLElement>(FOCUSABLE))?.focus();
    }
    return () => void openDialogs.splice(openDialogs.indexOf(node), 1);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const node = dialog.current!;
      if (openDialogs.at(-1) !== node) return;
      if (e.key === "Escape") return onClose();
      if (e.key !== "Tab") return;
      // O Tab dá a volta dentro da janela.
      const items = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((item) => item.offsetParent !== null);
      const edge = e.shiftKey ? items[0] : items.at(-1);
      if (document.activeElement !== edge && node.contains(document.activeElement)) return;
      e.preventDefault();
      (e.shiftKey ? items.at(-1) : items[0])?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div className="green-modal-backdrop green-crm-page">
      <div className={`modal-dialog ${size === "md" ? "" : `modal-${size}`}`}>
        <div className="modal-content" role="dialog" aria-modal="true" aria-labelledby={heading} ref={dialog}>
          <div className="green-handle" aria-hidden="true" />
          <div className="modal-header">
            <h4 className="modal-title fs-5" id={heading}>{title}</h4>
            <button type="button" className="btn btn-default btn-sm" aria-label="Fechar janela" onClick={onClose}><X size={16} /></button>
          </div>
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function FormModal({
  title, onClose, onSubmit, children, submitLabel = "Salvar", size, readOnly = false,
}: {
  title: string;
  onClose: () => void;
  /** Devolver false mantém o formulário aberto (a pessoa desistiu na confirmação). */
  onSubmit: () => Promise<{ message?: string } | void | false>;
  children: ReactNode;
  submitLabel?: string;
  size?: "md" | "lg" | "xl";
  /** Consulta: campos travados e sem botão de gravar. */
  readOnly?: boolean;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await onSubmit();
      if (result === false) return setBusy(false);
      if (result?.message) toast(result.message);
      onClose();
      await queryClient.invalidateQueries();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal title={title} onClose={onClose} size={size}>
      <form onSubmit={submit} noValidate={false}>
        <div className="modal-body">
          {error && <div className="alert alert-danger" role="alert">{error}</div>}
          <fieldset className="row" disabled={readOnly}>{children}</fieldset>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-default" onClick={onClose}>Fechar</button>
          {!readOnly && <button type="submit" className="btn btn-primary" disabled={busy}>{submitLabel}</button>}
        </div>
      </form>
    </Modal>
  );
}

export interface Confirmation {
  title: string;
  label: string;
  /** O que vai acontecer, quando o título não basta. */
  body?: ReactNode;
}

export function useConfirm() {
  const modal = useModal();
  return useCallback(
    ({ title, label, body }: Confirmation) =>
      new Promise<boolean>((resolve) => {
        modal((close) => (
          <Modal title={title} size="md" onClose={() => { close(); resolve(false); }}>
            {body && <div className="modal-body">{body}</div>}
            <div className="modal-footer">
              <button type="button" className="btn btn-default" onClick={() => { close(); resolve(false); }}>Voltar</button>
              <button type="button" className="btn btn-danger" onClick={() => { close(); resolve(true); }}>{label}</button>
            </div>
          </Modal>
        ));
      }),
    [modal],
  );
}

/** Executa uma ação de linha (sem formulário), com confirmação opcional. */
export function useAction() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  return useCallback(
    async (run: () => Promise<{ message?: string } | void>, confirmation?: Confirmation) => {
      if (confirmation && !(await confirm(confirmation))) return false;
      try {
        const result = await run();
        if (result?.message) toast(result.message);
        return true;
      } catch (e) {
        toast((e as Error).message, "danger");
        return false;
      } finally {
        await queryClient.invalidateQueries();
      }
    },
    [queryClient, toast, confirm],
  );
}

// ---- Campos ----

type Values = Record<string, any>;

export function useFields(initial: Values) {
  const [values, setValues] = useState<Values>(initial);
  const set = useCallback((patch: Values) => setValues((v) => ({ ...v, ...patch })), []);
  const bind = (name: string) => ({
    name,
    value: values[name] ?? "",
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => set({ [name]: e.target.value }),
  });
  const check = (name: string) => ({
    name,
    type: "checkbox",
    className: "form-check-input me-1",
    checked: !!Number(values[name] ?? 0),
    onChange: (e: ChangeEvent<HTMLInputElement>) => set({ [name]: e.target.checked ? 1 : 0 }),
  });
  return { values, set, bind, check };
}

export function Field({ label, col = 12, hint, children }: { label: string; col?: number; hint?: string; children: ReactNode }) {
  return (
    <div className={`col-md-${col} mb-3`}>
      <label className="d-block">
        <span className="d-block mb-1">{label}</span>
        {children}
      </label>
      {hint && <small className="text-off">{hint}</small>}
    </div>
  );
}

export function Options({ items, blank = "-" }: { items: { id: string | number; label: string }[]; blank?: string | false }) {
  return (
    <>
      {blank !== false && <option value="">{blank}</option>}
      {items.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
    </>
  );
}

export const entries = (record: Record<string, string>) => Object.entries(record).map(([id, label]) => ({ id, label }));

// ---- Página ----

export function Page({ title, subtitle, actions, children }: { title: ReactNode; subtitle?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="card green-inner-card">
      <header className="green-crm-page-header">
        <div>
          <h1>{title}</h1>
          {subtitle && <div className="text-off green-crm-page-subtitle">{subtitle}</div>}
        </div>
        {actions && <div className="green-crm-title-actions">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

export function Loading<T>({ query, children }: { query: UseQueryResult<T>; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.error) {
    return (
      <div className="alert alert-danger m-3" role="alert">
        {(query.error as Error).message} <button type="button" className="btn btn-link p-0 align-baseline" onClick={() => void query.refetch()}>Tentar novamente</button>
      </div>
    );
  }
  return <div className="p-4 text-off">Carregando…</div>;
}

export const useApi = <T = any,>(path: string, enabled = true) => useQuery<T>({ queryKey: [path], queryFn: () => api<T>(path), enabled });
/** Para formulários: sem cache, para nunca abrir a edição com dados anteriores a uma gravação. */
export const useFresh = <T = any,>(path: string, enabled = true) => useQuery<T>({ queryKey: [path, "form"], queryFn: () => api<T>(path), enabled, gcTime: 0 });

// ---- Campos de consulta ----

export const show = (v: unknown) => (v === null || v === undefined || v === "" ? "-" : String(v));

export function Grid({ items }: { items: [string, ReactNode][] }) {
  return (
    <div className="green-lead-detail-grid">
      {items.map(([label, value]) => (
        <div key={label} className="green-lead-field"><span>{label}</span><strong>{value}</strong></div>
      ))}
    </div>
  );
}

export function SimpleTable({ head, rows, empty }: { head: string[]; rows: { key: number; cells: ReactNode[] }[]; empty: string }) {
  return (
    <div className="table-responsive">
      <table className="table table-bordered green-crm-table green-simple-table">
        <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((row) => <tr key={row.key}>{row.cells.map((cell, i) => <td key={i} data-green-label={head[i]}>{cell}</td>)}</tr>)}
          {!rows.length && <tr><td colSpan={head.length} className="text-center text-off">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

export interface Lookups {
  statuses: any[];
  sources: any[];
  operators: any[];
  plans: any[];
  members: { id: number; name: string }[];
  grades: { id: number; label: string }[];
}
export const useLookups = () => useApi<Lookups>("/lookups");
/** Escolhas novas só oferecem o que está ativo e vigente; o que o registro já usa continua na lista. */
export const offered = (list: any[], current: unknown) => list.filter((i) => i.suggested || i.id === Number(current));

export const Badge = ({ className, children }: { className: string; children: ReactNode }) => <span className={`badge ${className}`}>{children}</span>;
export const StatusBadge = ({ status }: { status: string | null | undefined }) => <Badge className={statusBadge(status)}>{status || "-"}</Badge>;
export const TemperatureBadge = ({ value }: { value: string | null | undefined }) => {
  const info = temperatureInfo(value);
  return <Badge className={info.badge}>{info.label}</Badge>;
};

/** Botão de ação compacto com rótulo acessível. */
export function IconButton({ title, onClick, children, className = "btn-default" }: { title: string; onClick: () => void; children: ReactNode; className?: string }) {
  return (
    <button type="button" className={`btn btn-sm ${className}`} title={title} aria-label={title} onClick={onClick}>
      {children}
    </button>
  );
}

/** "1234.50" → "1.234,50" para preencher campos monetários. */
export const moneyInput = (value: unknown) =>
  value === null || value === undefined || value === ""
    ? ""
    : new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value));

export const dateTimeInput = (value: unknown) => String(value ?? "").replace(" ", "T").slice(0, 16);
