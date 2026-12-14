/** Substitui o appTable do legado: busca, ordenação, paginação, atualizar, Excel (CSV) e impressão. */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Download, Printer, RefreshCw } from "lucide-react";
import { api, qs } from "./api";
import { ColumnChooser, usePreference } from "./preferences";
import { useAbilities } from "./session";
import { useToast } from "./ui";

export interface Column<T> {
  title: string;
  /** Valor textual usado em busca, ordenação e exportação. */
  value?: (row: T) => string | number | null | undefined;
  /** Chave de ordenação quando difere do texto exibido (datas, valores). */
  sort?: (row: T) => string | number | null | undefined;
  /** Nome da coluna no servidor: nas listas paginadas, é o que a torna ordenável. */
  field?: string;
  cell?: (row: T) => ReactNode;
  className?: string;
}

const SIZES = [10, 25, 50, 100];
const SEARCH_DELAY = 300;

interface ListPage<T> { data: T[]; total: number; page: number; page_size: number }
type Order = { key: string; direction: 1 | -1 } | null;

/**
 * Lista paginada no servidor: busca, ordem e página vão na consulta. Mudar filtro, busca, ordem ou tamanho
 * volta à primeira página. Nada disso vai para a URL da tela.
 */
export function useServerList<T = any, Extra = object>(path: string, filters: Record<string, unknown> = {}, name?: string) {
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [order, setOrder] = useState<Order>(null);
  const [size, setSize] = usePreference(name && `${name}.tamanho`, 25);
  const [position, setPosition] = useState({ page: 1, slice: "" });
  useEffect(() => {
    const timer = setTimeout(() => setTerm(search.trim()), SEARCH_DELAY);
    return () => clearTimeout(timer);
  }, [search]);

  const params = { ...filters, busca: term, ordem: order?.key, dir: order ? (order.direction === 1 ? "asc" : "desc") : undefined };
  const slice = qs({ ...params, tamanho: size });
  const page = position.slice === slice ? position.page : 1;
  const url = `${path}${qs({ ...params, tamanho: size, pagina: page })}`;
  const query = useQuery<ListPage<T> & Extra>({ queryKey: [url], queryFn: () => api(url), placeholderData: keepPreviousData });

  return {
    name, query, search, setSearch, order, setOrder, size, setSize,
    /** Digitado e ainda não consultado. */
    pending: search.trim() !== term,
    setPage: (next: number) => setPosition({ page: next, slice }),
    /** O mesmo recorte e a mesma ordem, inteiro: o servidor confere a permissão e registra. */
    exportAll: () => api<{ data: T[] }>(`${path}${qs({ ...params, exportar: 1 })}`),
  };
}

export type ServerList<T> = ReturnType<typeof useServerList<T>>;

interface CommonProps<T> {
  columns: Column<T>[];
  /** Nome da tabela nas preferências: com ele, a pessoa escolhe as colunas. */
  name?: string;
  rowKey?: (row: T) => string | number;
  onRefresh?: () => void;
  toolbar?: ReactNode;
  exportName?: string;
  tableClass?: string;
  emptyText?: string;
}

interface ClientProps<T> extends CommonProps<T> {
  rows: T[] | undefined;
  error?: Error | null;
}

interface ServerProps<T> extends CommonProps<T> {
  server: ServerList<T>;
}

const fold = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function toCsv(lines: (string | number | null | undefined)[][]): string {
  return lines
    .map((line) =>
      line
        .map((value) => {
          let text = String(value ?? "");
          // Evita que o Excel interprete conteúdo como fórmula.
          if (/^[=+\-@\t\r]/.test(text) && !/^-?[\d.,]+$/.test(text)) text = `'${text}`;
          return `"${text.replace(/"/g, '""')}"`;
        })
        .join(";"),
    )
    .join("\r\n");
}

