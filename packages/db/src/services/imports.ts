/** Importação "CRM Vendidos" (R030–R033): leitura, prévia sem gravação, confirmação única e relatório. */
import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import * as XLSX from "xlsx";
import { buildPreview, excelSerialToDate, importTotals, type PreviewRow } from "@green/domain";
import type { Database, Db } from "../db";
import { BusinessError, notFound } from "../errors";
import { audit } from "./audit";
import { findOrCreateOperator, findOrCreatePlan } from "./catalog";
import { generateForSale, today } from "./commissions";
import { clientCode } from "./leads";
import { teamOf } from "./scope";

export const IMPORT_EXTENSIONS = ["xlsx", "xls", "csv"];
const MAX_ROWS = 5000;
const MAX_COLUMNS = 60;
const MAX_CELL = 2000;
/** Limites do XLSX depois de descompactado: o arquivo enviado tem até 10 MB, mas o conteúdo pode inflar muito. */
const MAX_UNZIPPED = 60 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 1000;

const tooMany = () => new BusinessError(`A planilha passa de ${MAX_ROWS} linhas. Divida o arquivo.`);
const tooBig = (line: number) => new BusinessError(`A linha ${line} tem uma célula com mais de ${MAX_CELL} caracteres.`);
const unreadable = () => new BusinessError("Nao foi possivel ler a planilha.");

/**
 * Confere o ZIP antes de entregá-lo ao leitor: os tamanhos declarados podem mentir, então cada parte é
 * descompactada com um teto real e a soma não passa do limite.
 */
