import { expect, test } from "@playwright/test";
import { createLead, dialog, goTo, login, submit, watchErrors } from "./helpers";

test("J22 · retorno pela ficha, reagendamento com motivo e visões da agenda", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const name = `Agenda ${info.project.name}`;
  const title = `Enviar proposta ${info.project.name}`;
  const { id, session } = await createLead(request, name);
  expect((await session.post(`/leads/${id}/tasks`, { title, due_date: "2020-01-10T09:00" })).status).toBe(200);
  await login(page);

  await page.goto(`/green_crm/lead/${id}`);
  const summary = page.getByLabel("Resumo da oportunidade");
  await summary.getByRole("button", { name: "Marcar retorno" }).click();
  await dialog(page).getByLabel("Data do retorno").fill("2035-05-01T10:00");
  await submit(page);
  await summary.getByRole("button", { name: "Reagendar retorno" }).click();
  await dialog(page).getByLabel("Nova data").fill("2035-05-03T10:00");
  await dialog(page).getByLabel("Motivo do reagendamento").fill("Aguardando orçamento");
  await submit(page);
  await page.getByRole("tab", { name: "Histórico" }).click();
  await expect(page.getByText("De 01/05/2035 10:00 para 03/05/2035 10:00. Motivo: Aguardando orçamento")).toBeVisible();

  await goTo(page, "Tarefas e lembretes");
  const row = page.getByRole("row").filter({ hasText: title });
  await page.getByRole("tab", { name: "Próximas" }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole("tab", { name: "Atrasadas" }).click();
  await row.getByRole("button", { name: "Editar" }).click();
  await expect(dialog(page).getByLabel("Motivo do reagendamento")).toHaveCount(0);
  await dialog(page).getByLabel("Vencimento").fill("2035-01-10T09:00");
  await dialog(page).getByLabel("Motivo do reagendamento").fill("Cliente viajando");
  await submit(page);
  await expect(row).toHaveCount(0);

  await page.getByRole("tab", { name: "Próximas" }).click();
  await row.getByRole("button", { name: "Concluir" }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole("tab", { name: "Concluídas" }).click();
  await expect(row).toBeVisible();
  await expect(page).toHaveURL(/visao=concluidas/);
  expect(errors).toEqual([]);
});
