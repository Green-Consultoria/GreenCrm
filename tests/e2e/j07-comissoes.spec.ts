import { expect, test } from "@playwright/test";
import { createLead, dialog, goTo, login, submit, watchErrors } from "./helpers";

test("J06/J07 · grade, versão e regra pela tela; venda gera parcelas; baixa, estorno, cancelamento e nova agenda", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const tag = info.project.name;
  const client = `Comissão Sintética ${tag}`;
  const grade = `Grade Navegador ${tag}`;
  const { id } = await createLead(request, client, { proposed_value: "1.000,00" });
  await login(page);

  await goTo(page, "Grades de comissão");
  await page.getByRole("button", { name: "Nova grade" }).click();
  await dialog(page).getByRole("textbox", { name: "Nome" }).fill(grade);
  await dialog(page).getByRole("textbox", { name: "Parceiro" }).fill("Sintético");
  await submit(page);
  await page.getByRole("link", { name: grade, exact: true }).click();

  await page.getByRole("button", { name: "Nova versão" }).click();
  await dialog(page).getByRole("textbox", { name: "Nome da versão" }).fill("Versão 1");
  await dialog(page).getByLabel("Vigência início").fill("2020-01-01");
  await submit(page);
  await page.getByRole("link", { name: "Versão 1", exact: true }).click();

  await page.getByRole("button", { name: "Nova regra" }).click();
  await dialog(page).getByRole("combobox", { name: "Operadora (cadastrada)" }).selectOption({ label: "AMIL" });
  await dialog(page).getByRole("textbox", { name: "Percentual da parcela 1" }).fill("1,0");
  await dialog(page).getByRole("button", { name: "Adicionar parcela" }).click();
  await dialog(page).getByRole("textbox", { name: "Percentual da parcela 2" }).fill("0,5");
  await submit(page, "Salvar regra");
  const rule = page.getByRole("row").filter({ hasText: "AMIL" });
  await expect(rule).toContainText("150%");
  await expect(rule).toContainText("2 parcela(s)");

  await page.goto(`/green_crm/lead/${id}`);
  await page.getByRole("button", { name: "Converter em venda" }).first().click();
  await dialog(page).getByRole("combobox", { name: "Grade de comissão" }).selectOption({ label: `${grade} (Sintético)` });
  await expect(dialog(page).getByTestId("commission-preview")).toContainText("Versão 1");
  await submit(page);
  await expect(page.getByText(/2 parcela\(s\) de comissão gerada\(s\)/)).toBeVisible();

  await goTo(page, "Comissões");
  await page.getByRole("textbox", { name: "Cliente", exact: true }).fill(client);
  const total = page.getByTestId("expected_amount_total");
  await expect(total).toContainText("1.500,00");
  const rows = page.getByRole("row").filter({ hasText: client });
  await expect(rows).toHaveCount(2);
  const first = rows.filter({ hasText: "1.0000" });
  const second = rows.filter({ hasText: "0.5000" });

  await first.getByRole("button", { name: "Dar baixa" }).click();
  await dialog(page).getByRole("textbox", { name: "Valor desta baixa" }).fill("400,00");
  await submit(page, "Salvar baixa");
  await expect(first).toContainText("Parcial");
  await first.getByRole("button", { name: "Dar baixa" }).click();
  await expect(dialog(page).getByRole("textbox", { name: "Valor desta baixa" })).toHaveValue("600,00");
  await submit(page, "Salvar baixa");
  await expect(first).toContainText("Recebido");
  await expect(page.getByTestId("received_amount_total")).toContainText("1.000,00");

  await first.getByRole("button", { name: "Estornar" }).click();
  await dialog(page).getByRole("textbox", { name: "Justificativa do estorno (obrigatória)" }).fill("Cancelamento sintético");
  await submit(page, "Estornar");
  await expect(first).toContainText("Estornado");

  await second.getByRole("button", { name: "Cancelar", exact: true }).click();
  await dialog(page).getByRole("button", { name: "Cancelar parcela" }).click();
  await expect(second).toContainText("Cancelado");
  await expect(total).toContainText("0,00");

  await goTo(page, "Vendas");
  await page.getByRole("row").filter({ hasText: client }).getByRole("button", { name: "Gerar comissões" }).click();
  await dialog(page).getByRole("textbox", { name: "Multiplicador total" }).fill("3,5");
  await dialog(page).getByRole("button", { name: "Gerar padrão por multiplicador" }).click();
  await expect(dialog(page).getByRole("row")).toHaveCount(6);
  await submit(page, "Gerar comissões");
  // A parcela estornada continua ocupando o seu lugar: só as outras quatro são criadas (D-007).
  await expect(page.getByText("4 parcela(s) gerada(s). 1 já recebida(s) ou estornada(s) mantida(s) sem duplicar.")).toBeVisible();
  expect(errors).toEqual([]);
});