function checkExpansion(buffer: Buffer) {
  if (buffer.length < 4 || buffer.readUInt16LE(0) !== 0x4b50) return;
  const oversized = new BusinessError(`A planilha descompactada passa de ${MAX_UNZIPPED / 1024 / 1024} MB. Divida o arquivo.`, 413);
  let end = buffer.length - 22;
  while (end >= 0 && buffer.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw unreadable();
  const entries = buffer.readUInt16LE(end + 10);
  if (entries > MAX_ZIP_ENTRIES) throw oversized;
  let at = buffer.readUInt32LE(end + 16);
  let budget = MAX_UNZIPPED;
  for (let i = 0; i < entries; i++) {
    if (at + 46 > buffer.length || buffer.readUInt32LE(at) !== 0x02014b50) throw unreadable();
    const method = buffer.readUInt16LE(at + 10);
    const compressed = buffer.readUInt32LE(at + 20);
    const local = buffer.readUInt32LE(at + 42);
    if (local + 30 > buffer.length || buffer.readUInt32LE(local) !== 0x04034b50) throw unreadable();
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const data = buffer.subarray(start, start + compressed);
    if (method === 0) budget -= data.length;
    else if (method === 8) {
      try {
        budget -= inflateRawSync(data, { maxOutputLength: Math.max(budget, 1) }).length;
      } catch (error) {
        throw (error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" ? oversized : unreadable();
      }
    } else throw unreadable();
    if (budget < 0) throw oversized;
    at += 46 + buffer.readUInt16LE(at + 28) + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
  }
}

/** CSV separado por ";" com aspas, como o fgetcsv do legado. Aceita também arquivos em Windows-1252. */
function parseCsv(buffer: Buffer): string[][] {
  let content: string;
  try {
    content = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    content = new TextDecoder("windows-1252").decode(buffer);
  }
  content = content.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  // Os tetos valem durante a leitura: um arquivo só de separadores não vira milhões de células na memória.
  const cell = (text: string) => {
    if (text.length > MAX_CELL) throw tooBig(rows.length + 1);
    if (row.length < MAX_COLUMNS) row.push(text);
  };
  const close = () => {
    rows.push(row);
    if (rows.length > MAX_ROWS + 1) throw tooMany();
    row = [];
  };
  for (let i = 0; i < content.length; i++) {
    const c = content[i]!;
    if (quoted) {
      if (c !== '"') value += c;
      else if (content[i + 1] === '"') {
        value += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && value === "") quoted = true;
    else if (c === ";") {
      cell(value);
      value = "";
    } else if (c === "\n") {
      cell(value.replace(/\r$/, ""));
      close();
      value = "";
    } else value += c;
  }
  if (value !== "" || row.length) {
    cell(value.replace(/\r$/, ""));
    close();
  }
  return rows;
}

function cellText(cell: XLSX.CellObject | undefined): string {
  if (!cell || cell.v === undefined || cell.v === null) return "";
  // Valor bruto, não o formatado: evita datas no formato americano e separador de milhar ambíguo.
  if (cell.t === "n") return cell.z && XLSX.SSF.is_date(String(cell.z)) ? excelSerialToDate(cell.v as number) : String(cell.v);
  if (cell.t === "e") return "";
  return String(cell.v);
}

export function readSheet(buffer: Buffer, fileName: string): string[][] {
  const extension = fileName.split(".").pop()?.toLowerCase() ?? "";
  if (!IMPORT_EXTENSIONS.includes(extension)) throw new BusinessError("Envie um arquivo XLSX, XLS ou CSV.");
  let rows: string[][];
  checkExpansion(buffer);
  try {
    if (extension === "csv") {
      rows = parseCsv(buffer);
    } else {
      const book = XLSX.read(buffer, { type: "buffer", cellNF: true, sheetRows: MAX_ROWS + 2 });
      // Aba anual ("2026") tem prioridade; senão, a primeira.
      const sheet = book.Sheets[book.SheetNames.find((name) => /^\d{4}$/.test(name)) ?? book.SheetNames[0]!]!;
      const range = sheet["!ref"] ? XLSX.utils.decode_range(sheet["!ref"]) : null;
      rows = [];
      for (let r = 0; range && r <= range.e.r; r++) {
        const row: string[] = [];
        for (let c = 0; c <= Math.min(range.e.c, MAX_COLUMNS - 1); c++) row.push(cellText(sheet[XLSX.utils.encode_cell({ r, c })]));
        rows.push(row);
      }
    }
  } catch (error) {
    throw error instanceof BusinessError ? error : unreadable();
  }
  if (rows.length > MAX_ROWS + 1) throw tooMany();
  const large = rows.findIndex((row) => row.some((text) => text.length > MAX_CELL));
  if (large >= 0) throw tooBig(large + 1);
  return rows.map((row) => row.slice(0, MAX_COLUMNS));
}

interface Repeated {
  /** Linhas que repetem outra do arquivo ou uma venda já gravada. */
  lines: number[];
  /** Este mesmo arquivo já gerou vendas antes. */
  file: { batch_id: number; imported_at: string; imported_by: string | null } | null;
}

/** Reenviar o mesmo arquivo duplicaria vendas e comissões: a prévia aponta e a confirmação exige uma decisão. */
async function findRepeated(db: Db, rows: PreviewRow[], fileHash: string | null): Promise<Repeated & { warnings: Map<number, string[]> }> {
  const valid = rows.filter((row) => !row.errors.length);
  const warnings = new Map<number, string[]>();
  const warn = (line: number, text: string) => warnings.set(line, [...(warnings.get(line) ?? []), text]);
  const seen = new Map<string, number>();
  for (const row of valid) {
    const key = JSON.stringify([row.document.documentNumber || row.client.toLowerCase(), row.sale_date, row.sale_value, row.operator_normalized, row.plan_normalized]);
    const first = seen.get(key);
    if (first === undefined) seen.set(key, row.line);
    else warn(row.line, `Linha igual à ${first} deste arquivo`);
  }
  const found = await db.query(
    `select r.line, min(s.sale_code) as code
       from jsonb_to_recordset($1::jsonb) as r(line int, name text, document_type text, document_number text, sale_date date, sale_value numeric)
       join green.clients c on not c.deleted
        and ((r.document_number <> '' and c.document_type = r.document_type and c.document_number = r.document_number) or green.fold(c.name) = green.fold(r.name))
       join green.sales s on s.client_id = c.id and not s.deleted and s.sale_date = r.sale_date and s.sale_value = r.sale_value
        and s.status not in ('Cancelada','Estornada')
      group by r.line`,
    [JSON.stringify(valid.map((row) => ({
      line: row.line, name: row.client, document_type: row.document.documentType, document_number: row.document.documentNumber, sale_date: row.sale_date, sale_value: row.sale_value,
    })))],
  );
  for (const { line, code } of found) warn(line, `Já existe a venda ${code} deste cliente com a mesma data e valor`);
  const file = fileHash
    ? await db.one(
        `select b.id as batch_id, b.created_at as imported_at, nullif(trim(u.first_name || ' ' || u.last_name), '') as imported_by
           from green.import_batches b
           left join green.profiles u on u.id=b.imported_by
          where b.file_hash=$1 and b.success_rows > 0 and not b.deleted order by b.id desc limit 1`,
        [fileHash],
      )
    : null;
  return { lines: [...warnings.keys()].sort((a, b) => a - b), file: file as Repeated["file"], warnings };
}

export async function createPreview(database: Database, buffer: Buffer, fileName: string, userId: number) {
  const rows = buildPreview(readSheet(buffer, fileName), await today(database));
  if (!rows.length) throw new BusinessError("A planilha não tem linhas para importar.");
  const fileHash = createHash("sha256").update(buffer).digest("hex");
  const { warnings, ...repeated } = await findRepeated(database, rows, fileHash);
  for (const row of rows) row.warnings.push(...(warnings.get(row.line) ?? []));
  const hasErrors = rows.some((row) => row.errors.length);
  const id = await database.tx(async (db) => {
    // Uma prévia pendente por usuário, como na sessão do legado.
    await db.exec("delete from green.import_previews where user_id=$1 and confirmed_at is null", [userId]);
    const inserted = await db.one(
      "insert into green.import_previews (user_id, file_name, rows, has_errors, file_hash, repeated) values ($1,$2,$3,$4,$5,$6) returning id",
      [userId, fileName.slice(0, 255), JSON.stringify(rows), hasErrors, fileHash, JSON.stringify(repeated)],
    );
    return inserted!.id as string;
  });
  return { preview_id: id, has_errors: hasErrors, rows, repeated, totals: importTotals(rows) };
}

/** Deduplica por documento e, sem ele, por nome exato. Campo vazio não apaga o que já existe (D-002). */
async function upsertClient(db: Db, row: PreviewRow, userId: number, year: string): Promise<number> {
  const { documentType, documentNumber } = row.document;
  let existing = documentNumber
    ? await db.one("select id from green.clients where not deleted and document_type=$1 and document_number=$2 order by id limit 1", [documentType, documentNumber])
    : null;
  existing ??= await db.one("select id from green.clients where not deleted and green.fold(name)=green.fold($1) order by id limit 1", [row.client]);

  const data = {
    name: row.client,
    ...(documentNumber
      ? { client_type: documentType === "CNPJ" ? "PJ" : documentType === "CPF" ? "PF" : "NAO_INFORMADO", document_type: documentType, document_number: documentNumber }
      : {}),
    updated_by: userId,
  };
  const id: number = existing?.id ?? (await db.insert("clients", { client_type: "NAO_INFORMADO", document_type: "NAO_INFORMADO", status: "Ativo", ...data, created_by: userId }));
  if (existing) await db.update("clients", id, data);
  await db.exec("update green.clients set client_code=$2 where id=$1 and coalesce(client_code,'')=''", [id, clientCode(year, id)]);
  return id;
}

async function importRow(db: Db, row: PreviewRow, userId: number, year: string): Promise<number> {
  const clientId = await upsertClient(db, row, userId, year);
  const operatorId = await findOrCreateOperator(db, row.operator_normalized);
  const planId = row.plan_normalized ? await findOrCreatePlan(db, row.plan_normalized, operatorId) : 0;
  const saleId = await db.insert("sales", {
    client_id: clientId,
    operator_id: operatorId,
    plan_id: planId || null,
    plan_name: row.plan_original || row.plan_normalized || null,
    sale_date: row.sale_date,
    sale_value: row.sale_value,
    total_commission_multiplier: row.commission_total,
    bonus_amount: row.bonus_amount,
    legacy_total: row.legacy_total,
    implantation_date: row.implantation_date,
    fidelity_until: row.fidelity_until,
    consultant_id: userId,
    team_id: await teamOf(db, userId),
    status: "Vendida",
    implantation_status: row.implantation_date ? "implantada" : "pendente",
    created_by: userId,
    updated_by: userId,
  });
  await db.update("sales", saleId, { sale_code: `SALE-${year}-${String(saleId).padStart(6, "0")}` });
  if (row.schedule.length) await generateForSale(db, saleId, row.schedule, userId);
  return saleId;
}

/** Quem confirma decide o que fazer com o que já está gravado, e a decisão fica no lote. */
function decide(repeated: Repeated, input: { repeated?: unknown; reason?: unknown }) {
  if (!repeated.lines.length && !repeated.file) return { decision: null, reason: null };
  const decision = input.repeated === "skip" || input.repeated === "import" ? input.repeated : null;
  if (!decision) throw new BusinessError("Esta planilha repete o que já foi importado. Escolha ignorar as linhas repetidas ou importar mesmo assim.", 422);
  const reason = String(input.reason ?? "").trim().slice(0, 500);
  if (decision === "import" && reason.length < 10) throw new BusinessError("Explique, em pelo menos 10 caracteres, por que importar o que já está gravado.", 422);
  return { decision, reason: reason || null };
}

export async function confirmImport(database: Database, previewId: string, userId: number, input: { repeated?: unknown; reason?: unknown } = {}) {
  if (!/^[0-9a-f-]{36}$/i.test(previewId)) throw new BusinessError("Nenhum preview pendente.", 409);
  return database.tx(async (db) => {
    // Uma confirmação por vez: a conferência de repetidos enxerga o que a anterior gravou.
    await db.query("select pg_advisory_xact_lock(hashtext('green:import'))");
    // A marca é gravada primeiro: uma segunda confirmação espera esta transação e não encontra nada.
    const preview = await db.one(
      `update green.import_previews set confirmed_at=now()
        where id=$1 and user_id=$2 and confirmed_at is null returning file_name, rows, has_errors, file_hash, repeated`,
      [previewId, userId],
    );
    if (!preview) throw new BusinessError("Nenhum preview pendente.", 409);
    if (preview.has_errors) throw new BusinessError("Corrija os erros bloqueantes antes de confirmar a importacao.");

    const rows = preview.rows as PreviewRow[];
    const shown = (preview.repeated ?? { lines: [], file: null }) as Repeated;
    const current = await findRepeated(db, rows, preview.file_hash);
    if (current.lines.some((line) => !shown.lines.includes(line)) || (current.file && !shown.file)) {
      throw new BusinessError("Outra importação gravou dados iguais depois desta prévia. Gere a prévia de novo.", 409);
    }
    const { decision, reason } = decide(current, input);
    const ignored = new Set(decision === "skip" ? current.lines : []);
    const year = (await today(db)).slice(0, 4);
    const batchId = await db.insert("import_batches", {
      file_name: preview.file_name, source_type: "crm_vendidos", imported_by: userId,
      file_hash: preview.file_hash, repeated_decision: decision, decision_reason: reason,
    });
    const recorded: PreviewRow[] = [];
    let success = 0;
    let errors = 0;
    for (const row of rows) {
      if (ignored.has(row.line)) {
        await db.insert("import_rows", {
          batch_id: batchId, row_number: row.line, raw_json: JSON.stringify(row.raw), action: "Ignorada (repetida)",
          entity_type: "sale", target_id: 0, error_message: "", warning_message: row.warnings.join("; "),
        });
        continue;
      }
      let saleId = 0;
      let failure = "";
      await db.query("savepoint linha");
      try {
        saleId = await importRow(db, row, userId, year);
        await db.query("release savepoint linha");
        recorded.push(row);
        success++;
      } catch (error) {
        await db.query("rollback to savepoint linha");
        failure = error instanceof BusinessError ? error.message : `Erro ao gravar a linha (${(error as { code?: string }).code ?? "interno"}).`;
        errors++;
      }
      await db.insert("import_rows", {
        batch_id: batchId,
        row_number: row.line,
        raw_json: JSON.stringify(row.raw),
        action: saleId ? row.action : "Erro",
        entity_type: "sale",
        target_id: saleId,
        error_message: failure,
        warning_message: row.warnings.join("; "),
      });
    }
    await db.update("import_batches", batchId, {
      total_rows: rows.length, success_rows: success, error_rows: errors, skipped_rows: ignored.size,
      totals: JSON.stringify({ planned: importTotals(rows), recorded: importTotals(recorded) }),
    });
    // A cópia da planilha já está nas linhas do lote: não fica uma segunda na prévia.
    await db.exec("update green.import_previews set batch_id=$2, rows='[]'::jsonb where id=$1", [previewId, batchId]);
    await audit(db, "import", batchId, "import_confirmed", null, {
      success, errors, skipped: ignored.size, repeated_lines: current.lines.length, same_file: current.file?.batch_id ?? null, decision, reason,
    }, userId);
    return batchId;
  }).then((batchId) => getReport(database, batchId));
}

export async function getReport(db: Db, batchId: number) {
  const batch = await db.one(
    `select b.*, nullif(trim(u.first_name || ' ' || u.last_name), '') as imported_by_name
       from green.import_batches b left join green.profiles u on u.id=b.imported_by
      where b.id=$1 and not b.deleted`,
    [batchId],
  );
  if (!batch) throw notFound("Importação não encontrada.");
  return { batch, rows: await db.query("select * from green.import_rows where batch_id=$1 and not deleted order by row_number, id", [batchId]) };
}
