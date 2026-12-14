/** G10/G12 pela interface: abas, confirmação, histórico, acesso que muda sem recarregar e conta que sai. */
import { expect, test } from "@playwright/test";
import { E2E } from "./env";
import { apiSession, dialog, goTo, login, submit, watchErrors } from "./helpers";

test("mudança de acesso pede confirmação, fica no histórico e vale na tela aberta", async ({ page, browser, request }, info) => {
  const errors = watchErrors(page);
  const tag = info.project.name;
  const email = `acesso-${tag}@example.test`;
  const api = await apiSession(request);
  const created = await api.post("/users", {
    first_name: "Acesso", last_name: tag, email, status: "active", password: E2E.password,
    permissions: ["green_crm_view", "green_crm_manage_leads"], scopes: { carteira: "own" },
  });
  expect(created.status).toBe(200);

  const other = await browser.newContext({ viewport: page.viewportSize()! });
  const theirs = await other.newPage();
  await login(theirs, email);
  await theirs.goto("/green_crm/leads");
  await expect(theirs.getByRole("button", { name: "Novo cliente" })).toBeVisible();
  await theirs.getByRole("searchbox", { name: "Buscar clientes" }).fill("termo digitado");

  await login(page);
  await page.goto("/usuarios");
  await page.getByPlaceholder(/Buscar|Pesquisar/).first().fill(email);
  await page.getByRole("button", { name: "Editar Acesso" }).click();
  await dialog(page).getByLabel("Gerenciar leads e tarefas").uncheck();
  await dialog(page).getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(dialog(page)).toContainText("Deixa de poder: Gerenciar leads e tarefas.");
  // Desistir não grava.
  await dialog(page).getByRole("button", { name: "Voltar" }).click();
  await expect(dialog(page)).toContainText("Editar usuário");
  await dialog(page).getByRole("button", { name: "Salvar", exact: true }).click();
  await dialog(page).getByRole("button", { name: "Confirmar" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("tab", { name: "Histórico" }).click();
  await expect(page.getByRole("row").filter({ hasText: `Acesso ${tag}` }).first()).toContainText("Pessoa alterada");
  await page.getByRole("tab", { name: "Cargos" }).click();
  await page.getByRole("button", { name: "Novo cargo" }).click();
  await dialog(page).getByLabel("Nome do cargo").fill(`Cargo ${tag}`);
  await submit(page);
  await expect(page.getByRole("row").filter({ hasText: `Cargo ${tag}` })).toBeVisible();

  // Quem teve o acesso reduzido vê a tela se ajustar ao voltar a ela, sem recarregar.
  await theirs.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(theirs.getByRole("button", { name: "Novo cliente" })).toHaveCount(0);

  // Sair apaga o que ficou na memória da aba.
  await theirs.getByRole("button", { name: "Sair" }).click();
  await theirs.getByLabel("E-mail").fill(email);
  await theirs.getByLabel("Senha").fill(E2E.password);
  await theirs.getByRole("button", { name: "Entrar" }).click();
  // Pelo menu, sem recarregar: a memória da aba é a mesma de antes de sair.
  await expect(theirs.getByRole("heading", { name: "Green Dashboard" })).toBeVisible();
  await goTo(theirs, "Leads");
  await expect(theirs.getByRole("searchbox", { name: "Buscar clientes" })).toHaveValue("");
  await other.close();
  expect(errors).toEqual([]);
});
