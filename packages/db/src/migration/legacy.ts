/**
 * Migração única do banco MySQL antigo (PLANO.md, "Migração"). Uma transação: ou tudo entra e
 * concilia, ou nada muda. O ensaio (dryRun) faz o mesmo caminho e desfaz no fim.
 * O relatório leva somente nomes de tabela e coluna, IDs, contagens e somas: nenhum dado pessoal.
 */
import Decimal from "decimal.js";
import { GREEN_PERMISSIONS, META_PERMISSIONS, preservedAccess } from "@green/domain";
import type { Database, Db } from "../db";
import { createVaultCipher, type VaultCipher } from "../vault-cipher";
import { decryptCi4, phpUnserialize } from "./legacy-format";
import { parseDump, type DumpTable, type Value } from "./mysqldump";

export interface Decisions {
  orfaos?: "descartar";
  registros_invalidos?: "descartar";
  valores_fora_da_lista?: "usar_padrao";
  cofre_sem_chave?: "preservar";
  destino_com_registros_novos?: "manter";
}

export interface LegacyOptions {
  dryRun?: boolean;
  prefix?: string;
  decisions?: Decisions;
  /** Chave do encrypter do sistema antigo. Sem ela os segredos são preservados cifrados. */
  legacyKey?: string;
  vaultKeys?: string;
  /** Fuso das datas gravadas pelo sistema (created_at etc.). Conferir numa amostra real. */
  systemTimeZone?: string;
  /** Fuso das datas digitadas (follow-up, vencimento de tarefa, baixa). */
  userTimeZone?: string;
}

interface TableReport {
  lidos: number;
  gravados: number;
  atualizados: number;
  inalterados: number;
  ignorados: number;
  inconsistentes: number;
  orfaos: number;
}

export interface MigrationReport {
  resultado: "aplicado" | "ensaio" | "bloqueado";
  prefixo: string;
  fusos: { sistema: string; usuario: string };
  tabelas: Record<string, TableReport>;
  usuarios: { lidos: number; importados: number; traducoes: { legado: number; novo: number }[] };
  cargos: { importados: number };
  cofre: { com_senha: number; convertidos: number; preservados: number };
  fila: { eventos: number; recolocados_de_processamento: number };
  somas: { nome: string; grupos: number; confere: boolean; diferencas: string[] }[];
  descartados_com_valor: { tabela: string; id: number; valor: string }[];
  avisos: string[];
  bloqueios: string[];
}

type Parent = [column: string, table: string];
interface Spec {
  name: string;
  /** Chave estrangeira no destino: sem o pai, o registro não pode entrar. */
  required?: Parent[];
  /** Vínculo sem chave estrangeira: o registro entra e o relatório avisa. */
  refs?: Parent[];
}

// Ordem de carga: pais antes dos vínculos.
const SPECS: Spec[] = [
  { name: "operators" },
  { name: "lead_statuses" },
  { name: "sources" },
  { name: "clients" },
  { name: "client_contacts", required: [["client_id", "clients"]] },
  { name: "plans", refs: [["operator_id", "operators"]] },
  { name: "leads", required: [["client_id", "clients"]], refs: [["source_id", "sources"], ["status_id", "lead_statuses"], ["current_operator_id", "operators"]] },
  { name: "interactions", required: [["lead_id", "leads"]] },
  { name: "lead_lives", required: [["lead_id", "leads"]] },
  { name: "commission_grades" },
  { name: "commission_grade_versions", required: [["grade_id", "commission_grades"]] },
  { name: "commission_rules", required: [["grade_version_id", "commission_grade_versions"]], refs: [["grade_id", "commission_grades"], ["operator_id", "operators"], ["plan_id", "plans"]] },
  { name: "commission_rule_installments", required: [["rule_id", "commission_rules"]] },
  { name: "quotes", required: [["lead_id", "leads"]], refs: [["client_id", "clients"], ["selected_option_id", "quote_options"]] },
  { name: "quote_options", required: [["quote_id", "quotes"]], refs: [["operator_id", "operators"], ["plan_id", "plans"]] },
  {
    name: "sales",
    required: [["client_id", "clients"]],
    refs: [["lead_id", "leads"], ["quote_id", "quotes"], ["quote_option_id", "quote_options"], ["operator_id", "operators"], ["plan_id", "plans"], ["commission_grade_id", "commission_grades"], ["commission_grade_version_id", "commission_grade_versions"]],
  },
  { name: "commission_installments", required: [["sale_id", "sales"]], refs: [["commission_rule_id", "commission_rules"]] },
  { name: "sale_implantation_checklist", required: [["sale_id", "sales"]] },
  { name: "tasks", refs: [["lead_id", "leads"], ["client_id", "clients"], ["sale_id", "sales"]] },
  { name: "audit_logs" },
  { name: "import_batches" },
  { name: "import_rows", required: [["batch_id", "import_batches"]] },
  { name: "password_vault" },
  { name: "ad_campaigns" },
  { name: "ad_sets", refs: [["campaign_id", "ad_campaigns"]] },
  { name: "ads", refs: [["adset_id", "ad_sets"], ["campaign_id", "ad_campaigns"]] },
  { name: "meta_raw_leads", refs: [["green_client_id", "clients"], ["green_lead_id", "leads"]] },
  { name: "meta_sync_runs" },
  { name: "meta_webhook_events" },
];

