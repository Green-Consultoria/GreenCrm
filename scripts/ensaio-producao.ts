/**
 * Ensaio de publicação, todo local: pnpm ensaio:producao
 *
 * 1. monta o projeto a partir dos arquivos do Git, como o provedor faria (sem referência, testes ou dados);
 * 2. separa só o que vai para a imagem final (dist/ e supabase/migrations);
 * 3. migra um PostgreSQL novo com um dono sem superusuário (como no Supabase) e logins do docs/DEPLOY.md;
 * 4. sobe API e worker com NODE_ENV=production e confere o comportamento de fora.
 *
 * O Supabase Auth é representado por um servidor local de chaves. Nada sai da máquina, exceto o
 * download de pacotes que o cache do pnpm não tiver. Não substitui a homologação.
 */
import { execFile, execFileSync, execSync, spawn, type ChildProcess } from "node:child_process";
import { createHmac, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import pg from "pg";
import { freePort, startCluster } from "../tests/support/cluster";

const root = process.cwd();
const work = mkdtempSync(join(tmpdir(), "green-ensaio-"));
const build = join(work, "build");
const runtime = join(work, "runtime");
const processes: ChildProcess[] = [];
let failures = 0;

const check = (passed: boolean, name: string, detail: unknown = "") => {
  if (!passed) failures++;
  console.log(`${passed ? "OK   " : "FALHA"} ${name}${passed || detail === "" ? "" : `: ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
};

/** Regras simples do .dockerignore: prefixo de pasta ou arquivo, e "*.ext". */
function sources(): string[] {
  const rules = readFileSync(join(root, ".dockerignore"), "utf8").split(/\r?\n/).filter((l) => l && !l.startsWith("#"));
  const ignored = (file: string) =>
    rules.some((rule) => {
      if (rule.startsWith("**/")) return file.split("/").includes(rule.slice(3));
      if (rule.startsWith("*")) return file.endsWith(rule.slice(1));
      if (rule.endsWith("*")) return file.startsWith(rule.slice(0, -1));
      return file === rule || file.startsWith(`${rule}/`);
    });
  return execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter((f) => f && (f === ".env.example" || !ignored(f)));
}

/** Só as variáveis de que o sistema operacional precisa: nada do ambiente de quem roda o ensaio. */
const base = Object.fromEntries(["PATH", "Path", "SystemRoot", "TEMP", "TMP", "HOME", "USERPROFILE"].filter((k) => process.env[k]).map((k) => [k, process.env[k]!]));

// Assíncrono: a conferência pré-deploy consulta o servidor de chaves deste mesmo processo.
const run = promisify(execFile);
const node = async (script: string, env: Record<string, string>, args: string[] = []) =>
  (await run(process.execPath, [`dist/${script}`, ...args], { cwd: runtime, env: { ...base, ...env }, encoding: "utf8" })).stdout;

function start(script: string, env: Record<string, string>) {
  const child = spawn(process.execPath, [`dist/${script}`], { cwd: runtime, env: { ...base, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout!.on("data", (chunk) => (output += chunk));
  child.stderr!.on("data", (chunk) => (output += chunk));
  processes.push(child);
  return {
    output: () => output,
    stop: () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once("exit", () => resolve());
        child.kill("SIGTERM");
      }),
  };
}

// `step` de 1 s nas rotas de saúde: elas têm limite de 120 por minuto (G41) e um laço mais rápido receberia 429, não o estado.
async function until(test: () => Promise<boolean> | boolean, ms = 30_000, step = 200) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, step))) {
    if (await Promise.resolve(test()).catch(() => false)) return true;
  }
  return false;
}

async function sql(url: string, ...statements: string[]) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    let rows: any[] = [];
    for (const statement of statements) rows = (await client.query(statement)).rows;
    return rows;
  } finally {
    await client.end();
  }
}

let cluster: Awaited<ReturnType<typeof startCluster>> | undefined;
const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
const auth = createServer((request, response) => {
  if (request.url !== "/auth/v1/.well-known/jwks.json") return void response.writeHead(404).end();
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify({ keys: [{ ...keys.publicKey.export({ format: "jwk" }), kid: "ensaio", alg: "ES256", use: "sig" }] }));
});

