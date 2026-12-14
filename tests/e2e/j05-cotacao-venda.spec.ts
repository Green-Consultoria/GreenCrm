import { expect, test } from "@playwright/test";
import { createLead, dialog, goTo, login, submit, watchErrors } from "./helpers";

test("J05 · compara duas opções, aceita a segunda, converte e confere o checklist", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const client = `Cotação Sintética ${info.project.name}`;
  const { id } = await createLead(request, client, { current_paid_value: "1.000,00" });
  await login(page);
  await page.goto(`/green_crm/lead/${id}`);

  await page.getByRole("button", { name: "Nova cotação" }).first().click();
  await dialog(page).getByRole("combobox", { name: "Operadora", exact: true }).selectOption({ label: "AMIL" });
  await dialog(page).getByRole("textbox", { name: "Valor mensal" }).fill("900,00");
  await submit(page);
  await expect(page).toHaveURL(/\/green_crm\/quote\/\d+$/);

  await page.getByRole("button", { name: "Adicionar opção" }).click();
  await dialog(page).getByRole("combobox", { name: "Operadora", exact: true }).selectOption({ label: "BRADESCO" });
  await dialog(page).getByRole("textbox", { name: "Valor mensal" }).fill("850,00");
  await submit(page);

  const second = page.getByRole("article").filter({ hasText: "BRADESCO" });
  await expect(second).toContainText("150,00");
  await second.getByRole("button", { name: "Selecionar" }).click();
  await expect(second).toContainText("Selecionada");
  // O aceite pergunta qual opção; a que foi selecionada já vem marcada.
  await page.getByRole("button", { name: "Marcar aceita" }).click();
  await expect(dialog(page).getByRole("radio", { name: /BRADESCO/ })).toBeChecked();
  await submit(page, "Confirmar aceite");
  await expect(page.getByText("Cotação aceita. Converta a opção selecionada em venda.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Adicionar opção" })).toHaveCount(0);
  await page.getByRole("button", { name: "Converter opção selecionada em venda" }).click();
  // Antes de criar, a conversão mostra o que vai virar venda.
  const summary = dialog(page).getByRole("region", { name: "Resumo da venda" });
  await expect(summary).toContainText(client);
  await expect(summary).toContainText("850,00");
  await submit(page, "Confirmar venda");

  // A conversão abre a venda criada, com a implantação pendente.
  await expect(page).toHaveURL(/\/green_crm\/sales\/\d+$/);
  await expect(page.getByRole("region", { name: "Contrato" })).toContainText("BRADESCO");
  await expect(page.getByRole("status").filter({ hasText: "Comissão a configurar" })).toBeVisible();
  await goTo(page, "Vendas");
  const sale = page.getByRole("row").filter({ hasText: client });
  await expect(sale).toContainText("BRADESCO");
  await expect(sale).toContainText("850,00");
  await expect(sale).toContainText("0/9 concluído");

  await sale.getByRole("button", { name: "Editar venda" }).click();
  await dialog(page).getByRole("combobox", { name: "Status: Documentos recebidos" }).selectOption("concluido");
  await dialog(page).getByRole("button", { name: "Salvar item: Documentos recebidos" }).click();
  await expect(dialog(page)).toContainText("1/9 concluído");
  await dialog(page).getByRole("button", { name: "Fechar", exact: true }).click();
  await page.reload();
  await expect(sale).toContainText("1/9 concluído");

  // Venda direta com cliente rápido.
  const quick = `Venda Direta ${info.project.name}`;
  await page.getByRole("button", { name: "Nova venda" }).click();
  await dialog(page).getByRole("textbox", { name: "Cliente rapido: nome" }).fill(quick);
  await dialog(page).getByRole("combobox", { name: "Operadora", exact: true }).selectOption({ label: "AMIL" });
  await dialog(page).getByRole("textbox", { name: "Valor da venda" }).fill("500,00");
  await submit(page);
  await expect(page.getByRole("row").filter({ hasText: quick })).toContainText("500,00");

  await goTo(page, "Cotações");
  await expect(page.getByRole("row").filter({ hasText: client })).toContainText("Aceita");
  expect(errors).toEqual([]);
});