const USER_COLUMNS = ["created_by", "updated_by", "owner_id", "consultant_id", "responsible_id", "user_id", "owner_user_id", "completed_by", "imported_by"];
const USER_TIME = new Set(["leads.next_followup_at", "tasks.due_date", "commission_installments.paid_at"]);
/** Sem elas a exportação não é do Green CRM ou está incompleta. */
const ESSENTIAL = ["clients", "leads", "sales", "commission_installments"];
const REFERENCE = ["commission_rule_installments", "commission_rules", "commission_grade_versions", "commission_grades", "plans", "operators", "sources", "lead_statuses"];
const BUSINESS = ["clients", "leads", "interactions", "quotes", "sales", "tasks", "audit_logs", "import_batches", "password_vault", "ad_campaigns", "meta_raw_leads", "meta_webhook_events"];
const SETTINGS = ["green_meta_form_ids", "green_meta_since_days"];
export const IMPORTED_SETTING = "green_legacy_imported_at";

const ACTIVE = [["Ativo", "Inativo"], "Ativo"] as const;
const ADS = [["active", "paused", "archived", "unknown"], "unknown"] as const;
const ENUMS: Record<string, readonly [readonly string[], string, Record<string, string>?]> = {
  "clients.client_type": [["PF", "PJ", "NAO_INFORMADO"], "NAO_INFORMADO"],
  "clients.document_type": [["CPF", "CNPJ", "NAO_INFORMADO"], "NAO_INFORMADO"],
  "clients.status": ACTIVE,
  "operators.status": ACTIVE,
  "plans.status": ACTIVE,
  "commission_rules.status": ACTIVE,
  "commission_grades.status": [["Ativa", "Inativa"], "Ativa"],
  "commission_grade_versions.status": [["Ativa", "Inativa"], "Ativa"],
  "leads.temperature": [["quente", "morno", "frio", "sem_classificacao"], "sem_classificacao"],
  "tasks.priority": [["baixa", "media", "alta", "urgente"], "media"],
  "tasks.status": [["aberta", "em_andamento", "concluida", "cancelada"], "aberta", { Pendente: "aberta", Concluida: "concluida", Cancelada: "cancelada" }],
  "quotes.status": [["Rascunho", "Enviada", "Aceita", "Recusada", "Vencida", "Cancelada"], "Rascunho"],
  "sales.status": [["Vendida", "Implantacao pendente", "Implantada", "Cancelada", "Estornada"], "Vendida"],
  "sales.implantation_status": [["nao_iniciada", "pendente", "em_andamento", "implantada", "cancelada"], "nao_iniciada"],
  "commission_installments.commission_type": [["comissao", "bonus", "ajuste", "estorno"], "comissao"],
  "commission_installments.status": [["Previsto", "A receber", "Recebido", "Parcial", "Cancelado", "Estornado", "Divergente"], "Previsto"],
  "sale_implantation_checklist.status": [["pendente", "concluido", "nao_aplica"], "pendente"],
  "password_vault.visibility_scope": [["team", "private"], "team"],
  "ad_campaigns.status": ADS,
  "ad_sets.status": ADS,
  "ads.status": ADS,
};
const FINANCIAL_ENUMS = new Set(["sales.status", "commission_installments.status", "commission_installments.commission_type"]);

interface Column {
  type: string;
  max: number | null;
  required: boolean;
  fallback: string | null;
}

type Record_ = Record<string, any>;

class Rollback extends Error {}

const ZONE = /^[A-Za-z0-9_+\-/]+$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}(:\d{2}(\.\d+)?)?)?$/;

