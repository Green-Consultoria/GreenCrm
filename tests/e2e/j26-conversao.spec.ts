import { expect, test } from "@playwright/test";
import { apiSession, createLead, dialog, goTo, login, submit, watchErrors } from "./helpers";

test("J26 · venda direta mostra o resumo, entra na fila do financeiro e sai ao configurar", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const client = `Venda Sem Grade ${info.project.name}`;
  const grade = `Grade Fila ${info.project.name}`;
  const session = await apiSession(request);
  const ok = async (url: string, data: unknown) => {
    const response = await session.post(url, data);
    expect(response.status, url).toBe(200);
    return response.body;
  };
  const amil = (await session.get("/lookups")).operators.find((o: any) => o.name === "AMIL").id;
  const gradeId = (await ok("/grades", { name: grade, partner_name: "Sintético" })).id;
  const version = (await ok("/grade-versions", { grade_id: gradeId, version_name: "V1", valid_from: "2020-01-01" })).id;
  await ok("/grade-rules", { grade_version_id: version, operator_id: amil, installments: [{ installment_no: 1, commission_rate: "1", due_offset_months: 0 }] });
  await login(page);
  await goTo(page, "Vendas");

  await page.getByRole("button", { name: "Nova venda" }).click();
  const summary = dialog(page).getByRole("region", { name: "Resumo da venda" });
  await dialog(page).getByRole("textbox", { name: "Cliente rapido: nome" }).fill(client);
  await dialog(page).getByRole("combobox", { name: "Operadora", exact: true }).selectOption({ label: "AMIL" });
  await dialog(page).getByRole("textbox", { name: "Valor da venda" }).fill("640,00");
  await expect(summary).toContainText(client);
  await expect(summary).toContainText("640,00");
  await expect(summary).toContainText("Venda direta");
  await submit(page);
  await expect(page.getByRole("row").filter({ hasText: client })).toContainText("640,00");

  await goTo(page, "Comissões");
  await page.getByRole("tab", { name: /A configurar \(\d+\)/ }).click();
  const row = page.getByRole("row").filter({ hasText: client });
  await expect(row).toContainText("640,00");

  await row.getByRole("button", { name: "Configurar comissão" }).click();
  await dialog(page).getByRole("combobox", { name: "Grade de comissão" }).selectOption({ label: `${grade} (Sintético)` });
  await submit(page);
  await expect(row).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("J26 · venda a partir da oportunidade já traz cliente, vidas e origem no resumo", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const client = `Venda da Ficha ${info.project.name}`;
  await createLead(request, client, { lives_qty: 3 });
  await login(page);
  await goTo(page, "Vendas");

  await page.getByRole("button", { name: "Nova venda" }).click();
  await dialog(page).getByRole("searchbox", { name: "Buscar lead" }).fill(client);
  await dialog(page).getByRole("button", { name: new RegExp(client) }).click();
  const summary = dialog(page).getByRole("region", { name: "Resumo da venda" });
  const field = (label: string) => summary.locator("div").filter({ hasText: label }).locator("strong");
  await expect(field("Cliente")).toContainText(client);
  await expect(field("Vidas")).toHaveText("3");
  await expect(field("Origem")).toHaveText(/^Manual · GREEN-\d+$/);
  await expect(summary).not.toContainText("Venda direta");
  await dialog(page).getByRole("button", { name: "Fechar", exact: true }).click();
  expect(errors).toEqual([]);
});
