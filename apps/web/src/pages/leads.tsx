/** lista_leads.php: capa comercial. Busca, filtros, ordenação e páginas vêm do servidor, já no alcance de quem pede. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, CirclePlus, Download, Eye, FileText, Pencil, Printer, RefreshCw, Search, ShoppingCart, Trash2, UserRoundPlus, X } from "lucide-react";
import { formatDate, formatDocument, formatNumber, MONTH_NAMES, TEMPERATURES } from "@green/domain";
import { api, qs } from "../api";
import { rememberedLeadFilters, rememberedLeadList } from "../memory";
import { ColumnChooser, usePreference } from "../preferences";
import { usePanel } from "../panel";
import { useSession } from "../session";
import { toCsv } from "../table";
import { Field, IconButton, Options, Page, StatusBadge, TemperatureBadge, useFields, useLookups, useModal, useToast } from "../ui";
import { ArchiveModal } from "./archive-modal";
import { LeadModal } from "./lead-modals";
import { QuoteModal } from "./quotes";
import { SaleModal } from "./sales";
import { TransferModal } from "./transfer-modal";

/** Filtros sem dado pessoal: ficam no endereço e voltam com ele. */
const URL_FILTERS = ["status_id", "temperature", "source_id", "operator_id", "renewal_month", "lives_qty", "owner_id", "unassigned"] as const;
const SIZES = [25, 50, 100];
const MAX_SELECTION = 500;

/** Os demais (nome, telefone, documento…) não vão para o endereço: ficam só na memória desta aba, por pessoa. */

const money = (v: unknown) => formatNumber(v as string);
const leadLabel = (row: any) => row.client_code || row.lead_code || `LEAD-${row.id}`;

interface Column {
  title: string;
  sort?: string;
  /** Texto da exportação. */
  value: (row: any) => string | number | null | undefined;
  cell?: (row: any) => ReactNode;
  className?: string;
  /** Fica fora do cartão no celular. */
  secondary?: boolean;
}

const COLUMNS: Column[] = [
  { title: "Cod Cliente", sort: "id", value: leadLabel, className: "green-col-code" },
  { title: "Cliente", sort: "client_name", value: (r) => r.client_name, cell: (r) => <Link to={`/green_crm/lead/${r.id}`}>{r.client_name}</Link>, className: "green-col-client" },
  { title: "Responsável", sort: "owner_name", value: (r) => r.owner_name || "Sem responsável", className: "green-col-operator" },
  { title: "Status", sort: "status_title", value: (r) => r.status_title || "Novo", cell: (r) => <StatusBadge status={r.status_title || "Novo"} />, className: "green-col-status" },
  { title: "Temperatura", sort: "temperature", value: (r) => TEMPERATURES[r.temperature as keyof typeof TEMPERATURES]?.label, cell: (r) => <TemperatureBadge value={r.temperature} />, className: "green-col-temperature" },
  { title: "Próximo contato", sort: "next_followup_at", value: (r) => formatDate(r.next_followup_at, true), className: "green-col-plan" },
  { title: "Telefone", value: (r) => r.phone_normalized || r.phone_original, className: "green-col-phone" },
  { title: "Valor proposta", sort: "proposed_value", value: (r) => money(r.proposed_value), className: "text-end green-col-money" },
  { title: "Operadora", value: (r) => r.operator_name, className: "green-col-operator", secondary: true },
  { title: "Plano", value: (r) => r.current_plan_name, className: "green-col-plan", secondary: true },
  { title: "Vidas", value: (r) => r.lives_qty, className: "text-center green-col-small", secondary: true },
  { title: "Valor pago", sort: "current_paid_value", value: (r) => money(r.current_paid_value), className: "text-end green-col-money", secondary: true },
  { title: "Reajuste", sort: "renewal_month", value: (r) => r.renewal_month, className: "text-center green-col-small", secondary: true },
  { title: "Email", value: (r) => r.email, className: "green-col-email", secondary: true },
  { title: "CPF/CNPJ", value: (r) => formatDocument(r.document_number, r.document_type), secondary: true },
  { title: "Região", value: (r) => r.region, className: "green-col-region", secondary: true },
  { title: "Hospital", value: (r) => r.preferred_hospital_text, className: "green-col-hospital", secondary: true },
];

