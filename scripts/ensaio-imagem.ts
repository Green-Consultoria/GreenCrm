/**
 * Ensaio da imagem Docker (G43): pnpm ensaio:imagem
 *
 * Constrói a imagem do Dockerfile e a sobe num ambiente limpo: rede e PostgreSQL novos, migração aplicada pela própria imagem,
 * web e worker em contêineres separados. Confere o conteúdo da imagem (sem node_modules, referência, testes nem segredo; usuário
 * sem privilégio), a falha controlada de uma migração quebrada, a saúde do web e do worker e a independência dos dois.
 *
 * Precisa do Docker. Sem ele, não executa nada e termina com código 3: ausência de prova não é aprovação. Usa só dado
 * sintético e apaga tudo o que criou (contêineres, rede e imagem de ensaio). Não publica a imagem em lugar nenhum.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const docker = (args: string[], input?: string) => {
  const result = spawnSync("docker", args, { encoding: "utf8", input });
  return { status: result.status ?? 1, out: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim() };
};

if (docker(["version", "--format", "{{.Server.Version}}"]).status !== 0) {
  console.error("Docker indisponível neste ambiente: o ensaio da imagem NÃO foi executado. Rode onde houver Docker (o job \"imagem\" do CI faz isso).");
  process.exit(3);
}

let failures = 0;
const check = (passed: boolean, name: string, detail: unknown = "") => {
  if (!passed) failures++;
  console.log(`${passed ? "OK   " : "FALHA"} ${name}${passed || detail === "" ? "" : `: ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
};
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// Passo de 1 s: as rotas de saúde têm limite de 120 por minuto (G41) e um laço mais rápido receberia 429, não o estado.
async function until(test: () => Promise<boolean> | boolean, ms = 60_000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(1000)) if (await Promise.resolve(test()).catch(() => false)) return true;
  return false;
}

const tag = `${process.pid}`;
const image = `green-ensaio:${tag}`;
const network = `green-ensaio-${tag}`;
const names = { db: `green-ensaio-db-${tag}`, web: `green-ensaio-web-${tag}`, worker: `green-ensaio-worker-${tag}` };
const work = mkdtempSync(join(tmpdir(), "green-imagem-"));
const secrets = { vault: randomBytes(32).toString("base64"), local: randomBytes(48).toString("base64url") };
const sql = (database: string, statement: string) => docker(["exec", "-i", names.db, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-At", "-c", statement]);
const owner = "postgres://dono:dono@" + names.db + ":5432/green";
const login = (user: string, password: string) => `postgres://${user}:${password}@${names.db}:5432/green`;
const runImage = (env: Record<string, string>, args: string[], extra: string[] = []) =>
  docker(["run", "--rm", "--network", network, ...Object.entries(env).flatMap(([key, value]) => ["-e", `${key}=${value}`]), ...extra, image, ...args]);

try {
  const build = docker(["build", "-t", image, "."]);
  check(build.status === 0, "docker build do Dockerfile do repositório", build.out.split("\n").slice(-8).join("\n"));
  if (build.status !== 0) throw new Error("sem imagem, nada a ensaiar");

  // O que a imagem contém.
  check(docker(["image", "inspect", image, "--format", "{{.Config.User}}"]).out === "node", "a imagem roda com o usuário node, não como administrador");
  check(docker(["run", "--rm", "--entrypoint", "id", image, "-u"]).out !== "0", "o processo não tem uid 0");
  check(docker(["run", "--rm", "--entrypoint", "ls", image, "-A", "/app"]).out.split("\n").sort().join(",") === "dist,supabase", "só dist e supabase/migrations em /app");
  const absent = docker(["run", "--rm", "--entrypoint", "sh", image, "-c", "test ! -e /app/node_modules && test ! -e /app/.env && test ! -e /app/referencia && test ! -e /app/tests && test ! -e /app/docs && test ! -e /app/Green_Proxima_Fase"]);
  check(absent.status === 0, "sem node_modules, .env, referência, testes, docs nem planejamento", absent.out);
  check(docker(["run", "--rm", "--entrypoint", "ls", image, "/app/dist"]).out.split("\n").filter((f) => f.endsWith(".js")).length >= 8, "os pontos de entrada estão em dist (api, worker, migrate, seed, preflight…)");

  // Ambiente limpo.
  check(docker(["network", "create", network]).status === 0, "rede nova");
  const db = docker(["run", "-d", "--name", names.db, "--network", network, "-e", "POSTGRES_PASSWORD=postgres", "postgres:17-alpine"]);
  check(db.status === 0, "PostgreSQL novo", db.out);
  check(await until(() => docker(["exec", names.db, "pg_isready", "-U", "postgres"]).status === 0, 60_000), "PostgreSQL aceita conexões");
  await wait(2000);
  const setup = [
    "create role anon nologin", "create role authenticated nologin", "create role dono login createrole password 'dono'", "create database green owner dono",
  ].map((statement) => sql("postgres", statement));
  check(setup.every((result) => result.status === 0), "papéis do provedor e banco do dono criados", setup.find((result) => result.status)?.out);

  // Falha controlada: uma migração quebrada não deixa meia migração, nem tira o que já estava aplicado.
  const bad = join(work, "0999_quebra.sql");
  writeFileSync(bad, "create table green.parcial (id int);\nselect 1/0;\n");
  const first = runImage({ MIGRATION_DATABASE_URL: owner }, ["node", "dist/migrate.js"]);
  check(first.status === 0 && first.out.includes("0021_operacao_segura.sql"), "migrações aplicadas pela própria imagem, por um dono sem superusuário", first.out);
  const broken = runImage({ MIGRATION_DATABASE_URL: owner }, ["node", "dist/migrate.js"], ["-v", `${bad}:/app/supabase/migrations/0999_quebra.sql:ro`]);
  check(broken.status !== 0 && broken.out.includes("Falha na migração 0999_quebra.sql"), "migração quebrada: o comando falha com o nome do arquivo", broken.out);
  check(!broken.out.includes("dono:dono") && !broken.out.includes("postgres://"), "a mensagem de falha não traz a URL do banco");
  check(sql("green", "select to_regclass('green.parcial') is null").out === "t", "nada da migração quebrada ficou no banco");
  check(runImage({ MIGRATION_DATABASE_URL: owner }, ["node", "dist/migrate.js"]).out.includes("Nenhuma migração pendente"), "repetir sem o arquivo quebrado não encontra nada pendente");
  check(runImage({ MIGRATION_DATABASE_URL: owner }, ["node", "dist/seed.js"]).status === 0, "catálogos iniciais");
  const logins = [
    "create role green_web login password 'web' in role green_api", "create role green_queue login password 'fila' in role green_worker",
    "alter role green_web set search_path = green, public", "alter role green_queue set search_path = green, public",
  ].map((statement) => sql("green", statement));
  check(logins.every((result) => result.status === 0), "um login por processo, como no guia de publicação", logins.find((result) => result.status)?.out);

  // Web e worker, cada um no seu contêiner, com o seu login e só com as suas variáveis.
  const start = (name: string, env: Record<string, string>, args: string[], publish: string[] = []) =>
    docker(["run", "-d", "--name", name, "--network", network, ...publish, ...Object.entries(env).flatMap(([key, value]) => ["-e", `${key}=${value}`]), image, ...args]);
  const webEnv = {
    NODE_ENV: "test", HOST: "0.0.0.0", PORT: "3000", DATABASE_URL: login("green_web", "web"), AUTH_MODE: "local", LOCAL_AUTH_SECRET: secrets.local,
    VAULT_KEYS: `1:${secrets.vault}`, WORKER_STALE_SECONDS: "30",
  };
  const workerEnv = { NODE_ENV: "production", DATABASE_URL: login("green_queue", "fila"), META_PAGE_ID: "1", WORKER_INTERVAL_SECONDS: "1" };
  check(start(names.web, webEnv, ["node", "dist/api.js"], ["-p", "127.0.0.1::3000"]).status === 0, "contêiner do web");
  const port = () => docker(["port", names.web, "3000/tcp"]).out.split("\n")[0]!.split(":").pop();
  const get = async (path: string) => (await fetch(`http://127.0.0.1:${port()}${path}`)).status;
  check(await until(async () => (await get("/health")) === 200), "web: /health 200 com o banco migrado", docker(["logs", names.web]).out.split("\n").slice(-6).join("\n"));
  check((await get("/api/me")) === 401, "web: rota autenticada sem sessão responde 401");
  check((await get("/green_crm/leads")) === 200, "web: entrega a tela por endereço profundo");
  check((await get("/health/worker")) === 503, "sem worker iniciado, /health/worker acusa (503)");

  check(start(names.worker, workerEnv, ["node", "dist/worker.js"]).status === 0, "contêiner do worker, na mesma imagem e com outro comando");
  check(await until(async () => (await get("/health/worker")) === 200, 45_000), "worker no ar: /health/worker 200", docker(["logs", names.worker]).out.split("\n").slice(-6).join("\n"));

  // Independência.
  const beat = () => sql("green", "select extract(epoch from beat_at)::bigint from green.worker_heartbeats").out;
  const before = beat();
  check(docker(["stop", names.web]).status === 0, "web parado");
  check(await until(() => beat() !== before, 20_000), "com o web parado, o worker continua gravando o sinal");
  check(docker(["start", names.web]).status === 0, "web iniciado de novo");
  check(await until(async () => (await get("/health")) === 200), "web de volta sem reiniciar o worker");
  check(docker(["stop", names.worker]).status === 0, "worker parado");
  check((await get("/health")) === 200, "com o worker parado, /health do web segue 200");
  check(await until(async () => (await get("/health/worker")) === 503, 75_000), "com o worker parado, /health/worker vira 503 (limite de 30 s)");
  check((await get("/health")) === 200, "e o /health do web continua 200: o deploy não cai por causa da fila");
  check(docker(["start", names.worker]).status === 0, "worker iniciado de novo");
  check(await until(async () => (await get("/health/worker")) === 200, 45_000), "worker de volta: /health/worker 200");

  const logs = docker(["logs", names.web]).out + docker(["logs", names.worker]).out;
  check(!logs.includes(secrets.local) && !logs.includes(secrets.vault) && !logs.includes("postgres://"), "logs dos dois contêineres sem segredo nem URL do banco");
} catch (error) {
  check(false, "o ensaio parou", (error as Error).message);
} finally {
  for (const name of Object.values(names)) docker(["rm", "-f", name]);
  docker(["network", "rm", network]);
  docker(["rmi", "-f", image]);
  rmSync(work, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} falha(s).` : "\nEnsaio da imagem concluído sem falhas.");
process.exitCode = failures ? 1 : 0;
