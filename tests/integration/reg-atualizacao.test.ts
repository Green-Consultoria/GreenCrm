/** Um banco da primeira entrega (migrações 0001–0005), com dados, atualiza sem perder nada. */
import { mkdtemp, copyFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { expect, inject, it } from "vitest";
import { createDatabase, findSessionUser, listMigrations, migrate, pendingMigrations, seed } from "@green/db";

it("aplica as migrações novas sobre um banco em uso", async () => {
  const port = inject("pgPort");
  const name = `up_${Date.now()}`;
  const url = (database: string) => `postgres://postgres:postgres@127.0.0.1:${port}/${database}`;
  const admin = new pg.Client({ connectionString: url("postgres") });
  await admin.connect();
  await admin.query(`create database ${name}`);
  await admin.end();

  const files = await listMigrations();
  const old = files.filter((f) => f < "0006");
  const dir = await mkdtemp(join(tmpdir(), "green-antigas-"));
  for (const file of old) await copyFile(join("supabase", "migrations", file), join(dir, file));
  expect(await migrate(url(name), { dir })).toEqual(old);

  const db = createDatabase({ connectionString: url(name), max: 2 });
  await seed(db);
  // Perfil como a primeira entrega gravava: todas as permissões materializadas, sem cargo.
  const profile = (await db.one(
    `insert into green.profiles (email, first_name, permissions) values ('antigo@example.test', 'Antigo', '{"green_crm_view":"1","green_crm_manage_leads":"1","green_crm_manage_sales":""}') returning id`,
  ))!.id as number;
  await db.query("insert into green.password_vault (title, visibility_scope, owner_user_id) values ('Antiga', 'private', $1)", [profile]);
  expect(await pendingMigrations(db, files)).toEqual(files.slice(old.length));

  expect(await migrate(url(name))).toEqual(files.slice(old.length));
  expect(await pendingMigrations(db, files)).toEqual([]);
  const user = await findSessionUser(db, { provider: "local", subject: String(profile), issuedAt: 1 });
  expect(user!.permissions).toMatchObject({ green_crm_view: "1", green_crm_manage_leads: "1", green_crm_manage_sales: "" });
  expect(await db.one("select title, owner_user_id from green.password_vault")).toEqual({ title: "Antiga", owner_user_id: profile });

  await db.close();
  await rm(dir, { recursive: true, force: true });
});
