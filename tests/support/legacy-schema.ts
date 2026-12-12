/** Colunas do banco legado, lidas dos Database/install.sql (CREATE TABLE mais ADD COLUMN). */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const INSTALLERS = ["referencia/plugins/Green_crm/Database/install.sql", "referencia/plugins/Green_meta_leads/Database/install.sql"];
export const FIXTURE = "tests/fixtures/colunas-legado.json";
export const hasReference = () => INSTALLERS.every((file) => existsSync(file));

export function columnsFromReference(): Record<string, string[]> {
  const tables: Record<string, string[]> = {};
  const add = (table: string, column: string) => {
    const columns = (tables[table] ??= []);
    if (!columns.includes(column)) columns.push(column);
  };
  for (const file of INSTALLERS) {
    const sql = readFileSync(file, "utf8");
    for (const [, table, body] of sql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?`\{dbprefix\}(green_\w+)`\s*\(([\s\S]*?)\n\)/gi)) {
      for (const [, column] of body!.matchAll(/^\s*`(\w+)`/gm)) add(table!, column!);
    }
    for (const [, table, body] of sql.matchAll(/ALTER TABLE `\{dbprefix\}(green_\w+)`([\s\S]*?);/gi)) {
      for (const [, column] of body!.matchAll(/ADD COLUMN (?:IF NOT EXISTS )?`(\w+)`/gi)) add(table!, column!);
    }
  }
  return tables;
}

// `tsx tests/support/legacy-schema.ts` regrava a lista usada pelos testes.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync(FIXTURE, `${JSON.stringify(columnsFromReference(), null, 2)}\n`);
}
