/** Substitui o appTable do legado: busca, ordenação, paginação, atualizar, Excel (CSV) e impressão. */
import { useMemo, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Download, Printer, RefreshCw } from "lucide-react";
import { useAbilities } from "./session";

export interface Column<T> {
  title: string;
  /** Valor textual usado em busca, ordenação e exportação. */
  value?: (row: T) => string | number | null | undefined;
  /** Chave de ordenação quando difere do texto exibido (datas, valores). */
  sort?: (row: T) => string | number | null | undefined;
  cell?: (row: T) => ReactNode;
  className?: string;
}

interface Props<T> {
  columns: Column<T>[];
  rows: T[] | undefined;
  rowKey?: (row: T) => string | number;
  onRefresh?: () => void;
  toolbar?: ReactNode;
  exportName?: string;
  tableClass?: string;
  emptyText?: string;
  error?: Error | null;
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

export function DataTable<T extends Record<string, any>>({ columns, rows, rowKey = (r) => r.id, onRefresh, toolbar, exportName, tableClass = "", emptyText = "Nenhum registro encontrado.", error }: Props<T>) {
  const [search, setSearch] = useState("");
  const [order, setOrder] = useState<{ column: number; direction: 1 | -1 } | null>(null);
  const [size, setSize] = useState(25);
  const [page, setPage] = useState(0);
  const mayExport = useAbilities().exportData;

  const filtered = useMemo(() => {
    let list = rows ?? [];
    const term = fold(search);
    if (term) list = list.filter((row) => columns.some((c) => c.value && fold(c.value(row)).includes(term)));
    if (order) {
      const column = columns[order.column]!;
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

  const pages = Math.max(1, Math.ceil(filtered.length / size));
  const current = Math.min(page, pages - 1);
  const visible = filtered.slice(current * size, current * size + size);

  const exportCsv = () => {
    const exportable = columns.filter((c) => c.value);
    const csv = toCsv([exportable.map((c) => c.title), ...filtered.map((row) => exportable.map((c) => c.value!(row)))]);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" }));
    link.download = `${exportName}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  return (
    <div className="green-datatable">
      {error && <div className="alert alert-danger" role="alert">{error.message}</div>}
      <div className="datatable-tools mb-2">
        {toolbar}
        <input className="form-control search-filter ms-auto" type="search" placeholder="Buscar" aria-label="Buscar na tabela" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} />
        {onRefresh && <button type="button" className="btn btn-default" title="Atualizar" aria-label="Atualizar" onClick={onRefresh}><RefreshCw size={16} /></button>}
        {exportName && (
          <>
            {mayExport && <button type="button" className="btn btn-default" onClick={exportCsv}><Download size={16} /> Excel</button>}
            <button type="button" className="btn btn-default" onClick={() => window.print()}><Printer size={16} /> Imprimir</button>
          </>
        )}
      </div>
      <div className="table-responsive green-table-wrap">
        <table className={`table green-crm-table ${tableClass}`}>
          <thead>
            <tr>
              {columns.map((c, i) => (
                <th key={c.title || i} className={c.className} aria-sort={order?.column === i ? (order.direction === 1 ? "ascending" : "descending") : undefined}>
                  {c.value ? (
                    <button type="button" className="green-sort" onClick={() => setOrder({ column: i, direction: order?.column === i && order.direction === 1 ? -1 : 1 })}>
                      {c.title} {order?.column === i && (order.direction === 1 ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
                    </button>
                  ) : c.title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={rowKey(row)}>
                {columns.map((c, i) => <td key={c.title || i} className={c.className}>{c.cell ? c.cell(row) : c.value?.(row)}</td>)}
              </tr>
            ))}
            {!visible.length && <tr><td colSpan={columns.length} className="text-center text-off">{rows ? emptyText : error ? "-" : "Carregando…"}</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="green-pagination mt-2">
        <span className="text-off">{filtered.length} registro(s)</span>
        <select className="form-select form-select-sm w-auto" aria-label="Registros por página" value={size} onChange={(e) => { setSize(Number(e.target.value)); setPage(0); }}>
          {[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n} por página</option>)}
        </select>
        <button type="button" className="btn btn-default btn-sm" disabled={current === 0} onClick={() => setPage(current - 1)}>Anterior</button>
        <span>{current + 1} / {pages}</span>
        <button type="button" className="btn btn-default btn-sm" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>Próxima</button>
      </div>
    </div>
  );
}