const TEXT_LABELS: Record<string, string> = {
  search: "Busca", client_code: "Cod Cliente", client_name: "Nome", document_number: "CPF/CNPJ", phone: "Telefone", email: "Email", plan: "Plano", ages: "Idades",
  current_paid_min: "Valor pago a partir de", current_paid_max: "Valor pago até", proposed_min: "Proposta a partir de", proposed_max: "Proposta até",
  region: "Região", hospital: "Hospital de preferência", notes: "Observações",
};

interface LeadPage { data: any[]; total: number; next_cursor: string | null; limit: number; sort: string; dir: "asc" | "desc" }

const clean = (values: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v ?? "").trim()]).filter(([, v]) => v !== "")) as Record<string, string>;

export function LeadsPage() {
  const modal = useModal();
  const toast = useToast();
  const { me } = useSession();
  const may = me.abilities;
  const lookups = useLookups();
  const [params, setParams] = useSearchParams();

  const chosen = clean(Object.fromEntries(URL_FILTERS.map((k) => [k, params.get(k)])));
  const sort = params.get("sort") ?? "id";
  const dir = params.get("dir") === "asc" ? "asc" : "desc";
  // O tamanho vem do endereço; sem ele, da preferência da pessoa.
  const [preferred, setPreferred] = usePreference("clientes.tamanho", 25);
  const limit = SIZES.includes(Number(params.get("limit"))) ? Number(params.get("limit")) : SIZES.includes(preferred) ? preferred : 25;
  const [hidden, setHidden] = usePreference<string[]>("clientes.colunas", []);
  const optional = COLUMNS.slice(2).map((c) => c.title); // código e cliente identificam a linha
  const columns = COLUMNS.filter((c) => !(optional.includes(c.title) && hidden.includes(c.title)));

  const panel = usePanel();
  // Quem chega pelo painel vê a população do cartão, sem os filtros lembrados da visita anterior.
  const [texts, setTexts] = useState<Record<string, string>>(() => (panel.active ? {} : (rememberedLeadFilters.get(me.user.id) ?? {})));
  const [term, setTerm] = useState(texts.search ?? "");
  const form = useFields({ ...texts, ...chosen });

  const applyTexts = (next: Record<string, string>) => {
    rememberedLeadFilters.set(me.user.id, next);
    setTexts(next);
  };
  const applyUrl = (changes: Record<string, string>) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      return next;
    }, { replace: true });

  // A busca espera a pessoa parar de digitar.
  useEffect(() => {
    const value = term.trim();
    if (value === (texts.search ?? "")) return;
    const timer = setTimeout(() => applyTexts(clean({ ...texts, search: value })), 300);
    return () => clearTimeout(timer);
    // applyTexts só grava o estado e a memória; o efeito segue o que foi digitado.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [term, texts]);

  const filters: Record<string, string> = { ...texts, ...chosen };
  const query_filters = { ...filters, ...panel.filters };
  // Trocar filtro ou ordenação volta à primeira página.
  const signature = JSON.stringify([query_filters, sort, dir, limit]);
  const [trail, setTrail] = useState<{ signature: string; cursors: string[] }>(() => rememberedLeadList.get(me.user.id) ?? { signature, cursors: [] });
  const cursors = trail.signature === signature ? trail.cursors : [];
  const { search: query } = useLocation();
  const scroll = useRef(rememberedLeadList.get(me.user.id)?.scroll ?? 0);
  const remember = (position: number) => rememberedLeadList.set(me.user.id, { search: query, signature, cursors, scroll: position });
  useEffect(() => {
    remember(scroll.current);
  });
  const path = `/leads${qs({ ...query_filters, sort, dir, limit, cursor: cursors.at(-1) })}`;
  const list = useQuery<LeadPage>({ queryKey: [path], queryFn: () => api<LeadPage>(path), placeholderData: keepPreviousData });
  const rows = list.data?.data ?? [];
  const total = list.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / limit));
  // A rolagem só volta depois que as linhas existem.
  const loaded = rows.length > 0;
  useEffect(() => {
    if (loaded && scroll.current) window.scrollTo(0, scroll.current);
  }, [loaded]);

  // A seleção atravessa as páginas; muda o filtro, começa de novo.
  const picked = JSON.stringify(query_filters);
  const [selection, setSelection] = useState<{ filters: string; ids: number[] }>({ filters: picked, ids: [] });
  const selected = selection.filters === picked ? selection.ids : [];
  const choose = (ids: number[], on: boolean) => {
    const next = on ? [...new Set([...selected, ...ids])] : selected.filter((id) => !ids.includes(id));
    if (next.length > MAX_SELECTION) return toast(`Selecione no máximo ${MAX_SELECTION} por vez.`, "danger");
    setSelection({ filters: picked, ids: next });
  };
  const pageSelected = rows.length > 0 && rows.every((r) => selected.includes(r.id));

  const orderBy = (key: string) => applyUrl({ sort: key === "id" ? "" : key, dir: sort === key && dir === "asc" ? "desc" : "asc" });

  const named = (items: any[] | undefined) => (items ?? []).map((i) => ({ id: i.id, label: i.name ?? i.title }));
  const choices: Record<string, { label: string; items: { id: string | number; label: string }[] }> = {
    status_id: { label: "Status", items: named(lookups.data?.statuses) },
    temperature: { label: "Temperatura", items: Object.entries(TEMPERATURES).map(([id, t]) => ({ id, label: t.label })) },
    source_id: { label: "Origem", items: named(lookups.data?.sources) },
    operator_id: { label: "Operadora", items: named(lookups.data?.operators) },
    renewal_month: { label: "Mês de reajuste", items: MONTH_NAMES.slice(1).map((label, i) => ({ id: i + 1, label })) },
    owner_id: { label: "Responsável", items: named(lookups.data?.members) },
  };

  const chips = Object.entries(filters)
    .filter(([key]) => key !== "unassigned")
    .map(([key, value]) => {
      const choice = choices[key];
      const shown = choice ? (choice.items.find((i) => String(i.id) === value)?.label ?? value) : value;
      return { key, text: `${choice?.label ?? TEXT_LABELS[key] ?? (key === "lives_qty" ? "Qtd de vidas" : key)}: ${shown}` };
    });
  const remove = (key: string) => {
    form.set({ [key]: "" });
    if ((URL_FILTERS as readonly string[]).includes(key)) return applyUrl({ [key]: "" });
    if (key === "search") setTerm("");
    applyTexts(Object.fromEntries(Object.entries(texts).filter(([k]) => k !== key)));
  };
  const clear = () => {
    form.set(Object.fromEntries(Object.keys(form.values).map((k) => [k, ""])));
    setTerm("");
    applyTexts({});
    applyUrl(Object.fromEntries(URL_FILTERS.map((k) => [k, ""])));
  };

  const exportCsv = async (only?: number[]) => {
    try {
      const all = await api<{ data: any[] }>(`/leads/export${qs(only ? { ids: only.join(",") } : query_filters)}`);
      const csv = toCsv([COLUMNS.map((c) => c.title), ...all.data.map((row) => COLUMNS.map((c) => c.value(row)))]);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" }));
      link.download = "leads.csv";
      link.click();
      URL.revokeObjectURL(link.href);
    } catch (e) {
      toast((e as Error).message, "danger");
    }
  };

  const actions = (r: any) => (
    <div className="green-crm-action-group">
      <Link className="btn btn-default btn-sm" title="Abrir ficha" aria-label="Abrir ficha" to={`/green_crm/lead/${r.id}`} onClick={() => remember((scroll.current = window.scrollY))}><Eye size={16} /></Link>
      {may.transferLeads && !r.owner_id && <IconButton title="Distribuir" onClick={() => modal((close) => <TransferModal leadId={r.id} onClose={close} />)}><UserRoundPlus size={16} /></IconButton>}
      {may.manageLeads && <IconButton title="Editar lead" onClick={() => modal((close) => <LeadModal id={r.id} onClose={close} />)}><Pencil size={16} /></IconButton>}
      {may.manageSales && <IconButton title="Criar cotação" onClick={() => modal((close) => <QuoteModal leadId={r.id} onClose={close} />)}><FileText size={16} /></IconButton>}
      {may.manageSales && r.status_title !== "Vendido" && (
        <IconButton title="Converter em venda" onClick={() => modal((close) => <SaleModal leadId={r.id} onClose={close} />)}><ShoppingCart size={16} /></IconButton>
      )}
      {may.manageLeads && <IconButton title="Excluir" onClick={() => modal((close) => <ArchiveModal leadId={r.id} onClose={close} />)}><Trash2 size={16} /></IconButton>}
    </div>
  );

  const text = (label: string, name: string, type = "text") => (
    <Field label={label} col={3}><input className="form-control" type={type} {...form.bind(name)} /></Field>
  );
  const select = (name: string) => (
    <Field label={choices[name]!.label} col={3}><select className="form-select" {...form.bind(name)}><Options items={choices[name]!.items} blank={choices[name]!.label} /></select></Field>
  );

  return (
    <Page
      title="Clientes / Capa comercial"
      subtitle="Sua carteira, com os dados principais de cada cliente."
      actions={may.manageLeads && <button type="button" className="btn btn-primary" onClick={() => modal((close) => <LeadModal onClose={close} />)}><CirclePlus size={16} /> Novo cliente</button>}
    >
      <div className="green-crm-content-panel">
        {panel.banner}
        <div className="datatable-tools mb-2">
          <input className="form-control search-filter" type="search" placeholder="Nome, telefone, e-mail ou código" aria-label="Buscar clientes" value={term} onChange={(e) => setTerm(e.target.value)} />
          {may.transferLeads && (
            <button type="button" className="green-chip" aria-pressed={!!chosen.unassigned} onClick={() => applyUrl({ unassigned: chosen.unassigned ? "" : "1" })}>Sem responsável</button>
          )}
          <select className="form-select w-auto ms-auto" aria-label="Ordenar por" value={`${sort}:${dir}`} onChange={(e) => { const [by, way] = e.target.value.split(":"); applyUrl({ sort: by === "id" ? "" : by!, dir: way! }); }}>
            {COLUMNS.filter((c) => c.sort).flatMap((c) => [
              <option key={`${c.sort}:asc`} value={`${c.sort}:asc`}>{c.sort === "id" ? "Mais antigos" : `${c.title} (crescente)`}</option>,
              <option key={`${c.sort}:desc`} value={`${c.sort}:desc`}>{c.sort === "id" ? "Mais recentes" : `${c.title} (decrescente)`}</option>,
            ])}
          </select>
          <button type="button" className="btn btn-default" title="Atualizar" aria-label="Atualizar" onClick={() => list.refetch()}><RefreshCw size={16} /></button>
          <ColumnChooser titles={optional} hidden={hidden} onChange={setHidden} />
          {may.exportData && <button type="button" className="btn btn-default" onClick={() => exportCsv()}><Download size={16} /> Excel</button>}
          <button type="button" className="btn btn-default" onClick={() => window.print()}><Printer size={16} /> Imprimir</button>
        </div>
        <details className="green-crm-section-panel">
          <summary>Filtros da capa</summary>
          <form
            className="row mt-3"
            onSubmit={(e) => {
              e.preventDefault();
              const values = clean(form.values);
              // A busca geral é a mesma caixa do topo.
              applyTexts(clean({ ...Object.fromEntries(Object.entries(values).filter(([k]) => k !== "search" && !(URL_FILTERS as readonly string[]).includes(k))), search: term }));
              applyUrl(Object.fromEntries(URL_FILTERS.map((k) => [k, k === "unassigned" ? (chosen.unassigned ?? "") : (values[k] ?? "")])));
            }}
          >
            {text("Cod Cliente", "client_code")}
            {text("Nome", "client_name")}
            {text("CPF/CNPJ", "document_number")}
            {text("Telefone", "phone")}
            {text("Email", "email")}
            {select("status_id")}
            {select("temperature")}
            {select("source_id")}
            {select("operator_id")}
            {select("owner_id")}
            {text("Plano", "plan")}
            {text("Qtd de vidas", "lives_qty", "number")}
            {text("Idades", "ages")}
            {select("renewal_month")}
            {text("Valor pago (min)", "current_paid_min")}
            {text("Valor pago (max)", "current_paid_max")}
            {text("Valor proposta (min)", "proposed_min")}
            {text("Valor proposta (max)", "proposed_max")}
            {text("Região", "region")}
            {text("Hospital de preferência", "hospital")}
            {text("Observações", "notes")}
            <Field label="Busca geral" col={3}><input className="form-control" value={term} onChange={(e) => setTerm(e.target.value)} /></Field>
            <div className="green-crm-filter-actions">
              <button type="submit" className="btn btn-default"><Search size={16} /> Aplicar filtros</button>
              <button type="button" className="btn btn-default" onClick={clear}>Limpar</button>
            </div>
          </form>
        </details>
        {!!chips.length && (
          <div className="green-chip-row" aria-label="Filtros aplicados">
            {chips.map((chip) => (
              <button key={chip.key} type="button" className="green-chip" title={`Remover filtro ${chip.text}`} onClick={() => remove(chip.key)}>{chip.text} <X size={14} aria-hidden /></button>
            ))}
          </div>
        )}
        {!!selected.length && (
          <div className="green-selection" role="status">
            <strong>{selected.length} selecionado(s)</strong>
            <button type="button" className="btn btn-default btn-sm" onClick={() => exportCsv(selected)}><Download size={14} /> Exportar selecionados</button>
            <button type="button" className="btn btn-default btn-sm" onClick={() => setSelection({ filters: picked, ids: [] })}>Limpar seleção</button>
          </div>
        )}
        {list.error && <div className="alert alert-danger" role="alert">{(list.error as Error).message}</div>}
        <div className="table-responsive green-table-wrap">
          <table className="table green-crm-table green-simple-table green-table-leads" aria-busy={list.isFetching}>
            <thead>
              <tr>
                {may.exportData && (
                  <th className="green-col-check"><input type="checkbox" aria-label="Selecionar esta página" checked={pageSelected} disabled={!rows.length} onChange={(e) => choose(rows.map((r) => r.id), e.target.checked)} /></th>
                )}
                {columns.map((c) => (
                  <th key={c.title} className={c.className} aria-sort={c.sort === sort ? (dir === "asc" ? "ascending" : "descending") : undefined}>
                    {c.sort ? (
                      <button type="button" className="green-sort" onClick={() => orderBy(c.sort!)}>
                        {c.title} {c.sort === sort && (dir === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
                      </button>
                    ) : c.title}
                  </th>
                ))}
                <th className="option">Ações</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  {may.exportData && (
                    <td data-green-label="Selecionar" className="green-col-check">
                      <input type="checkbox" aria-label={`Selecionar ${row.client_name}`} checked={selected.includes(row.id)} onChange={(e) => choose([row.id], e.target.checked)} />
                    </td>
                  )}
                  {columns.map((c) => (
                    <td key={c.title} data-green-label={c.title} className={[c.className, c.secondary && "green-card-secondary"].filter(Boolean).join(" ") || undefined}>
                      {c.cell ? c.cell(row) : c.value(row)}
                    </td>
                  ))}
                  <td data-green-label="Ações" className="option">{actions(row)}</td>
                </tr>
              ))}
              {!rows.length && (
                <tr>
                  <td colSpan={columns.length + (may.exportData ? 2 : 1)} className="text-center text-off">
                    {!list.data ? (list.error ? "-" : "Carregando…") : Object.keys(filters).length ? "Nenhum cliente com esses filtros." : "Nenhum cliente na sua carteira."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="green-pagination mt-2">
          <span className="text-off" data-testid="lead-total">{list.data ? `${total} cliente(s)` : ""}</span>
          <select className="form-select form-select-sm w-auto" aria-label="Registros por página" value={limit} onChange={(e) => { setPreferred(Number(e.target.value)); applyUrl({ limit: "" }); }}>
            {SIZES.map((n) => <option key={n} value={n}>{n} por página</option>)}
          </select>
          <button type="button" className="btn btn-default btn-sm" disabled={!cursors.length} onClick={() => setTrail({ signature, cursors: cursors.slice(0, -1) })}>Anterior</button>
          <span>Página {cursors.length + 1} de {pages}</span>
          <button
            type="button"
            className="btn btn-default btn-sm"
            disabled={!list.data?.next_cursor || list.isPlaceholderData}
            onClick={() => setTrail({ signature, cursors: [...cursors, list.data!.next_cursor!] })}
          >Próxima</button>
        </div>
      </div>
    </Page>
  );
}