try {
  console.log(`Pasta do ensaio: ${work}`);
  for (const file of sources()) {
    mkdirSync(dirname(join(build, file)), { recursive: true });
    cpSync(join(root, file), join(build, file));
  }
  execSync("pnpm install --frozen-lockfile --prefer-offline", { cwd: build, stdio: "pipe" });
  execSync("pnpm build", { cwd: build, stdio: "pipe" });
  cpSync(join(build, "dist"), join(runtime, "dist"), { recursive: true });
  cpSync(join(build, "supabase", "migrations"), join(runtime, "supabase", "migrations"), { recursive: true });
  writeFileSync(join(runtime, "package.json"), '{"type":"module"}');
  check(true, "instalação congelada e build a partir dos arquivos do Git; imagem sem node_modules");

  cluster = await startCluster({ dir: join(work, "pg") });
  const url = (user: string, password: string) => cluster!.url("green", user, password);
  await sql(
    cluster.url(),
    "create role anon nologin",
    "create role authenticated nologin",
    "create role dono login createrole password 'dono'",
    "create database green owner dono",
  );
  const owner = { MIGRATION_DATABASE_URL: url("dono", "dono") };
  check((await node("migrate.js", owner)).includes("0007_health.sql"), "migrações aplicadas por um dono sem superusuário");
  await node("seed.js", owner);
  await sql(
    url("dono", "dono"),
    "create role green_web login password 'web' in role green_api",
    "create role green_queue login password 'fila' in role green_worker",
    "alter role green_web set timezone = 'America/Sao_Paulo'",
    "alter role green_queue set timezone = 'America/Sao_Paulo'",
    "alter role green_web set search_path = green, public",
    "alter role green_queue set search_path = green, public",
  );
  const uuid = randomUUID();
  await node("create-user.js", owner, ["--email", "admin@ensaio.test", "--first", "Ensaio", "--admin", "--auth-user-id", uuid]);
  check(true, "seed, logins do guia de publicação e primeiro administrador");

  const authPort = await freePort();
  await new Promise<void>((resolve) => auth.listen(authPort, "127.0.0.1", resolve));
  const supabase = `http://127.0.0.1:${authPort}`;
  const port = await freePort();
  const app = `http://127.0.0.1:${port}`;
  const meta = { META_PAGE_ID: "1", META_APP_SECRET: "segredo-de-ensaio", META_WEBHOOK_VERIFY_TOKEN: "verificacao-de-ensaio" };
  const web = {
    NODE_ENV: "production", HOST: "127.0.0.1", PORT: String(port), DATABASE_URL: url("green_web", "web"), AUTH_MODE: "supabase", SUPABASE_URL: supabase,
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_ensaio", VAULT_KEYS: `1:${randomBytes(32).toString("base64")}`, WORKER_STALE_SECONDS: "30", ...meta,
  };

  const report = await node("preflight.js", { ...web, WORKER_DATABASE_URL: url("green_queue", "fila") });
  check(report.includes("Sem falhas."), "conferência pré-deploy (dist/preflight.js)", report);

  let api = start("api.js", web);
  check(await until(async () => (await fetch(`${app}/health`)).ok), "API no ar, /health 200", api.output());

  const page = await fetch(`${app}/green_crm/leads`);
  const html = await page.text();
  const asset = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  check(page.status === 200 && !!asset && (await fetch(app + asset)).ok, "endereço profundo entrega a tela e os arquivos");
  check(!!page.headers.get("content-security-policy") && !!page.headers.get("strict-transport-security"), "cabeçalhos de segurança");

  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const body = `${encode({ alg: "ES256", typ: "JWT", kid: "ensaio" })}.${encode({ iss: `${supabase}/auth/v1`, aud: "authenticated", sub: uuid, iat: now, exp: now + 600, amr: [{ method: "password", timestamp: now }] })}`;
  const token = `${body}.${sign("sha256", Buffer.from(body), { key: keys.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
  const call = async (path: string, data?: unknown, bearer = token) => {
    const response = await fetch(`${app}/api${path}`, {
      method: data === undefined ? "GET" : "POST",
      headers: { ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), ...(data === undefined ? {} : { "content-type": "application/json" }) },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    return { status: response.status, body: (await response.json()) as any };
  };
  check((await call("/me", undefined, "")).status === 401, "sem token: 401");
  const me = await call("/me");
  check(me.status === 200 && me.body.user.isAdmin === true, "token assinado pelas chaves publicadas entra como administrador", me.body);
  check((await call("/auth/local-login", { email: "admin@ensaio.test", password: "x" })).status === 404, "login local não existe em produção");

  const lead = await call("/leads", { name: "Lead do Ensaio" });
  check(lead.status === 200 && (await call(`/leads/${lead.body.id}`)).body.lead.client_name === "Lead do Ensaio", "cadastro e leitura de lead com o login restrito", lead.body);
  const vault = await call("/passwords", { title: "Portal", password: "segredo-sintetico", visibility_scope: "team" });
  const revealed = await call(`/passwords/${vault.body.id}/reveal`, {});
  check(JSON.stringify(revealed.body).includes("segredo-sintetico"), "cofre grava cifrado e revela", revealed.status);

  const challenge = await fetch(`${app}/green_meta_leads/webhook?hub.mode=subscribe&hub.verify_token=${meta.META_WEBHOOK_VERIFY_TOKEN}&hub.challenge=123`);
  check((await challenge.text()) === "123", "desafio do webhook");
  const event = JSON.stringify({ object: "page", entry: [{ id: "1", changes: [{ field: "leadgen", value: { leadgen_id: "555", page_id: "1" } }] }] });
  const deliver = (signature: string) => fetch(`${app}/green_meta_leads/webhook`, { method: "POST", headers: { "content-type": "application/json", "x-hub-signature-256": signature }, body: event });
  check((await deliver(`sha256=${"0".repeat(64)}`)).status === 403, "webhook recusa assinatura errada");
  check((await deliver(`sha256=${createHmac("sha256", meta.META_APP_SECRET).update(event).digest("hex")}`)).status === 200, "webhook assinado é enfileirado");

  // Sem o token da página o worker não chama a Meta: o evento espera na fila.
  const worker = start("worker.js", { NODE_ENV: "production", DATABASE_URL: url("green_queue", "fila"), META_PAGE_ID: "1", WORKER_INTERVAL_SECONDS: "1" });
  check(
    await until(async () => (await sql(url("dono", "dono"), "select 1 from green.worker_heartbeats")).length === 1),
    "worker no ar com o próprio login e sinal gravado",
    worker.output(),
  );
  const queued = await sql(url("dono", "dono"), "select status, attempts from green.meta_webhook_events");
  check(queued.length === 1 && queued[0].status === "pending" && queued[0].attempts === 0, "sem token, o evento permanece pendente", queued);

  // G43 · web e worker são independentes: cada um cai e volta sem arrastar o outro.
  const health = async (path: string) => (await fetch(`${app}${path}`)).status;
  const beat = async () => new Date((await sql(url("dono", "dono"), "select beat_at from green.worker_heartbeats"))[0].beat_at).getTime();
  check((await health("/health/worker")) === 200, "worker vivo: /health/worker 200", await health("/health/worker"));
  const before = await beat();
  const logsBefore = api.output();
  await api.stop();
  check(await until(async () => (await beat()) > before, 15_000), "web parado: o worker continua gravando o sinal");
  api = start("api.js", web);
  check(await until(async () => (await health("/health")) === 200, 30_000, 1000), "web de volta sem reiniciar o worker", api.output());
  await worker.stop();
  const downSince = Date.now();
  check((await health("/health")) === 200, "worker parado: /health do web segue 200");
  check(await until(async () => (await health("/health/worker")) === 503, 90_000, 1000), `worker parado: /health/worker vira 503 em ${Math.round((Date.now() - downSince) / 1000)} s (limite de 30 s)`);
  check((await health("/health")) === 200, "worker parado há mais que o limite: /health do web continua 200 (o deploy não cai por causa da fila)");

  const logs = logsBefore + api.output();
  check(!logs.includes(token) && !logs.includes("segredo-sintetico") && !logs.includes("verificacao-de-ensaio"), "logs sem token, senha ou segredo do webhook");

  await api.stop();
  writeFileSync(join(runtime, "supabase", "migrations", "9999_ensaio.sql"), "select 1;\n");
  api = start("api.js", web);
  check(await until(async () => (await fetch(`${app}/health`)).status === 503), "código mais novo que o banco: /health 503", api.output());
  await api.stop();
} catch (error) {
  const output = (error as { stdout?: string; stderr?: string }).stderr || (error as { stdout?: string }).stdout;
  check(false, "o ensaio parou", `${(error as Error).message}\n${output ?? ""}`);
} finally {
  for (const child of processes) if (child.exitCode === null) child.kill();
  auth.close();
  await cluster?.stop().catch(() => {});
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}

console.log(failures ? `\n${failures} falha(s).` : "\nEnsaio concluído sem falhas.");
process.exitCode = failures ? 1 : 0;
