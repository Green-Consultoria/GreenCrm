/**
 * Porte de referencia/plugins/Green_crm/Helpers/green_helper.php.
 * As peculiaridades do PHP (ex.: strtoupper apenas ASCII) são preservadas de propósito,
 * porque o resultado é gravado no banco e usado em comparações.
 */

export function digits(value: unknown): string {
  return String(value ?? "").replace(/\D+/g, "");
}

export function normalizePhone(value: unknown): string | null {
  const d = digits(value);
  if (!d) return null;
  if (d.startsWith("55") && (d.length === 12 || d.length === 13)) return d;
  if (d.length === 10 || d.length === 11) return `55${d}`;
  return d;
}

export type DocumentType = "CPF" | "CNPJ" | "NAO_INFORMADO";

export function normalizeDocument(value: unknown): { documentType: DocumentType; documentNumber: string } {
  const d = digits(value);
  const documentType: DocumentType = d.length === 11 ? "CPF" : d.length === 14 ? "CNPJ" : "NAO_INFORMADO";
  return { documentType, documentNumber: d };
}

export function formatDocument(value: unknown, type: string | null = null): string {
  const d = digits(value);
  if (d === "") return "-";
  const isCpf = type === "CPF" || (type === null && d.length === 11);
  const isCnpj = type === "CNPJ" || (type === null && d.length === 14);
  if (isCpf && d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  if (isCnpj && d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
  return d;
}

// Aproximação do FILTER_VALIDATE_EMAIL do PHP (sem domínio sem ponto, sem pontos duplicados).
const EMAIL = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

export function normalizeEmail(value: unknown): string | null {
  const email = String(value ?? "").trim().toLowerCase();
  return email.length <= 320 && EMAIL.test(email) ? email : null;
}

/** green_money_to_float: devolve o valor como texto decimal (sem perda), ou null. */
export function parseMoney(value: unknown): string | null {
  let v = String(value ?? "").trim();
  if (v === "") return null;
  v = v.replaceAll("R$", "").replaceAll(" ", "");
  const comma = v.includes(",");
  const dot = v.includes(".");
  if (comma && dot) v = v.replaceAll(".", "").replaceAll(",", ".");
  else if (comma) v = v.replaceAll(",", ".");
  return isNumericString(v) ? v : null;
}

export function isNumericString(v: string): boolean {
  return /^\s*[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(v);
}

const pad = (n: number, size = 2) => String(n).padStart(size, "0");

function isoFromParts(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  // Como o mktime/strtotime do PHP, 31/02 transborda para março.
  const dt = new Date(Date.UTC(year, month - 1, day));
  return `${pad(dt.getUTCFullYear(), 4)}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/** Converte serial do Excel (base 1900) em AAAA-MM-DD. */
export function excelSerialToDate(serial: number): string {
  return new Date((Math.trunc(serial) - 25569) * 86_400_000).toISOString().slice(0, 10);
}

/** green_date_value: aceita serial Excel, AAAA-MM-DD, d/m/AAAA e formatos ISO/traço. */
export function parseDate(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const raw = String(value).trim();
  if (isNumericString(raw)) {
    const serial = Math.trunc(Number(raw));
    if (serial > 20000 && serial < 90000) return excelSerialToDate(serial);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  let m = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[3]}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`;
  m = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})([ T].*)?$/);
  if (m) return isoFromParts(Number(m[1]), Number(m[2]), Number(m[3]));
  m = raw.match(/^(\d{1,2})[-.](\d{1,2})[-.](\d{4})$/);
  if (m) return isoFromParts(Number(m[3]), Number(m[2]), Number(m[1]));
  return null;
}

/** date_value de Green_leads: igual a parseDate, preservando data e hora de datetime-local. */
export function parseDateTimeInput(value: unknown): string | null {
  const raw = String(value ?? "").trim();
  if (raw === "") return null;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) return `${raw.replace("T", " ")}:00`;
  return parseDate(raw);
}

/** Green_tasks::_datetime: somente data vira 09:00. */
export function parseTaskDue(value: unknown): string | null {
  const raw = String(value ?? "").trim();
  if (raw === "") return null;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) return `${raw.replace("T", " ")}:00`;
  const date = parseDate(raw);
  return date ? `${date} 09:00:00` : null;
}

/** strtoupper do PHP: converte somente a-z. */
function upperAscii(value: string): string {
  return value.replace(/[a-z]+/g, (s) => s.toUpperCase());
}

const TRANSLIT: Record<string, string> = { "ß": "ss", "Æ": "AE", "æ": "ae", "Ø": "O", "ø": "o", "Ð": "D", "ð": "d", "´": "'", "’": "'", "‘": "'", "“": '"', "”": '"', "–": "-", "—": "-", "ª": "a", "º": "o" };

/** green_ascii_key: maiúsculas, sem acentos, espaços colapsados. */
export function asciiKey(value: unknown): string {
  const stripped = upperAscii(String(value ?? "").trim())
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[ßÆæØøÐð´’‘“”–—ªº]/g, (c) => TRANSLIT[c] ?? c);
  // iconv//TRANSLIT também translitera minúsculas acentuadas, que o strtoupper ASCII deixou como estavam.
  return upperAscii(stripped).replace(/\s+/g, " ").trim();
}

const SULAMERICA = "SULAMÉRICA";
const OPERATOR_ALIASES: Record<string, string> = {
  AML: "AMIL",
  AMIL: "AMIL",
  SULAMERICA,
  "SUL AMERICA": SULAMERICA,
  "SULAMERICA SAUDE": SULAMERICA,
  "SUL AMERICA SAUDE": SULAMERICA,
  PORTO: "PORTO SEGURO",
  PORTOSEG: "PORTO SEGURO",
  "PORTO SEGURO": "PORTO SEGURO",
  BRADESCO: "BRADESCO",
  ALICE: "ALICE",
  "MEDSENIOR PF": "MEDSENIOR PF",
};

export function normalizeOperator(value: unknown): string {
  return OPERATOR_ALIASES[asciiKey(value)] ?? upperAscii(String(value ?? "").trim());
}

export function normalizePlan(value: unknown): string {
  const upper = upperAscii(String(value ?? "").trim()).replace(/\s+/g, " ");
  const key = asciiKey(upper).replace(/['`´]/g, "");
  if (key === "PRATA PRO") return "PRATA PRO";
  if (key === "PRATA") return "PRATA";
  return upper;
}

const MONTHS = ["JANEIRO", "FEVEREIRO", "MARCO", "ABRIL", "MAIO", "JUNHO", "JULHO", "AGOSTO", "SETEMBRO", "OUTUBRO", "NOVEMBRO", "DEZEMBRO"];

export function monthToNumber(month: unknown): number | null {
  const index = MONTHS.indexOf(asciiKey(month));
  return index < 0 ? null : index + 1;
}

/** Green_leads::_month */
export function validMonth(value: unknown): number | null {
  const n = toInt(value);
  return n >= 1 && n <= 12 ? n : null;
}

/** (int) do PHP para entradas de formulário. */
export function toInt(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? Math.trunc(value) : 0;
  if (typeof value === "boolean") return value ? 1 : 0;
  const m = String(value ?? "").match(/^\s*[+-]?\d+/);
  if (!m) return 0;
  const n = Number(m[0]);
  return Number.isSafeInteger(n) ? n : 0;
}

/** trim(...) ?: null */
export function text(value: unknown): string | null {
  const v = String(value ?? "").trim();
  return v === "" ? null : v;
}