const validDate = (value: string) => {
  const match = DATE.exec(value);
  if (!match) return false;
  const [, y, m, d] = match.map(Number) as [number, number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return y > 0 && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
};

/** Converte pelo tipo da coluna de destino; problem explica o que foi alterado. */
function convert(raw: Value, column: Column, zone: string): { value: unknown; problem?: string } {
  if (raw === null) return { value: null };
  switch (column.type) {
    case "boolean":
      return { value: raw !== "" && raw !== "0" };
    case "integer":
    case "smallint":
    case "bigint":
      return /^-?\d+$/.test(raw) ? { value: raw } : { value: null, problem: "número inteiro inválido" };
    case "numeric":
      return /^-?\d+(\.\d+)?$/.test(raw) ? { value: raw } : { value: null, problem: "número inválido" };
    case "date":
      return validDate(raw) ? { value: raw.slice(0, 10) } : { value: null, problem: "data inválida" };
    case "timestamp with time zone":
      return TIMESTAMP.test(raw) && validDate(raw) ? { value: `${raw.length === 10 ? `${raw} 00:00:00` : raw} ${zone}` } : { value: null, problem: "data e hora inválida" };
    default: {
      const text = raw.replaceAll("\0", "");
      if (column.max && [...text].length > column.max) return { value: [...text].slice(0, column.max).join(""), problem: "texto maior que a coluna, cortado" };
      return { value: text, problem: text === raw ? undefined : "caractere nulo removido" };
    }
  }
}

async function targetColumns(db: Db) {
  const rows = await db.query(
    "select table_name, column_name, data_type, character_maximum_length, is_nullable, column_default from information_schema.columns where table_schema='green'",
  );
  const tables = new Map<string, Map<string, Column>>();
  for (const r of rows) {
    if (!tables.has(r.table_name)) tables.set(r.table_name, new Map());
    const literal = /^'?([^':()]*)'?(::[\w ]+)?$/.exec(r.column_default ?? "")?.[1] ?? null;
    tables.get(r.table_name)!.set(r.column_name, {
      type: r.data_type,
      max: r.character_maximum_length,
      required: r.is_nullable === "NO",
      fallback: r.column_default === "now()" ? "now" : literal,
    });
  }
  return tables;
}

const records = (table: DumpTable | undefined): Record<string, Value>[] =>
  (table?.rows ?? []).map((row) => Object.fromEntries(table!.columns.map((c, i) => [c, row[i] ?? null])));

export async function migrateLegacy(database: Database, sql: string, options: LegacyOptions = {}): Promise<MigrationReport> {
  const decisions = options.decisions ?? {};
  const zones = { sistema: options.systemTimeZone ?? "America/Sao_Paulo", usuario: options.userTimeZone ?? "America/Sao_Paulo" };
  for (const zone of Object.values(zones)) if (!ZONE.test(zone)) throw new Error("Fuso horário inválido.");
  const cipher = createVaultCipher(options.vaultKeys);

  const dump = parseDump(sql, (t) => t.includes("green_") || /(^|_)(users|roles|settings)$/.test(t));
  const prefixes = [...dump.keys()].filter((t) => t.endsWith("green_leads")).map((t) => t.slice(0, -"green_leads".length));
  const prefix = options.prefix ?? (prefixes.length === 1 ? prefixes[0]! : null);
  if (prefix === null) throw new Error(prefixes.length ? "Há mais de um prefixo na exportação: informe --prefixo." : "A exportação não contém a tabela de leads do Green CRM.");

  const report: MigrationReport = {
    resultado: "bloqueado",
    prefixo: prefix,
    fusos: zones,
    tabelas: {},
    usuarios: { lidos: 0, importados: 0, traducoes: [] },
    cargos: { importados: 0 },
    cofre: { com_senha: 0, convertidos: 0, preservados: 0 },
    fila: { eventos: 0, recolocados_de_processamento: 0 },
    somas: [],
    descartados_com_valor: [],
    avisos: [],
    bloqueios: [],
  };

  try {
    await database.tx(async (db) => {
      await load(db, dump, prefix, zones, decisions, options.legacyKey, cipher, report);
      if (report.bloqueios.length || options.dryRun) throw new Rollback();
    });
    report.resultado = "aplicado";
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
    report.resultado = report.bloqueios.length ? "bloqueado" : "ensaio";
  }
  return report;
}

