import { expect, test } from "@playwright/test";
import pg from "pg";
import { E2E } from "./env";
import { apiSession, goTo, login, mainMenu, watchErrors } from "./helpers";

test("J01 · admin vê o menu completo e navega", async ({ page }) => {
  const errors = watchErrors(page);
  await login(page);
  await expect(mainMenu(page).getByRole("link", { includeHidden: true })).toHaveText([
    "Meu dia", "Triagem", "Dashboard", "Leads", "Funil / Kanban", "Tarefas e lembretes", "Cotações", "Vendas", "Reajustes", "Comissões", "Fechamento mensal", "Grades de comissão",
    "Gerenciador de anúncios", "Leads Meta Ads", "Dados Pendentes", "Banco de senhas", "Configurações", "Usuários e permissões",
  ]);
  await goTo(page, "Grades de comissão");
  await expect(page.getByRole("button", { name: "Nova grade" })).toBeVisible();
  await goTo(page, "Tarefas e lembretes");
  await expect(page.getByRole("heading", { name: "Tarefas e lembretes" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("J01 · consulta: menu, botões e API coerentes", async ({ page, request }) => {
  const errors = watchErrors(page);
  await login(page, "equipe@example.test");
  await expect(page.getByRole("heading", { name: "Meu dia" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Novo cliente" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Nova venda" })).toHaveCount(0);
  await expect(mainMenu(page).getByRole("link", { name: "Banco de senhas", includeHidden: true })).toHaveCount(0);
  await expect(mainMenu(page).getByRole("link", { name: "Usuários e permissões", includeHidden: true })).toHaveCount(0);

  await goTo(page, "Grades de comissão");
  await expect(page.getByRole("button", { name: "Nova grade" })).toHaveCount(0);
  await goTo(page, "Tarefas e lembretes");
  await expect(page.getByRole("heading", { name: "Tarefas e lembretes" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Nova tarefa" })).toHaveCount(0);

  await page.goto("/green_crm/passwords");
  await expect(page.getByRole("alert")).toContainText("não tem permissão para acessar");
  await expect(page.getByRole("heading", { name: "Banco de senhas" })).toHaveCount(0);

  const session = await apiSession(request, "equipe@example.test");
  expect(await session.status("/tasks")).toBe(200);
  expect(await session.status("/passwords")).toBe(403);
  expect((await session.post("/grades", { name: "Proibida" })).status).toBe(403);
  expect((await session.post("/leads", { client_name: "Proibido" })).status).toBe(403);
  expect(errors).toEqual([]);
});

test("J01 · sem nenhuma permissão não há menu nem dados", async ({ page, request }) => {
  await login(page, "semacesso@example.test");
  await expect(page.getByRole("alert")).toContainText("não tem permissão para acessar");
  await expect(mainMenu(page).getByRole("link", { includeHidden: true })).toHaveCount(0);
  await page.goto("/green_crm/sales");
  await expect(page.getByRole("alert")).toContainText("não tem permissão para acessar");

  const session = await apiSession(request, "semacesso@example.test");
  expect(await session.status("/leads")).toBe(403);
  expect(await session.status("/dashboard")).toBe(403);
  expect(await session.status("/meta/leads")).toBe(403);
});

test("J01 · conta inativa não entra", async ({ page }) => {
  await login(page, "inativo@example.test");
  await expect(page.getByRole("alert")).toHaveText("E-mail ou senha inválidos.");
  await expect(page.getByRole("button", { name: "Entrar" })).toBeVisible();
});

test("J01 · senha aceita mas o CRM recusa ou está sem banco: o formulário mostra o motivo, em vez de não fazer nada", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Entrar" })).toBeVisible();
  // Só a carga da pessoa (/me) falha: o passo da senha passou, como no Supabase com o banco do CRM fora do alcance.
  const failMe = (status: number, body: object) =>
    page.route("**/api/me", (route) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) }));
  await failMe(503, { success: false, code: "database_unavailable", message: "O banco de dados está indisponível no momento. Tente de novo em instantes." });
  await page.getByLabel("E-mail").fill("admin@example.test");
  await page.getByLabel("Senha").fill(E2E.password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("alert")).toHaveText("O banco de dados está indisponível no momento. Tente de novo em instantes.");
  await expect(page.getByRole("button", { name: "Entrar" })).toBeEnabled();

  await page.unroute("**/api/me");
  await failMe(403, { success: false, code: "no_access", message: "Acesso não autorizado para este usuário." });
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("alert")).toHaveText("Acesso não autorizado para este usuário.");
  await expect(page.getByText("A conta pode estar desativada ou sem perfil no Green CRM.")).toBeVisible();

  // Resolvido o problema, o mesmo formulário entra.
  await page.unroute("**/api/me");
  await page.getByLabel("Senha").fill(E2E.password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("button", { name: "Sair" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("J01 · link de senha vencido ou já usado explica o que fazer e limpa o endereço", async ({ page }) => {
  await page.goto("/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired");
  await expect(page.getByRole("alert")).toContainText("O link para definir a senha expirou ou já foi usado.");
  await expect(page.getByRole("button", { name: "Entrar" })).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
});

test("J01 · sessão revogada bloqueia a próxima operação e volta ao login", async ({ page }, info) => {
  const email = `revogado-${info.project.name}@example.test`;
  await login(page, email);
  await expect(page.getByRole("heading", { name: "Meu dia" })).toBeVisible();

  const db = new pg.Client({ connectionString: `postgres://postgres:postgres@127.0.0.1:${E2E.pgPort}/${E2E.database}` });
  await db.connect();
  await db.query("update green.profiles set sessions_revoked_at = now() + interval '1 second' where email=$1", [email]);
  await db.end();

  await goTo(page, "Vendas");
  await expect(page.getByRole("button", { name: "Entrar" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveText("Acesso não autorizado para este usuário.");
});
