import pg from "pg";
import type { TestProject } from "vitest/node";
import { createDatabase, migrate, seed } from "@green/db";
import { startCluster } from "./cluster";

declare module "vitest" {
  export interface ProvidedContext {
    pgPort: number;
  }
}

/** Um cluster por execução; o banco modelo já migrado e semeado é clonado por arquivo de teste. */
export default async function setup(project: TestProject) {
  const cluster = await startCluster();
  const admin = new pg.Client({ connectionString: cluster.url() });
  await admin.connect();
  await admin.query("create database green_template");
  await migrate(cluster.url("green_template"));
  const db = createDatabase({ connectionString: cluster.url("green_template"), max: 1 });
  await seed(db);
  await db.close();
  // Logins mínimos usados pela API e pelo worker nos testes (RLS e grants reais).
  await admin.query("create role api_login login password 'api' in role green_api");
  await admin.query("create role worker_login login password 'worker' in role green_worker");
  await admin.end();
  project.provide("pgPort", cluster.port);
  return async () => {
    await cluster.stop();
  };
}