async function load(
  db: Db,
  dump: Map<string, DumpTable>,
  prefix: string,
  zones: { sistema: string; usuario: string },
  decisions: Decisions,
  legacyKey: string | undefined,
  cipher: VaultCipher | null,
  report: MigrationReport,
) {
  await db.query("select pg_advisory_xact_lock(hashtext('green:legacy-import'))");
  const columns = await targetColumns(db);
  const rerun = !!(await db.one("select 1 from green.settings where setting_name=$1", [IMPORTED_SETTING]));

  // 1. Destino: na primeira carga precisa estar sem dados de negócio.
  if (!rerun) {
    for (const table of BUSINESS) {
      if (await db.one(`select 1 from green.${table} limit 1`)) {
        report.bloqueios.push(`destino não está vazio: green.${table} tem dados que não vieram da migração`);
      }
    }
    if (report.bloqueios.length) return;
  }

  // 2. Conversão por tipo, ainda em memória.
  const prepared = new Map<string, Record_[]>();
  const invalid: { table: string; id: number; reason: string; row: Record_ }[] = [];
  const warnings = new Map<string, number[]>();
  const warn = (key: string, id: number) => warnings.set(key, [...(warnings.get(key) ?? []), id]);
  const coercedFinancial: string[] = [];

  for (const { name } of SPECS) {
    const source = dump.get(`${prefix}green_${name}`);
    const stats: TableReport = { lidos: source?.rows.length ?? 0, gravados: 0, atualizados: 0, inalterados: 0, ignorados: 0, inconsistentes: 0, orfaos: 0 };
    report.tabelas[name] = stats;
    if (!source) {
      (ESSENTIAL.includes(name) ? report.bloqueios : report.avisos).push(`tabela ausente na exportação: green_${name}`);
      prepared.set(name, []);
      continue;
    }
    const target = columns.get(name)!;
    const unknown = source.columns.filter((c) => !target.has(c));
    if (unknown.length) report.avisos.push(`green_${name}: colunas sem destino, não importadas: ${unknown.join(", ")}`);

    const rows: Record_[] = [];
    for (const legacy of records(source)) {
      const id = Number(legacy.id);
      const row: Record_ = {};
      let bad: string | null = Number.isInteger(id) && id > 0 ? null : "sem id";
      let changed = false;
      for (const [key, raw] of Object.entries(legacy)) {
        const column = target.get(key);
        if (!column) continue;
        const path = `${name}.${key}`;
        const zone = name === "meta_webhook_events" && key === "created_time" ? "UTC" : USER_TIME.has(path) ? zones.usuario : zones.sistema;
        let { value, problem } = convert(raw, column, zone);
        const options = ENUMS[path];
        if (options && value !== null) {
          const [allowed, fallback, aliases] = options;
          const text = aliases?.[String(value)] ?? String(value);
          if (allowed.includes(text)) value = text;
          else {
            value = fallback;
            problem = `valor fora da lista, virou "${fallback}"`;
            if (FINANCIAL_ENUMS.has(path)) coercedFinancial.push(`${path} id ${id}`);
          }
        }
        if (value === null && column.required) {
          const fallback = options ? options[1] : column.type === "boolean" ? false : column.fallback === "now" ? new Date().toISOString() : column.fallback;
          if (fallback === null) bad = `${key} obrigatório sem valor`;
          else {
            value = fallback;
            problem ??= raw === null ? undefined : "vazio, usado o padrão";
          }
        }
        if (problem) {
          changed = true;
          warn(`green_${name}.${key}: ${problem}`, id);
        }
        row[key] = value;
      }
      if (changed) stats.inconsistentes++;
      if (bad) invalid.push({ table: name, id, reason: bad, row });
      else rows.push(row);
    }
    prepared.set(name, rows);
  }

  if (coercedFinancial.length && decisions.valores_fora_da_lista !== "usar_padrao") {
    report.bloqueios.push(`situação financeira fora da lista (decisão "valores_fora_da_lista"): ${coercedFinancial.slice(0, 20).join("; ")}`);
  }

  // 3. Órfãos (em ordem de dependência, para alcançar os filhos dos descartados).
  const ids = new Map<string, Set<number>>();
  const dropped: { table: string; row: Record_ }[] = invalid.map((i) => ({ table: i.table, row: i.row }));
  const orphans: string[] = [];
  for (const spec of SPECS) {
    const kept = prepared.get(spec.name)!.filter((row) => {
      const missing = spec.required?.find(([column, parent]) => !ids.get(parent)!.has(Number(row[column])));
      if (!missing) return true;
      report.tabelas[spec.name]!.orfaos++;
      orphans.push(`green_${spec.name} id ${row.id} → ${missing[0]} ${row[missing[0]] ?? "vazio"}`);
      dropped.push({ table: spec.name, row });
      return false;
    });
    prepared.set(spec.name, kept);
    ids.set(spec.name, new Set(kept.map((r) => Number(r.id))));
  }
  for (const spec of SPECS) {
    for (const [column, parent] of spec.refs ?? []) {
      for (const row of prepared.get(spec.name)!) {
        if (Number(row[column]) > 0 && !ids.get(parent)!.has(Number(row[column]))) warn(`green_${spec.name}.${column}: aponta para registro inexistente em green_${parent} (mantido)`, Number(row.id));
      }
    }
  }
  for (const item of invalid) report.tabelas[item.table]!.ignorados++;
  if (invalid.length && decisions.registros_invalidos !== "descartar") {
    report.bloqueios.push(`registros inválidos (decisão "registros_invalidos"): ${invalid.slice(0, 20).map((i) => `green_${i.table} id ${i.id}: ${i.reason}`).join("; ")}`);
  }
  if (orphans.length && decisions.orfaos !== "descartar") {
    report.bloqueios.push(`vínculos perdidos (decisão "orfaos"): ${orphans.length} registro(s): ${orphans.slice(0, 20).join("; ")}`);
  }
  for (const { table, row } of dropped) {
    const value = table === "sales" ? row.sale_value : table === "commission_installments" ? row.expected_amount : null;
    if (value) report.descartados_com_valor.push({ tabela: table, id: Number(row.id), valor: String(value) });
  }

  // D-001: o instalador antigo marcava como excluídos cadastros que continuam em uso.
  for (const [table, users] of [["operators", [["leads", "current_operator_id"], ["sales", "operator_id"]]], ["sources", [["leads", "source_id"]]]] as const) {
    for (const row of prepared.get(table)!.filter((r) => r.deleted === true)) {
      const used = users.some(([child, column]) => prepared.get(child)!.some((c) => c.deleted !== true && Number(c[column]) === Number(row.id)));
      if (used) report.avisos.push(`green_${table} id ${row.id} está excluído mas em uso: conferir (D-001)`);
    }
  }

  // 4. Fila: nada fica "em processamento" sem um consumidor.
  const events = prepared.get("meta_webhook_events")!;
  report.fila.eventos = events.length;
  for (const event of events) {
    if (event.status === "processing") {
      event.status = "pending";
      event.locked_at = null;
      report.fila.recolocados_de_processamento++;
    }
  }

  // 5. Usuários: perfis sem senha. O vínculo com o Supabase Auth é feito depois, por pessoa.
  const userMap = await importUsers(db, dump, prefix, prepared, report);

  // 6. Cofre. Privado agora restringe de verdade: sem responsável ativo, ninguém abre.
  const active = new Set((await db.query("select id from green.profiles where status='active' and user_type='staff' and not deleted")).map((r) => Number(r.id)));
  const locked = prepared.get("password_vault")!.filter((r) => r.visibility_scope === "private" && r.deleted !== true && !active.has(Number(r.owner_user_id)));
  if (locked.length) report.avisos.push(`acessos privados sem responsável ativo (definir o responsável antes da virada): ids ${locked.map((r) => r.id).join(", ")}`);
  const stored = new Map((await db.query("select id, encrypted_password from green.password_vault")).map((r) => [Number(r.id), r.encrypted_password as string | null]));
  for (const row of prepared.get("password_vault")!) {
    const id = Number(row.id);
    const legacy = row.encrypted_password as string | null;
    if (!legacy) continue;
    report.cofre.com_senha++;
    const current = stored.get(id);
    const plain = legacyKey ? decryptCi4(legacy, legacyKey) : null;
    const converted = current?.startsWith("gv1:") ? (cipher?.decrypt(current, id) ?? null) : null;
    if (cipher && (plain !== null || converted !== null)) {
      // Repetir a carga não troca a cifra de um segredo que já está igual.
      row.encrypted_password = converted !== null && (plain === null || converted === plain) ? current : cipher.encrypt(plain!, id);
      report.cofre.convertidos++;
    } else {
      row.encrypted_password = `ci4:${legacy}`;
      report.cofre.preservados++;
    }
  }
  if (report.cofre.preservados && decisions.cofre_sem_chave !== "preservar") {
    report.bloqueios.push(`${report.cofre.preservados} senha(s) do cofre não puderam ser convertidas: falta a chave antiga ou a nova, ou o formato difere (decisão "cofre_sem_chave")`);
  }

  for (const [key, list] of warnings) report.avisos.push(`${key} [${list.length}: ids ${list.slice(0, 10).join(", ")}${list.length > 10 ? "…" : ""}]`);

  // 7. Gravação. Os gatilhos de updated_at ficam desligados para preservar as datas originais.
  if (!rerun) for (const table of REFERENCE) await db.query(`delete from green.${table}`);
  else await checkTargetOnly(db, prepared, decisions, report);

  for (const { name } of SPECS) {
    await db.query(`alter table green.${name} disable trigger user`);
    await upsert(db, name, prepared.get(name)!, report);
    await db.query(`alter table green.${name} enable trigger user`);
    await db.query(
      `select setval(pg_get_serial_sequence('green.${name}','id'), greatest(coalesce(max(id),0),1), coalesce(max(id),0) > 0) from green.${name}`,
    );
  }

  const settings = records(dump.get(`${prefix}settings`)).filter((s) => SETTINGS.includes(s.setting_name ?? "") && s.deleted !== "1");
  for (const setting of settings) {
    await db.query(
      "insert into green.settings (setting_name, setting_value) values ($1,$2) on conflict (setting_name) do update set setting_value=excluded.setting_value",
      [setting.setting_name, setting.setting_value ?? ""],
    );
  }

  if (!report.bloqueios.length) await reconcile(db, prepared, report);
  report.usuarios.traducoes = [...userMap].filter(([legacy, id]) => legacy !== id).map(([legado, novo]) => ({ legado, novo }));
  await db.query(
    "insert into green.settings (setting_name, setting_value) values ($1,$2) on conflict (setting_name) do update set setting_value=excluded.setting_value",
    [IMPORTED_SETTING, new Date().toISOString()],
  );
}

