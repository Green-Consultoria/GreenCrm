/** Entrada hostil ou malformada em qualquer rota de gravação é recusada sem erro interno (A9 da auditoria). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ACCESS } from "../../apps/api/src/access";
import { createTestApp, type Session, type TestApp } from "../support/app";

let t: TestApp;
let admin: Session;

beforeAll(async () => {
  t = await createTestApp();
  admin = await t.admin();
});
afterAll(async () => t.close());

const nested = { a: { b: [1] } };
const FIELDS = [
  "id", "lead_id", "client_id", "sale_id", "quote_id", "grade_id", "grade_version_id", "rule_id", "operator_id", "plan_id", "status_id", "owner_id", "responsible_id",
  "name", "title", "email", "phone", "document_number", "description", "notes", "password", "permissions", "exceptions", "role_id", "installments", "items",
  "sale_date", "sale_value", "monthly_value", "amount", "received_amount", "paid_at", "due_date", "valid_from", "age", "status", "type", "kind", "version_name", "first_name", "subject",
];
const fill = (value: unknown) => Object.fromEntries(FIELDS.map((field) => [field, value]));
const BODIES: [string, unknown][] = [
  ["vazio", {}],
  ["lista", [1, 2, 3]],
  ["texto", "x"],
  ["nulos", fill(null)],
  ["objetos", fill(nested)],
  ["listas", fill([null, "x", 1e99])],
  ["números enormes", fill(1e99)],
  ["textos longos", fill("á".repeat(5000))],
  ["byte nulo", fill("a\u0000b")],
  ["datas impossíveis", fill("2026-02-31T99:99")],
  ["negativos", fill(-1)],
  ["booleanos", fill(true)],
];

describe("A9 · nenhuma rota de gravação quebra com entrada malformada", () => {
  const routes = Object.keys(ACCESS).filter((key) => !key.startsWith("GET "));

  it("há rotas para testar", () => expect(routes.length).toBeGreaterThan(50));

  it.each(routes)("%s", async (key) => {
    const [method, url] = key.split(" ") as ["POST" | "DELETE", string];
    const failures: string[] = [];
    for (const id of ["1", "999999999999999999", "abc"]) {
      const path = url.replace(":kind", "campaigns").replace(/:\w+/g, id);
      for (const [name, body] of BODIES) {
        const response = await t.app.inject({
          method, url: path, headers: { authorization: `Bearer ${admin.token}`, "content-type": "application/json" }, payload: JSON.stringify(body),
        });
        if (response.statusCode >= 500 || response.statusCode === 401) failures.push(`${path} · ${name} → ${response.statusCode}`);
      }
      if (!url.includes(":")) break;
    }
    expect(failures).toEqual([]);
  });

  it("consultas com filtros malformados também não quebram", async () => {
    const failures: string[] = [];
    const filters = ["id", "lead_id", "status", "search", "date_from", "date_to", "due_month", "due_year", "operator_id", "consultant_id", "year", "month", "current_paid_min"];
    for (const key of Object.keys(ACCESS).filter((k) => k.startsWith("GET "))) {
      const path = key.slice(4).replace(":kind", "ads").replace(/:\w+/g, "999999999999999999");
      for (const value of ["abc", "999999999999999999", "2026-02-31", "%00", "'"]) {
        for (const query of [filters.map((f) => `${f}=${value}`).join("&"), `id=${value}&id=1`, `search[]=${value}`]) {
          const response = await t.app.inject({ method: "GET", url: `${path}?${query}`, headers: { authorization: `Bearer ${admin.token}` } });
          if (response.statusCode >= 500) failures.push(`${path}?${query.slice(0, 40)} → ${response.statusCode}`);
        }
      }
    }
    expect(failures).toEqual([]);
  }, 60_000);

  it("objetos e listas não viram texto no banco", async () => {
    const columns = await t.owner.query(
      "select table_name, column_name from information_schema.columns where table_schema='green' and data_type in ('text', 'character varying')",
    );
    const dirty: string[] = [];
    for (const { table_name, column_name } of columns) {
      const row = await t.owner.one(`select count(*) as n from green."${table_name}" where "${column_name}" like '%[object Object]%'`);
      if (Number(row!.n)) dirty.push(`${table_name}.${column_name}`);
    }
    expect(dirty).toEqual([]);
  });
});