function download<T>(columns: Column<T>[], rows: T[], name: string) {
  const exportable = columns.filter((c) => c.value);
  const csv = toCsv([exportable.map((c) => c.title), ...rows.map((row) => exportable.map((c) => c.value!(row)))]);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" }));
  link.download = `${name}.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
}

interface ViewProps<T> extends CommonProps<T> {
  rows: T[] | undefined;
  error: Error | null | undefined;
  total: number;
  search: string;
  onSearch: (value: string) => void;
  sortKey: (column: Column<T>, index: number) => string | null;
  order: Order;
  onOrder: (order: Order) => void;
  size: number;
  onSize: (size: number) => void;
  page: number;
  onPage: (page: number) => void;
  onExport: () => void;
  exporting?: boolean;
  /** Ainda mostrando o recorte anterior. */
  busy?: boolean;
}

function TableView<T extends Record<string, any>>({
  columns: all, name, rows, rowKey = (r: T) => r.id, onRefresh, toolbar, exportName, tableClass = "", emptyText = "Nenhum registro encontrado.", error,
  total, search, onSearch, sortKey, order, onOrder, size, onSize, page, onPage, onExport, exporting, busy = false,
}: ViewProps<T>) {
  const mayExport = useAbilities().exportData;
  const [hidden, setHidden] = usePreference<string[]>(name && `${name}.colunas`, []);
  // A primeira coluna identifica o registro e a de ações não tem valor: as duas ficam sempre.
  const optional = all.filter((c, i) => i > 0 && c.value).map((c) => c.title);
  const columns = all.filter((c) => !(optional.includes(c.title) && hidden.includes(c.title)));
  // No celular as linhas viram cartões sem cabeçalho: a ordenação passa para uma lista.
  const sortable = columns.flatMap((c, i) => {
    const key = sortKey(c, i);
    return key === null ? [] : [{ key, title: c.title }];
  });
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <div className="green-datatable">
      {error && <div className="alert alert-danger" role="alert">{error.message}</div>}
      <div className="datatable-tools mb-2">
        {toolbar}
        <input className="form-control search-filter ms-auto" type="search" placeholder="Buscar" aria-label="Buscar na tabela" value={search} onChange={(e) => onSearch(e.target.value)} />
        {!!sortable.length && (
          <select
            className="form-select green-card-sort"
            aria-label="Ordenar"
            value={order ? `${order.key}:${order.direction}` : ""}
            onChange={(e) => {
              const [key, direction] = e.target.value.split(":");
              onOrder(key ? { key, direction: direction === "-1" ? -1 : 1 } : null);
            }}
          >
            <option value="">Ordem padrão</option>
            {sortable.flatMap(({ key, title }) => [
              <option key={`${key}:1`} value={`${key}:1`}>{title} ↑</option>,
              <option key={`${key}:-1`} value={`${key}:-1`}>{title} ↓</option>,
            ])}
          </select>
        )}
        {name && <ColumnChooser titles={optional} hidden={hidden} onChange={setHidden} />}
        {onRefresh && <button type="button" className="btn btn-default" title="Atualizar" aria-label="Atualizar" onClick={onRefresh}><RefreshCw size={16} /></button>}
        {exportName && (
          <>
            {mayExport && <button type="button" className="btn btn-default" disabled={exporting} onClick={onExport}><Download size={16} /> Excel</button>}
            <button type="button" className="btn btn-default" onClick={() => window.print()}><Printer size={16} /> Imprimir</button>
          </>
        )}
      </div>
      <div className="table-responsive green-table-wrap" aria-busy={busy}>
        <table className={`table green-crm-table green-card-table ${tableClass}`}>
          <thead>
            <tr>
              {columns.map((c, i) => {
                const key = sortKey(c, i);
                const active = key !== null && order?.key === key;
                return (
                  <th key={c.title || i} className={c.className} aria-sort={active ? (order.direction === 1 ? "ascending" : "descending") : undefined}>
                    {key !== null ? (
                      <button type="button" className="green-sort" onClick={() => onOrder({ key, direction: active && order.direction === 1 ? -1 : 1 })}>
                        {c.title} {active && (order.direction === 1 ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
                      </button>
                    ) : c.title}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {(rows ?? []).map((row) => (
              <tr key={rowKey(row)}>
                {columns.map((c, i) => {
                  const content = c.cell ? c.cell(row) : c.value?.(row);
                  // No cartão do celular o valor é um item só, mesmo quando vem em vários pedaços.
                  return <td key={c.title || i} data-green-label={c.title} className={c.className}>{c.className?.includes("option") ? content : <div>{content}</div>}</td>;
                })}
              </tr>
            ))}
            {!rows?.length && <tr><td colSpan={columns.length} className="text-center text-off">{rows ? emptyText : error ? "-" : "Carregando…"}</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="green-pagination mt-2">
        <span className="text-off">{total} registro(s)</span>
        <select className="form-select form-select-sm w-auto" aria-label="Registros por página" value={size} onChange={(e) => onSize(Number(e.target.value))}>
          {SIZES.map((n) => <option key={n} value={n}>{n} por página</option>)}
        </select>
        <button type="button" className="btn btn-default btn-sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Anterior</button>
        <span>{page} / {pages}</span>
        <button type="button" className="btn btn-default btn-sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Próxima</button>
      </div>
    </div>
  );
}

/** Conjuntos pequenos, que já chegam inteiros (cadastros): tudo acontece no navegador. */
function ClientTable<T extends Record<string, any>>({ rows, error, ...props }: ClientProps<T>) {
  const { columns, exportName } = props;
  const [search, setSearch] = useState("");
  const [order, setOrder] = useState<Order>(null);
  const [size, setSize] = usePreference(props.name && `${props.name}.tamanho`, 25);
  const [page, setPage] = useState(1);

  const filtered = useMemo(() => {
    let list = rows ?? [];
    const term = fold(search);
    if (term) list = list.filter((row) => columns.some((c) => c.value && fold(c.value(row)).includes(term)));
    if (order) {
      const column = columns[Number(order.key)]!;
      const key = column.sort ?? column.value!;
      list = [...list].sort((a, b) => {
        const x = key(a) ?? "";
        const y = key(b) ?? "";
        const result = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "pt-BR", { numeric: true });
        return result * order.direction;
      });
    }
    return list;
  }, [rows, search, order, columns]);

  const current = Math.min(page, Math.max(1, Math.ceil(filtered.length / size)));
  return (
    <TableView
      {...props}
      rows={rows && filtered.slice((current - 1) * size, current * size)}
      error={error}
      total={filtered.length}
      search={search}
      onSearch={(value) => { setSearch(value); setPage(1); }}
      sortKey={(c) => (c.value ? String(columns.indexOf(c)) : null)}
      order={order}
      onOrder={setOrder}
      size={size}
      onSize={(value) => { setSize(value); setPage(1); }}
      page={current}
      onPage={setPage}
      onExport={() => download(columns, filtered, exportName!)}
    />
  );
}

function ServerTable<T extends Record<string, any>>({ server, ...props }: ServerProps<T>) {
  const { query } = server;
  const toast = useToast();
  const [exporting, setExporting] = useState(false);
  const exportCsv = async () => {
    setExporting(true);
    try {
      download(props.columns, (await server.exportAll()).data, props.exportName!);
    } catch (e) {
      toast((e as Error).message, "danger");
    } finally {
      setExporting(false);
    }
  };
  return (
    <TableView
      {...props}
      name={server.name}
      rows={query.data?.data}
      error={query.error}
      total={query.data?.total ?? 0}
      search={server.search}
      onSearch={server.setSearch}
      sortKey={(c) => c.field ?? null}
      order={server.order}
      onOrder={server.setOrder}
      size={server.size}
      onSize={server.setSize}
      page={query.data?.page ?? 1}
      onPage={server.setPage}
      onExport={exportCsv}
      exporting={exporting}
      busy={query.isPlaceholderData || server.pending}
      onRefresh={() => { void query.refetch(); props.onRefresh?.(); }}
    />
  );
}

export function DataTable<T extends Record<string, any>>(props: ClientProps<T> | ServerProps<T>) {
  return "server" in props ? <ServerTable {...props} /> : <ClientTable {...props} />;
}