/** Flags que o PHP mostrava na tela de papéis mas não conferia (ver D-005). Agora bloqueiam. */
const NEWLY_ENFORCED = [
  "green_crm_view", "green_crm_manage_leads", "green_crm_manage_sales", "green_crm_manage_commissions",
  "green_crm_manage_settings", "green_meta_leads_view",
] as const;
const PERMISSION_LABELS: Record<string, string> = { ...GREEN_PERMISSIONS, ...META_PERMISSIONS };

/** Só as flags do Green. A ausência é preservada: no legado, flag ausente libera o que não é estrito. */
const greenFlags = (parsed: unknown) =>
  Object.fromEntries(
    Object.entries((parsed ?? {}) as Record<string, unknown>)
      .filter(([key]) => key.startsWith("green_"))
      .map(([key, value]) => [key, value && value !== "0" ? "1" : ""]),
  );

/** Papéis do sistema antigo viram cargos. Devolve o id do cargo de cada papel em uso. */
async function importRoles(db: Db, dump: Map<string, DumpTable>, prefix: string, people: Record_[], report: MigrationReport) {
  const headcount = new Map<number, number>();
  for (const user of people) {
    if (user.user_type === "staff" && user.deleted !== "1" && user.is_admin !== "1") headcount.set(Number(user.role_id), (headcount.get(Number(user.role_id)) ?? 0) + 1);
  }
  const used = new Set(people.map((u) => Number(u.role_id)));
  const map = new Map<number, number>();

  for (const role of records(dump.get(`${prefix}roles`)).sort((a, b) => Number(a.id) - Number(b.id))) {
    const legacyId = Number(role.id);
    if (role.deleted === "1") continue;
    const parsed = role.permissions ? phpUnserialize(role.permissions) : {};
    if (role.permissions && (parsed === null || typeof parsed !== "object")) {
      if (used.has(legacyId)) report.bloqueios.push(`permissões ilegíveis no papel ${legacyId}`);
      continue;
    }
    const permissions = greenFlags(parsed);
    // Quem via o CRM continua vendo tudo (alcance herdado, a revisar na tela de usuários).
    const access = preservedAccess(permissions);
    // Papéis que não falam do Green e não têm ninguém da equipe não viram cargo.
    if (!used.has(legacyId) && !Object.keys(permissions).length) continue;

    const current = await db.one("select id from green.access_roles where legacy_role_id=$1", [legacyId]);
    let name = String(role.title ?? "").trim() || `Papel ${legacyId}`;
    if (await db.one("select 1 from green.access_roles where green.fold(name)=green.fold($1) and not deleted and legacy_role_id is distinct from $2", [name, legacyId])) name = `${name} (legado ${legacyId})`;
    const data = { name, permissions: JSON.stringify(access.permissions), scopes: JSON.stringify(access.scopes), scopes_inherited: true, deleted: false };
    const id = current ? Number(current.id) : await db.insert("access_roles", { ...data, legacy_role_id: legacyId });
    if (current) await db.update("access_roles", id, data);
    map.set(legacyId, id);
    report.cargos.importados++;

    const denied = NEWLY_ENFORCED.filter((key) => permissions[key] === "");
    if (denied.length && headcount.get(legacyId)) {
      report.avisos.push(`cargo "${name}" (${headcount.get(legacyId)} pessoa(s)) passa a bloquear o que o sistema antigo não conferia: ${denied.map((k) => PERMISSION_LABELS[k]).join("; ")}`);
    }
  }
  return map;
}

