import { expect, test } from "@playwright/test";
import { csv, HEADER, sheetRow } from "../support/sheets";
import { dialog, goTo, login, watchErrors } from "./helpers";

test("J08 · importa pela tela: prévia sem vendas, confirmação e relatório", async ({ page }, info) => {
  const errors = watchErrors(page);
  const client = `Importado Sintético ${info.project.name}`;
  const file = csv([HEADER, sheetRow({ client, saleDate: "10/02/2026", operator: "bradesco", value: "2.000,00", months: { 3: ["100%", "2.000,00"] } })]);
  await login(page);
  await goTo(page, "Vendas");

  await page.getByRole("button", { name: "Importar vendidos" }).click();
  await dialog(page).getByLabel("Arquivo").setInputFiles({ name: "vendidos.csv", mimeType: "text/csv", buffer: file });
  await dialog(page).getByRole("button", { name: "Gerar preview" }).click();
  await expect(dialog(page)).toContainText("Nenhum dado foi gravado ainda.");
  await expect(dialog(page).getByRole("row").filter({ hasText: client })).toContainText("Criar venda");
  await expect(page.getByRole("row").filter({ hasText: client })).toHaveCount(1);

  await dialog(page).getByRole("button", { name: "Confirmar importacao" }).click();
  await expect(dialog(page)).toContainText("Relatorio de importacao");
  await expect(dialog(page)).toContainText("Sucessos: 1");
  await dialog(page).getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(page.getByRole("row").filter({ hasText: client })).toContainText("2.000,00");
  expect(errors).toEqual([]);
});
