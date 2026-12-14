import { expect, test } from "@playwright/test";
import { csv, HEADER, sheetRow } from "../support/sheets";
import { dialog, goTo, login, watchErrors } from "./helpers";

test("J08 G35 · importa pela tela: prévia sem vendas, confirmação, relatório e decisão sobre repetidas", async ({ page }, info) => {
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

  // G35: o mesmo arquivo de novo pede uma decisão antes de confirmar.
  await page.getByRole("button", { name: "Importar vendidos" }).click();
  await dialog(page).getByLabel("Arquivo").setInputFiles({ name: "vendidos.csv", mimeType: "text/csv", buffer: file });
  await dialog(page).getByRole("button", { name: "Gerar preview" }).click();
  const repeated = dialog(page).getByTestId("import-repeated");
  await expect(repeated).toContainText("Este arquivo já foi importado em");
  await expect(repeated).toContainText("1 linha repete");
  await expect(dialog(page).getByRole("row").filter({ hasText: "03/2026" })).toContainText("R$ 2.000,00");
  const confirm = dialog(page).getByRole("button", { name: "Confirmar importacao" });
  await expect(confirm).toBeDisabled();
  await repeated.getByLabel("Importar tudo mesmo assim (cria vendas em dobro)").check();
  await expect(confirm).toBeDisabled();
  await page.screenshot({ path: info.outputPath("repetidas.png") });
  await repeated.getByLabel("Ignorar as repetidas e importar as demais").check();
  await confirm.click();
  await expect(dialog(page)).toContainText("Ignoradas: 1");
  await expect(dialog(page).getByTestId("import-decision")).toContainText("Linhas repetidas ignoradas");
  await expect(dialog(page)).toContainText("Conciliação por mês");
  await page.screenshot({ path: info.outputPath("relatorio.png") });
  await dialog(page).getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(page.getByRole("row").filter({ hasText: client })).toHaveCount(1);
  expect(errors).toEqual([]);
});
