/** Planilhas sintéticas no formato "CRM Vendidos" (colunas A–AI). */
import { createRequire } from "node:module";

// xlsx é dependência de @green/db; os testes a resolvem a partir desse pacote.
const XLSX = createRequire(new URL("../../packages/db/package.json", import.meta.url))("xlsx") as typeof import("../../packages/db/node_modules/xlsx");

export const HEADER = [
  "CLIENTE", "CPF/CNPJ", "DATA VENDA", "OPERADORA", "PLANO", "VALOR VENDA", "IMPLANTACAO", "FIDELIDADE", "COMISSAO TOTAL", "BONUS",
  ...["JANEIRO", "FEVEREIRO", "MARCO", "ABRIL", "MAIO", "JUNHO", "JULHO", "AGOSTO", "SETEMBRO", "OUTUBRO", "NOVEMBRO", "DEZEMBRO"].flatMap((m) => [`${m} %`, m]),
  "TOTAL",
];

export interface SheetRow {
  client?: string;
  document?: string;
  saleDate?: string;
  operator?: string;
  plan?: string;
  value?: string | number;
  implantation?: string;
  fidelity?: string;
  total?: string | number;
  bonus?: string | number;
  /** mês (1–12) → [percentual, valor] */
  months?: Record<number, [string | number, string | number]>;
  legacyTotal?: string | number;
}

export function sheetRow(row: SheetRow): (string | number)[] {
  const cells: (string | number)[] = [
    row.client ?? "", row.document ?? "", row.saleDate ?? "", row.operator ?? "", row.plan ?? "", row.value ?? "",
    row.implantation ?? "", row.fidelity ?? "", row.total ?? "", row.bonus ?? "",
  ];
  for (let month = 1; month <= 12; month++) cells.push(...(row.months?.[month] ?? ["", ""]));
  cells.push(row.legacyTotal ?? "");
  return cells;
}

export function workbook(sheets: Record<string, (string | number | Date | null)[][]>, type: "xlsx" | "xls"): Buffer {
  const book = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows, { cellDates: false }), name);
  return XLSX.write(book, { type: "buffer", bookType: type === "xls" ? "biff8" : "xlsx" }) as Buffer;
}

export const csv = (rows: (string | number)[][]) =>
  Buffer.from(rows.map((r) => r.map((v) => (/[;"\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v))).join(";")).join("\r\n"), "utf8");

export function multipart(fileName: string, content: Buffer) {
  const boundary = "----green-teste";
  return {
    payload: Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      content,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}
