/**
 * D01–D29: cada tabela do legado existe no PostgreSQL com todas as colunas (CREATE e ALTER dos
 * instaladores) e, depois da carga da massa sintética, conserva todas as linhas com o mesmo id.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrateLegacy, parseDump } from "@green/db";
import { buildLegacySample, SAMPLE_LEGACY_KEY } from "../../scripts/legacy-sample";
import { createTestDatabase, VAULT_KEY_1 } from "../support/app";
import { columnsFromReference, FIXTURE, hasReference } from "../support/legacy-schema";

const TABLES = [
  "clients", "client_contacts", "operators", "lead_statuses", "sources", "leads", "interactions", "lead_lives", "tasks", "audit_logs",
  "plans", "quotes", "quote_options", "sales", "commission_installments", "sale_implantation_checklist", "import_batches", "import_rows",
  "password_vault", "ad_campaigns", "ad_sets", "ads", "commission_grades", "commission_grade_versions", "commission_rules",
  "commission_rule_installments", "meta_raw_leads", "meta_sync_runs", "meta_webhook_events",
];
const cases = TABLES.map((name, i) => [`D${String(i + 1).padStart(2, "0")}`, name] as const);

const legacy = JSON.parse(readFileSync(FIXTURE, "utf8")) as Record<string, string[]>;
const dump = buildLegacySample();
let database: Awaited<ReturnType<typeof createTestDatabase>>;

beforeAll(async () => {
  database = await createTestDatabase();
  const report = await migrateLegacy(database.owner, dump, { legacyKey: SAMPLE_LEGACY_KEY, vaultKeys: `1:${VAULT_KEY_1}` });
  expect(report.bloqueios).toEqual([]);
});
afterAll(async () => database.close());

describe("D01–D29 · esquema e carga", () => {
  it("a lista cobre as 29 tabelas do legado", () => {
    expect(Object.keys(legacy).sort()).toEqual(TABLES.map((t) => `green_${t}`).sort());
  });

  it.skipIf(!hasReference())("a lista de colunas confere com os instaladores de referencia/", () => {
    expect(columnsFromReference()).toEqual(legacy);
  });

  it.each(cases)("%s · green.%s tem as colunas do legado e recebe todas as linhas", async (_id, name) => {
    const columns = (await database.owner.query("select column_name from information_schema.columns where table_schema='green' and table_name=$1", [name])) as { column_name: string }[];
    const existing = new Set(columns.map((c) => c.column_name));
    expect(legacy[`green_${name}`]!.filter((column) => !existing.has(column))).toEqual([]);

    const source = [...parseDump(dump)].find(([table]) => table.endsWith(`green_${name}`))![1];
    const ids = source.rows.map((row) => Number(row[source.columns.indexOf("id")]));
    expect(ids.length).toBeGreaterThan(0);
    const loaded = await database.owner.one(`select count(*)::int as n from green.${name} where id = any($1::bigint[])`, [ids]);
    expect(loaded!.n).toBe(ids.length);
  });
});
