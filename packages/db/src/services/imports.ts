/** Importação "CRM Vendidos" (R030–R033): leitura, prévia sem gravação, confirmação única e relatório. */
import * as XLSX from "xlsx";
import { buildPreview, excelSerialToDate, type PreviewRow } from "@green/domain";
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
      row.push(value);
      value = "";
    } else if (c === "\n") {
      row.push(value.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      value = "";
    } else value += c;
  }
  if (value !== "" || row.length) rows.push([...row, value.replace(/\r$/, "")]);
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
  } catch {
    throw new BusinessError("Nao foi possivel ler a planilha.");
  }
  if (rows.length > MAX_ROWS + 1) throw new BusinessError(`A planilha passa de ${MAX_ROWS} linhas. Divida o arquivo.`);
  return rows.map((row) => row.slice(0, MAX_COLUMNS));
}

/** Reenviar o mesmo arquivo duplicaria vendas e comissões: o aviso aparece na prévia, sem bloquear. */
async function warnRepeated(db: Db, rows: PreviewRow[]) {
  const valid = rows.filter((row) => !row.errors.length);
  const seen = new Map<string, number>();
  for (const row of valid) {
    const key = JSON.stringify([row.document.documentNumber || row.client.toLowerCase(), row.sale_date, row.sale_value, row.operator_normalized, row.plan_normalized]);
    const first = seen.get(key);
    if (first === undefined) seen.set(key, row.line);
    else row.warnings.push(`Linha igual à ${first} deste arquivo`);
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
  const codes = new Map(found.map((f) => [f.line, f.code]));
  for (const row of valid) {
    if (codes.has(row.line)) row.warnings.push(`Já existe a venda ${codes.get(row.line)} deste cliente com a mesma data e valor: confirmar cria outra`);
  }
}

export async function createPreview(database: Database, buffer: Buffer, fileName: string, userId: number) {
  const rows = buildPreview(readSheet(buffer, fileName), await today(database));
  if (!rows.length) throw new BusinessError("A planilha não tem linhas para importar.");
  await warnRepeated(database, rows);
  const hasErrors = rows.some((row) => row.errors.length);
  const id = await database.tx(async (db) => {
    // Uma prévia pendente por usuário, como na sessão do legado.
    await db.exec("delete from green.import_previews where user_id=$1 and confirmed_at is null", [userId]);
    const inserted = await db.one(
      "insert into green.import_previews (user_id, file_name, rows, has_errors) values ($1,$2,$3,$4) returning id",
      [userId, fileName.slice(0, 255), JSON.stringify(rows), hasErrors],
    );
    return inserted!.id as string;
  });
  return { preview_id: id, has_errors: hasErrors, rows };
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

export async function confirmImport(database: Database, previewId: string, userId: number) {
  if (!/^[0-9a-f-]{36}$/i.test(previewId)) throw new BusinessError("Nenhum preview pendente.", 409);
  return database.tx(async (db) => {
    // A marca é gravada primeiro: uma segunda confirmação espera esta transação e não encontra nada.
    const preview = await db.one(
      `update green.import_previews set confirmed_at=now()
        where id=$1 and user_id=$2 and confirmed_at is null returning file_name, rows, has_errors`,
      [previewId, userId],
    );
    if (!preview) throw new BusinessError("Nenhum preview pendente.", 409);
    if (preview.has_errors) throw new BusinessError("Corrija os erros bloqueantes antes de confirmar a importacao.");

    const rows = preview.rows as PreviewRow[];
    const year = (await today(db)).slice(0, 4);
    const batchId = await db.insert("import_batches", { file_name: preview.file_name, source_type: "crm_vendidos", imported_by: userId });
    let success = 0;
    let errors = 0;
    for (const row of rows) {
      let saleId = 0;
      let failure = "";
      await db.query("savepoint linha");
      try {
        saleId = await importRow(db, row, userId, year);
        await db.query("release savepoint linha");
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
    await db.update("import_batches", batchId, { total_rows: rows.length, success_rows: success, error_rows: errors });
    await db.exec("update green.import_previews set batch_id=$2 where id=$1", [previewId, batchId]);
    await audit(db, "import", batchId, "import_confirmed", null, { success, errors }, userId);
    return batchId;
  }).then((batchId) => getReport(database, batchId));
}

export async function getReport(db: Db, batchId: number) {
  const batch = await db.one("select * from green.import_batches where id=$1 and not deleted", [batchId]);
  if (!batch) throw notFound("Importação não encontrada.");
  return { batch, rows: await db.query("select * from green.import_rows where batch_id=$1 and not deleted order by row_number, id", [batchId]) };
}
