import { expect, test } from "@playwright/test";
import { createLead, dialog, goTo, login, submit, watchErrors } from "./helpers";

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toLocaleDateString("sv-SE");

test("J28 · cada contrato tem o seu ciclo, a rotina não duplica e a renovação fica ligada", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const client = `Carteira ${info.project.name}`;
  const { id, session } = await createLead(request, client, { renewal_month: 3 });
  const amil = (await session.get("/lookups")).operators.find((o: any) => o.name === "AMIL").id;
  const clientId = (await session.get(`/leads/${id}`)).client.id;
  for (const days of [20, 50]) {
    const made = await session.post("/sales", { lead_id: id, client_id: clientId, sale_date: "2025-01-10", sale_value: "900,00", operator_id: amil, fidelity_until: inDays(days) });
    expect(made.status).toBe(200);
  }

  await login(page);
  await goTo(page, "Reajustes");
  // Os dois contratos do mesmo cliente aparecem, cada um com o seu vencimento.
  const rows = page.getByRole("row").filter({ hasText: client });
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("em 20 dia(s)");

  await page.getByRole("button", { name: "Gerar retornos das janelas" }).click();
  await expect(page.getByRole("status").filter({ hasText: "retorno(s) criado(s)" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Gerar retornos das janelas" }).click();
  await expect(page.getByText(/^0 retorno\(s\) criado\(s\)/)).toBeVisible();
  await expect(rows.first()).not.toContainText("Sem tarefa futura");

  // O pedido manual no contrato que já tem retorno não cria outro.
  await rows.first().getByRole("button", { name: "Criar tarefa de follow-up" }).click();
  await submit(page, "Criar tarefa");
  await expect(page.getByRole("status").filter({ hasText: "Já existe um follow-up de reajuste aberto para este contrato." })).toBeVisible();

  await rows.first().getByRole("button", { name: "Abrir oportunidade de renovação" }).click();
  await expect(page).toHaveURL(/\/green_crm\/lead\/\d+$/);
  const summary = page.getByRole("region", { name: "Resumo da oportunidade" }).or(page.getByLabel("Resumo da oportunidade"));
  await expect(summary.first()).toContainText("Renovação de");
  await summary.first().getByRole("link", { name: /SALE-/ }).click();
  await expect(page).toHaveURL(/\/green_crm\/sales\/\d+$/);
  await expect(page.getByRole("region", { name: "Contrato" })).toContainText("Oportunidade de renovação");

  await goTo(page, "Reajustes");
  await expect(rows.first().getByRole("link", { name: "Abrir renovação" })).toBeVisible();
  await page.getByRole("combobox", { name: "Mostrar" }).selectOption({ label: "Só intenções do mês" });
  await expect(rows).toHaveCount(0);

  // Nota interna fica no histórico sem contar como contato.
  await page.goto(`/green_crm/lead/${id}`);
  await page.getByRole("button", { name: "Registrar interação" }).click();
  await dialog(page).getByRole("textbox", { name: "Assunto" }).fill("Conferir contrato antigo");
  await dialog(page).getByRole("checkbox", { name: /Nota interna/ }).check();
  await submit(page);
  await expect(page.getByLabel("Resumo da oportunidade")).not.toContainText("Conferir contrato antigo");
  expect(errors).toEqual([]);
});
