/**
 * Executa os testes registrando as chamadas de cada caso e preenche progresso/itens.json.
 * Uso: npm run evidencias            (roda build, Vitest e Playwright)
 *      npm run evidencias -- --reusar (só reprocessa a última execução)
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DISPENSADOS, JORNADAS, ROTAS, VIEWS } from "./evidencias-mapa.mjs";

process.chdir(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const out = ".tmp/evidencias";
const VITEST = `${out}/vitest.json`;
const E2E = `${out}/e2e.json`;

function run(command, env = {}) {
  console.log(`> ${command}`);
  const result = spawnSync(command, { shell: true, stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, ...env } });
  if (result.status !== 0) console.warn(`comando terminou com código ${result.status}; os casos com falha ficam pendentes`);
}

if (!process.argv.includes("--reusar")) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  run(`npx vitest run --reporter=json --outputFile=${VITEST}`, { ROUTE_LOG: resolve(out, "vitest.jsonl") });
  run("npm run build");
  run("npx playwright test --reporter=json", { ROUTE_LOG: resolve(out, "e2e.jsonl"), PLAYWRIGHT_JSON_OUTPUT_NAME: E2E });
}

const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const lines = (file) => readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const local = (file) => relative(process.cwd(), file).replaceAll("\\", "/");
const flat = (name) => String(name).replaceAll(" > ", " ");
const normalize = (path) => path.replace(/\/\d+(?=\/|$)/g, "/:id").replace(/\/[0-9a-f]{8}-[0-9a-f-]{27}(?=\/|$)/g, "/:uuid");

/** Cada execução de caso: arquivo, nome, resultado e chamadas com resposta abaixo de 400. */
const cases = [];
for (const file of json(VITEST).testResults) {
  for (const test of file.assertionResults) cases.push({ file: local(file.name), name: flat(test.fullName), ok: test.status === "passed", calls: new Set() });
}
for (const entry of lines(`${out}/vitest.jsonl`)) {
  if (!entry.test || entry.status >= 400) continue;
  const owner = cases.find((c) => c.file === local(entry.file) && c.name.endsWith(flat(entry.test)));
  owner?.calls.add(`${entry.method} ${normalize(entry.path)}`);
}

const browser = [];
const walk = (suite) => {
  for (const spec of suite.specs ?? []) {
    for (const test of spec.tests) {
      const result = test.results.at(-1);
      browser.push({ file: `tests/e2e/${spec.file}`, name: spec.title, project: test.projectName, ok: result?.status === "passed", start: Date.parse(result?.startTime), calls: new Set() });
    }
  }
  for (const child of suite.suites ?? []) walk(child);
};
json(E2E).suites.forEach(walk);
// Um processo só (workers: 1): cada chamada pertence ao último caso iniciado antes dela.
browser.sort((a, b) => a.start - b.start);
for (const entry of lines(`${out}/e2e.jsonl`)) {
  if (entry.status >= 400) continue;
  const owner = browser.findLast((c) => c.start <= entry.at);
  owner?.calls.add(`${entry.method} ${normalize(entry.path)}`);
}
cases.push(...browser);

const matching = (file, part) => cases.filter((c) => c.file === file && c.name.includes(part));

function prove(destino, teste, parts) {
  for (const file of [destino, teste]) if (!existsSync(file)) return { falha: `arquivo ausente: ${file}` };
  const found = [];
  for (const [file, part] of parts) {
    const list = matching(file, part);
    if (!list.length) return { falha: `nenhum caso "${part}" em ${file}` };
    if (list.some((c) => !c.ok)) return { falha: `caso "${part}" falhou em ${file}` };
    found.push(...list);
  }
  return { found };
}

const summary = (found) => {
  const names = [...new Set(found.map((c) => c.name))];
  const files = [...new Set(found.map((c) => c.file))];
  const projects = [...new Set(found.map((c) => c.project).filter(Boolean))];
  return `${files.join(", ")}: ${names.map((n) => `«${n}»`).join("; ")} passou${projects.length ? ` (${projects.join(" e ")})` : ""}`;
};

