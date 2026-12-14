import { randomUUID } from "node:crypto";
import pg from "pg";
import { expect, inject } from "vitest";
import { createDatabase, createUser, type NewUser } from "@green/db";
import { ALL_SCOPES } from "@green/domain";
import { buildApp, type AppDeps } from "../../apps/api/src/app";
import { loadConfig } from "../../apps/api/src/config";
import { logRoute } from "./route-log";

export const PASSWORD = "senha-de-teste-123";
/** Chaves artificiais, usadas somente nos testes. */
export const VAULT_KEY_1 = Buffer.alloc(32, 1).toString("base64");
export const VAULT_KEY_2 = Buffer.alloc(32, 2).toString("base64");

export async function createTestDatabase() {
  const port = inject("pgPort");
  const name = `t_${randomUUID().replaceAll("-", "")}`;
  const url = (database: string, user = "postgres", password = "postgres") => `postgres://${user}:${password}@127.0.0.1:${port}/${database}`;
  const admin = new pg.Client({ connectionString: url("postgres") });
  await admin.connect();
  // O banco modelo não aceita clonagens simultâneas.
  await admin.query("select pg_advisory_lock(42)");
  try {
    await admin.query(`create database ${name} template green_template`);
  } finally {
    await admin.query("select pg_advisory_unlock(42)");
    await admin.end();
  }
  const owner = createDatabase({ connectionString: url(name), max: 3 });
  const apiDb = createDatabase({ connectionString: url(name, "api_login", "api"), max: 8 });
  const workerDb = createDatabase({ connectionString: url(name, "worker_login", "worker"), max: 4 });
  return {
    name,
    owner,
    apiDb,
    workerDb,
    url: url(name),
    async close() {
      await Promise.all([owner.close(), apiDb.close(), workerDb.close()]);
    },
  };
}

export async function createTestApp(env: Record<string, string> = {}, deps: Pick<AppDeps, "onRoute"> = {}) {
  const database = await createTestDatabase();
  const config = loadConfig({ NODE_ENV: "test", DATABASE_URL: database.url, AUTH_MODE: "local", LOCAL_AUTH_SECRET: "segredo-local-somente-para-testes-0123456789", VAULT_KEYS: `1:${VAULT_KEY_1}`, ...env });
  const app = await buildApp({ db: database.apiDb, config, ...deps });
  await app.ready();
  if (process.env.ROUTE_LOG) {
    const send = app.inject.bind(app) as (options: any) => Promise<any>;
    app.inject = (async (options: any) => {
      const response = await send(options);
      const { testPath, currentTestName } = expect.getState();
      logRoute(options.method ?? "GET", String(options.url), response.statusCode, { file: testPath, test: currentTestName });
      return response;
    }) as typeof app.inject;
  }

  // Sem dizer o alcance, o teste trata de permissão: a pessoa enxerga tudo, como antes da divisão por carteira.
  async function login(user: Partial<NewUser> & { email: string }) {
    const id = await createUser(database.owner, { firstName: user.email.split("@")[0]!, password: PASSWORD, scopes: ALL_SCOPES, ...user });
    return signIn(user.email, id);
  }

  /** Sessão de quem já existe (cenários prontos). */
  async function signIn(email: string, id = 0, password = PASSWORD) {
    const response = await app.inject({ method: "POST", url: "/api/auth/local-login", payload: { email, password } });
    const token = response.json().token as string | undefined;
    const call = async (method: "GET" | "POST" | "DELETE", url: string, payload?: unknown) => {
      const res = await app.inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {}, payload: payload as object | undefined });
      return { status: res.statusCode, body: res.headers["content-type"]?.toString().includes("json") ? res.json() : (res.body as any) };
    };
    return { id, token, get: (url: string) => call("GET", url), post: (url: string, data: unknown = {}) => call("POST", url, data), del: (url: string) => call("DELETE", url) };
  }

  return {
    app,
    ...database,
    login,
    signIn,
    admin: () => login({ email: "admin@example.test", isAdmin: true }),
    async close() {
      await app.close();
      await database.close();
    },
  };
}

export type TestApp = Awaited<ReturnType<typeof createTestApp>>;
export type Session = Awaited<ReturnType<TestApp["login"]>>;
