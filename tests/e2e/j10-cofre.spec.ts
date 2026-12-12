import { expect, test } from "@playwright/test";
import { apiSession, dialog, goTo, login, submit, watchErrors } from "./helpers";

test("J10 · cria, edita sem trocar a senha, revela, copia e exclui", async ({ page, context, request }, info) => {
  const errors = watchErrors(page);
  const title = `Portal Sintético ${info.project.name}`;
  const secret = `segredo-${info.project.name}-123`;
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await login(page);
  await goTo(page, "Banco de senhas");

  await page.getByRole("button", { name: "Novo acesso" }).click();
  await dialog(page).getByLabel("Nome do acesso").fill(title);
  await dialog(page).getByLabel("Categoria").fill("Operadora");
  await dialog(page).getByLabel("Usuário / Login").fill("green");
  await dialog(page).getByLabel("Senha").fill(secret);
  await submit(page);
  const row = page.getByRole("row").filter({ hasText: title });
  await expect(row).toContainText("••••••••");
  await expect(page.locator("body")).not.toContainText(secret);

  await row.getByRole("button", { name: "Editar" }).click();
  await expect(dialog(page).getByLabel("Senha")).toHaveValue("");
  await dialog(page).getByLabel("Usuário / Login").fill("green-novo");
  await submit(page);
  await expect(row).toContainText("green-novo");

  await row.getByRole("button", { name: "Revelar/copiar senha" }).click();
  await expect(dialog(page)).toContainText(secret);
  await expect(page.getByText("Senha copiada para a área de transferência.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(secret);
  await dialog(page).getByRole("button", { name: "Fechar janela" }).click();
  await expect(page.locator("body")).not.toContainText(secret);

  const session = await apiSession(request);
  const listed = (await session.get("/passwords")).data.find((p: any) => p.title === title);
  expect(JSON.stringify(listed)).not.toContain(secret);

  await row.getByRole("button", { name: "Excluir" }).click();
  await dialog(page).getByRole("button", { name: "Excluir" }).click();
  await expect(row).toHaveCount(0);
  expect(errors).toEqual([]);
});
