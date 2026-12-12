import { expect, test } from "@playwright/test";
import pg from "pg";
import { E2E } from "./env";
import { apiSession, goTo, login, mainMenu, watchErrors } from "./helpers";

test("J01 · admin vê o menu completo e navega", async ({ page }) => {
  const errors = watchErrors(page);
  await login(page);
  await expect(mainMenu(page).getByRole("link", { includeHidden: true })).toHaveText([
    "Dashboard", "Leads", "Funil / Kanban", "Tarefas e lembretes", "Cotações", "Vendas", "Comissões", "Grades de comissão",
    "Gerenciador de anúncios", "Reajustes", "Dados Pendentes", "Banco de senhas", "Configurações", "Leads Meta Ads", "Usuários e permissões",
  ]);
  await goTo(page, "Grades de comissão");
  await expect(page.getByRole("button", { name: "Nova grade" })).toBeVisible();
  await goTo(page, "Tarefas e lembretes");
  await expect(page.getByRole("heading", { name: "Tarefas e lembretes" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("J01 · equipe sem flags: menu, acesso direto e API coerentes", async ({ page, request }) => {
  await login(page, "equipe@example.test");
  await expect(page.getByRole("heading", { name: "Green Dashboard" })).toBeVisible();
  await expect(mainMenu(page).getByRole("link", { name: "Tarefas e lembretes", includeHidden: true })).toHaveCount(0);

  await expect(mainMenu(page).getByRole("link", { name: "Banco de senhas", includeHidden: true })).toHaveCount(0);

  await goTo(page, "Grades de comissão");
  await expect(page.getByRole("button", { name: "Nova grade" })).toHaveCount(0);

  const session = await apiSession(request, "equipe@example.test");
  expect(await session.status("/tasks")).toBe(403);
  expect(await session.status("/passwords")).toBe(403);
  expect((await session.post("/grades", { name: "Proibida" })).status).toBe(403);
});

test("J01 · conta inativa não entra", async ({ page }) => {
  await login(page, "inativo@example.test");
  await expect(page.getByRole("alert")).toHaveText("E-mail ou senha inválidos.");
  await expect(page.getByRole("button", { name: "Entrar" })).toBeVisible();
});

test("J01 · sessão revogada bloqueia a próxima operação e volta ao login", async ({ page }, info) => {
  const email = `revogado-${info.project.name}@example.test`;
  await login(page, email);
  await expect(page.getByRole("heading", { name: "Green Dashboard" })).toBeVisible();

  const db = new pg.Client({ connectionString: `postgres://postgres:postgres@127.0.0.1:${E2E.pgPort}/${E2E.database}` });
  await db.connect();
  await db.query("update green.profiles set sessions_revoked_at = now() + interval '1 second' where email=$1", [email]);
  await db.end();

  await goTo(page, "Vendas");
  await expect(page.getByRole("button", { name: "Entrar" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveText("Acesso não autorizado para este usuário.");
});