/** Perfis a partir dos usuários do sistema antigo. A coluna de senha nunca é lida. */
async function importUsers(db: Db, dump: Map<string, DumpTable>, prefix: string, prepared: Map<string, Record_[]>, report: MigrationReport) {
  const users = records(dump.get(`${prefix}users`));
  report.usuarios.lidos = users.length;
  if (!users.length) report.bloqueios.push("a exportação não traz a tabela de usuários: não há como preservar responsáveis e permissões");

  const referenced = new Set<number>();
  for (const rows of prepared.values()) for (const row of rows) for (const column of USER_COLUMNS) if (Number(row[column]) > 0) referenced.add(Number(row[column]));

  const wanted = users
    .filter((u) => (u.user_type === "staff" && u.deleted !== "1") || referenced.has(Number(u.id)))
    .sort((a, b) => Number(a.id) - Number(b.id));
  const roleMap = await importRoles(db, dump, prefix, wanted, report);

  const existing = await db.query("select id, legacy_user_id, lower(email) as email, deleted from green.profiles");
  const byLegacy = new Map(existing.filter((p) => p.legacy_user_id).map((p) => [Number(p.legacy_user_id), Number(p.id)]));
  const byEmail = new Map(existing.filter((p) => !p.legacy_user_id && !p.deleted).map((p) => [p.email as string, Number(p.id)]));
  const taken = new Set(existing.map((p) => Number(p.id)));
  let next = Math.max(0, ...taken, ...referenced, ...users.map((u) => Number(u.id)));
  const map = new Map<number, number>();
  const emails = new Set<string>();

  for (const user of wanted) {
    const legacyId = Number(user.id);
    const email = (user.email ?? "").trim().toLowerCase() || `sem-email-${legacyId}@invalido.local`;
    const deleted = user.deleted === "1";
    if (!deleted && emails.has(email)) {
      report.bloqueios.push(`usuários ativos com o mesmo e-mail: id legado ${legacyId}`);
      continue;
    }
    if (!deleted) emails.add(email);

    const roleId = roleMap.get(Number(user.role_id)) ?? null;
    // Sem cargo, o sistema antigo liberava o que não era estrito: a pessoa mantém o que via.
    const alone = roleId || user.is_admin === "1" || user.user_type !== "staff" ? null : preservedAccess({});
    const data = [
      user.first_name ?? "",
      user.last_name ?? "",
      email,
      user.user_type === "staff" ? "staff" : "client",
      user.is_admin === "1",
      user.status === "inactive" || deleted ? "inactive" : "active",
      // As permissões ficam no cargo; a pessoa começa sem exceções.
      JSON.stringify(alone?.permissions ?? {}),
      roleId,
      deleted,
      JSON.stringify(alone?.scopes ?? {}),
      !!alone,
    ];

    let id = byLegacy.get(legacyId);
    if (id !== undefined) {
      await db.query(
        "update green.profiles set first_name=$1, last_name=$2, email=$3, user_type=$4, is_admin=$5, status=$6, permissions=$7, role_id=$8, deleted=$9, scopes=$10, scopes_inherited=$11 where id=$12",
        [...data, id],
      );
    } else if (!deleted && byEmail.has(email)) {
      id = byEmail.get(email)!;
      await db.query("update green.profiles set legacy_user_id=$1 where id=$2", [legacyId, id]);
      report.avisos.push(`usuário legado ${legacyId} ligado ao perfil ${id} já existente (mesmo e-mail); permissões do perfil novo mantidas`);
    } else {
      id = taken.has(legacyId) ? ++next : legacyId;
      await db.query(
        `insert into green.profiles (first_name, last_name, email, user_type, is_admin, status, permissions, role_id, deleted, scopes, scopes_inherited, id, legacy_user_id)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [...data, id, legacyId],
      );
    }
    taken.add(id);
    map.set(legacyId, id);
    report.usuarios.importados++;
  }

  // Tradução das referências. Um autor que não existe mais não pode virar outra pessoa.
  const dangling = new Set<number>();
  for (const rows of prepared.values()) {
    for (const row of rows) {
      for (const column of USER_COLUMNS) {
        const legacyId = Number(row[column]);
        if (!(legacyId > 0)) continue;
        const id = map.get(legacyId);
        if (id !== undefined) row[column] = id;
        else {
          dangling.add(legacyId);
          if (taken.has(legacyId)) row[column] = null;
        }
      }
    }
  }
  if (dangling.size) report.avisos.push(`referências a usuários inexistentes na exportação (ids legados): ${[...dangling].slice(0, 20).join(", ")}`);
  await db.query("select setval(pg_get_serial_sequence('green.profiles','id'), greatest($1::bigint, (select coalesce(max(id),1) from green.profiles)))", [next]);
  return map;
}

/** Numa nova carga, registros que só existem no destino indicam uso do sistema novo. */
async function checkTargetOnly(db: Db, prepared: Map<string, Record_[]>, decisions: Decisions, report: MigrationReport) {
  const found: string[] = [];
  for (const { name } of SPECS) {
    const extra = await db.query(`select id from green.${name} where not (id = any($1::bigint[])) order by id limit 10`, [prepared.get(name)!.map((r) => r.id)]);
    if (extra.length) found.push(`green_${name}: ids ${extra.map((r) => r.id).join(", ")}`);
  }
  if (!found.length) return;
  const message = `destino tem registros que não existem na exportação: ${found.join("; ")}`;
  if (decisions.destino_com_registros_novos === "manter") report.avisos.push(`${message} (mantidos)`);
  else report.bloqueios.push(`${message} (decisão "destino_com_registros_novos")`);
}

async function upsert(db: Db, table: string, rows: Record_[], report: MigrationReport) {
  if (!rows.length) return;
  const stats = report.tabelas[table]!;
  const names = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const list = names.map((n) => `"${n}"`).join(",");
  const updates = names.filter((n) => n !== "id");
  const sql = `with written as (
      insert into green.${table} as t (${list})
      select ${list} from jsonb_populate_recordset(null::green.${table}, $1::jsonb)
      on conflict (id) do update set ${updates.map((n) => `"${n}"=excluded."${n}"`).join(",")}
      where (${updates.map((n) => `t."${n}"`).join(",")}) is distinct from (${updates.map((n) => `excluded."${n}"`).join(",")})
      returning (xmax = 0) as inserted)
    select count(*) filter (where inserted)::int as inserted, count(*) filter (where not inserted)::int as updated from written`;

  const write = async (batch: Record_[]) => {
    await db.query("savepoint lote");
    try {
      const result = (await db.one(sql, [JSON.stringify(batch)]))!;
      await db.query("release savepoint lote");
      stats.gravados += result.inserted;
      stats.atualizados += result.updated;
      stats.inalterados += batch.length - result.inserted - result.updated;
      return null;
    } catch (error) {
      await db.query("rollback to savepoint lote");
      return error as { code?: string; constraint?: string };
    }
  };

  for (let start = 0; start < rows.length; start += 500) {
    const batch = rows.slice(start, start + 500);
    if (!(await write(batch))) continue;
    // O lote falhou: grava um a um para apontar os registros recusados.
    for (const row of batch) {
      const error = await write([row]);
      if (error) {
        stats.ignorados++;
        report.bloqueios.push(`green_${table} id ${row.id} recusado pelo banco (${error.constraint ?? error.code})`);
      }
    }
  }
}

/** Conta e soma a origem (já convertida) e o destino pelos mesmos grupos. */
async function reconcile(db: Db, prepared: Map<string, Record_[]>, report: MigrationReport) {
  const sums: { name: string; table: string; keys: [sql: string, js: (r: Record_) => unknown][]; values: string[] }[] = [
    {
      name: "vendas por competência, situação e consultor",
      table: "sales",
      keys: [["to_char(sale_date,'YYYY-MM')", (r) => String(r.sale_date).slice(0, 7)], ["status", (r) => r.status], ["consultant_id", (r) => r.consultant_id], ["deleted", (r) => r.deleted ?? false]],
      values: ["sale_value"],
    },
    {
      name: "comissões por competência, tipo e situação",
      table: "commission_installments",
      keys: [["due_year", (r) => r.due_year], ["due_month", (r) => Number(r.due_month)], ["commission_type", (r) => r.commission_type ?? "comissao"], ["status", (r) => r.status ?? "Previsto"], ["deleted", (r) => r.deleted ?? false]],
      values: ["expected_amount", "received_amount"],
    },
    { name: "investimento por campanha", table: "ad_campaigns", keys: [["id", (r) => r.id]], values: ["spend"] },
    {
      name: "leads por status, responsável e campanha",
      table: "leads",
      keys: [["status_id", (r) => r.status_id], ["owner_id", (r) => r.owner_id], ["campaign_id", (r) => r.campaign_id], ["deleted", (r) => r.deleted ?? false]],
      values: [],
    },
    { name: "leads do Meta por campanha e processamento", table: "meta_raw_leads", keys: [["campaign_name", (r) => r.campaign_name], ["process_status", (r) => r.process_status]], values: [] },
  ];

  for (const { name, table, keys, values } of sums) {
    const rows = prepared.get(table)!;
    const expected = new Map<string, Decimal[]>();
    for (const row of rows) {
      const key = keys.map(([, js]) => String(js(row) ?? "")).join(" | ");
      const total = expected.get(key) ?? [new Decimal(0), ...values.map(() => new Decimal(0))];
      expected.set(key, [total[0]!.plus(1), ...values.map((v, i) => total[i + 1]!.plus(row[v] ?? 0))]);
    }
    const select = [
      `concat_ws(' | ', ${keys.map(([sql]) => `coalesce((${sql})::text,'')`).join(", ")}) as key`,
      "count(*)::text as n",
      ...values.map((v, i) => `coalesce(sum(${v}),0)::text as v${i}`),
    ];
    const actual = await db.query(`select ${select.join(", ")} from green.${table} where id = any($1::bigint[]) group by 1`, [rows.map((r) => r.id)]);

    const differences: string[] = [];
    const seen = new Set<string>();
    for (const group of actual) {
      seen.add(group.key);
      const source = expected.get(group.key);
      const target = [group.n, ...values.map((_, i) => group[`v${i}`])];
      if (!source || source.some((value, i) => !value.equals(target[i]!))) differences.push(`${group.key}: origem ${source?.join(" / ") ?? "ausente"}, destino ${target.join(" / ")}`);
    }
    for (const key of expected.keys()) if (!seen.has(key)) differences.push(`${key}: ausente no destino`);
    report.somas.push({ nome: name, grupos: expected.size, confere: !differences.length, diferencas: differences.slice(0, 20) });
    if (differences.length) report.bloqueios.push(`diferença na conciliação de ${name}`);
  }
}