const legacyRoutes = new Map(
  [...readFileSync("guia/ROTAS.md", "utf8").matchAll(/^\| (R\d{3}) \| ([^|]+) \| ([^|]+) \|/gm)].map((m) => [m[1], `${m[2].trim()} (${m[3].trim()})`]),
);
const legacyViews = new Map([...readFileSync("guia/TELAS.md", "utf8").matchAll(/^## (V\d{2}) · (\w+) \/ (\S+)/gm)].map((m) => [m[1], `${m[2]}/Views/${m[3]}`]));
const columns = json("tests/fixtures/colunas-legado.json");
const tables = [...readFileSync("guia/DADOS.md", "utf8").matchAll(/^\| (D\d{2}) \| (green_\w+) \|/gm)].map((m) => [m[1], m[2]]);
const migrations = ["0001_base", "0002_crm", "0003_meta"].map((name) => `supabase/migrations/${name}.sql`);

const results = new Map();
const validated = (id, destino, teste, evidencia) => results.set(id, { status: "validado", destino, teste, evidencia: `npm run evidencias · ${evidencia}` });
const pending = (id, evidencia) => results.set(id, { status: "pendente", destino: "", teste: "", evidencia });

for (const [id, [destino, teste, part, calls]] of Object.entries(ROTAS)) {
  const { found, falha } = prove(destino, teste, [[teste, part]]);
  const missing = found ? calls.filter((call) => !found.some((c) => c.calls.has(call))) : [];
  if (falha || missing.length) pending(id, falha ?? `chamada não observada no caso: ${missing.join(", ")}`);
  else validated(id, destino, teste, `${summary(found)} · observado: ${calls.join(", ")} · legado: ${legacyRoutes.get(id)}`);
}

for (const [id, [destino, teste, part]] of Object.entries(VIEWS)) {
  const { found, falha } = prove(destino, teste, [[teste, part]]);
  if (falha) pending(id, falha);
  else validated(id, destino, teste, `${summary(found)} · rótulos, colunas e ações de ${legacyViews.get(id)} conferidos no navegador; aparência não comparada com o legado em execução`);
}
for (const [id, note] of Object.entries(DISPENSADOS)) results.set(id, { status: "dispensado", destino: "", teste: "", evidencia: note });

for (const [id, table] of tables) {
  const name = table.replace("green_", "");
  const destino = migrations.find((file) => readFileSync(file, "utf8").includes(`create table green.${name} (`)) ?? "";
  const teste = "tests/integration/d01-d29-esquema.test.ts";
  const { found, falha } = prove(destino, teste, [[teste, `${id} ·`]]);
  if (falha) pending(id, falha);
  else validated(id, destino, teste, `${summary(found)} · ${columns[table].length} colunas do legado presentes em green.${name} e linhas sintéticas carregadas com os mesmos IDs`);
}

for (const [id, [destino, teste, parts, note]] of Object.entries(JORNADAS)) {
  const { found, falha } = prove(destino, teste, parts);
  if (falha) pending(id, falha);
  else validated(id, destino, teste, `${summary(found)}${note ? ` · ressalva: ${note}` : ""}`);
}

const items = json("progresso/itens.json");
const unknown = items.filter((item) => !results.has(item.id));
if (unknown.length) throw new Error(`IDs sem mapeamento: ${unknown.map((i) => i.id).join(", ")}`);
writeFileSync("progresso/itens.json", `${JSON.stringify(items.map((item) => ({ id: item.id, ...results.get(item.id) })), null, 2)}\n`);

const open = items.filter((item) => results.get(item.id).status !== "validado");
const dropped = open.filter((item) => results.get(item.id).status === "dispensado").length;
console.log(`${items.length - open.length} validados, ${dropped} dispensados, ${open.length - dropped} pendentes`);
for (const item of open) console.log(`  ${item.id}: ${results.get(item.id).evidencia}`);
