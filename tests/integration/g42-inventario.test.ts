/**
 * G42 · o inventário de dados acompanha o banco. Tabela nova sem finalidade, retenção e quem lê, coluna com nome de
 * dado pessoal sem classificação, coluna declarada que não existe e documento desatualizado fazem o teste falhar.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { privacyInventory as inventory } from "@green/db";
import { createTestApp, type TestApp } from "../support/app";

let t: TestApp;
let columns: Map<string, Set<string>>;
beforeAll(async () => {
  t = await createTestApp();
  const rows = await t.owner.query<{ table_name: string; column_name: string }>(
    "select table_name, column_name from information_schema.columns where table_schema = 'green' order by table_name, ordinal_position",
  );
  columns = new Map();
  for (const row of rows) (columns.get(row.table_name) ?? columns.set(row.table_name, new Set()).get(row.table_name)!).add(row.column_name);
});
afterAll(async () => t.close());

describe("G42 · inventário de dados", () => {
  it("toda tabela do schema green tem entrada, e nenhuma entrada é de tabela que não existe", () => {
    const declared = inventory.PRIVACY_INVENTORY.map((entry) => entry.table).sort();
    expect([...columns.keys()].sort()).toEqual(declared);
    expect(new Set(declared).size).toBe(declared.length);
  });

  it("cada entrada diz finalidade, quem lê e retenção, e a retenção nunca finge ter expurgo", () => {
    for (const entry of inventory.PRIVACY_INVENTORY) {
      expect(entry.purpose.length, `${entry.table}: finalidade`).toBeGreaterThan(15);
      expect(entry.reads.length, `${entry.table}: quem lê`).toBeGreaterThan(10);
      expect(entry.retention.rule.length, `${entry.table}: retenção`).toBeGreaterThan(10);
      expect(["em_vigor", "proposta", "a_definir"], `${entry.table}: estado da retenção`).toContain(entry.retention.status);
      expect(entry.classes.length, `${entry.table}: classes`).toBeGreaterThan(0);
      // Quem guarda dado de pessoa não pode ter retenção "em vigor" sem rotina que a faça.
      if (entry.classes.some((kind) => ["pessoa", "contato", "vidas"].includes(kind)) && entry.table !== "local_credentials" && entry.table !== "import_previews") {
        expect(entry.retention.status, `${entry.table}: dado de pessoa sem rotina de expurgo`).not.toBe("em_vigor");
      }
    }
  });

  it("toda coluna declarada existe e toda coluna com nome de dado pessoal foi classificada ou revisada", () => {
    for (const entry of inventory.PRIVACY_INVENTORY) {
      const real = columns.get(entry.table)!;
      const mentioned = [...Object.keys(entry.sensitive), ...Object.keys(entry.reviewed ?? {})];
      expect(mentioned.filter((column) => !real.has(column)), `${entry.table}: colunas declaradas que não existem`).toEqual([]);
      expect(Object.keys(entry.sensitive).filter((column) => entry.reviewed && column in entry.reviewed), `${entry.table}: coluna nos dois grupos`).toEqual([]);
      const unclassified = [...real].filter((column) => inventory.PII_COLUMN.test(column) && !mentioned.includes(column));
      expect(unclassified, `${entry.table}: colunas com nome de dado pessoal sem classificação`).toEqual([]);
    }
  });

  it("as classes de cada tabela cobrem as classes das colunas sensíveis", () => {
    const missing = inventory.PRIVACY_INVENTORY.flatMap((entry) =>
      [...new Set(Object.values(entry.sensitive))].filter((kind) => !entry.classes.includes(kind)).map((kind) => `${entry.table}: ${kind}`),
    );
    expect(missing, "classe usada em coluna e ausente da lista de classes da tabela").toEqual([]);
  });

  it("o cofre, as credenciais e a trilha são classificados como tal, e o que guarda vidas está nomeado", () => {
    const by = Object.fromEntries(inventory.PRIVACY_INVENTORY.map((entry) => [entry.table, entry]));
    expect(by.password_vault!.sensitive).toMatchObject({ encrypted_password: "segredo", login_username: "segredo" });
    expect(by.local_credentials!.sensitive).toEqual({ password_hash: "segredo" });
    expect(by.audit_logs!.sensitive).toEqual({ old_data: "auditoria", new_data: "auditoria" });
    expect(by.lead_lives!.sensitive).toMatchObject({ name: "vidas", age: "vidas", birth_date: "vidas" });
    expect(by.leads!.sensitive).toMatchObject({ ages_text: "vidas", preferred_hospital_text: "vidas", notes: "observacao" });
  });

  it("docs/PRIVACIDADE.md é o que o inventário gera (rode pnpm privacidade)", () => {
    const file = readFileSync(new URL("../../docs/PRIVACIDADE.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    expect(file).toBe(inventory.renderPrivacyDocument());
    // Decisões que dependem de pessoas, escritas no documento.
    expect(file).toContain("Decisões pendentes com o responsável por privacidade");
    expect(file).toContain("Pedidos de titulares");
  });
});
