import { expect, test } from "@playwright/test";
import { createLead, dialog, login, submit, watchErrors } from "./helpers";

test("J24 · plano inativo some da cotação nova e etapa em uso pede destino", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const stage = `Etapa Temporária ${info.project.name}`;
  const plan = `PLANO J24 ${info.project.name.toUpperCase()}`;
  const { id, session } = await createLead(request, `Cadastro ${info.project.name}`);
  const operator = (await session.get("/lookups")).operators.find((o: any) => o.name === "AMIL").id;
  expect((await session.post("/settings/plans", { name: plan, operator_id: operator })).status).toBe(200);
  const created = await session.post("/settings/statuses", { title: stage, sort: 4 });
  expect(created.status).toBe(200);
  expect((await session.post("/kanban/move", { lead_id: id, status_id: created.body.id })).status).toBe(200);
  await login(page);

  const search = page.getByRole("searchbox", { name: "Buscar na tabela" });
  await page.goto("/green_crm/settings/plans");
  await search.fill(plan);
  await page.getByRole("button", { name: `Editar ${plan}` }).click();
  await dialog(page).getByLabel("Status").selectOption("Inativo");
  await submit(page);
  await expect(page.getByRole("row").filter({ hasText: plan })).toContainText("Inativo");

  await page.goto(`/green_crm/lead/${id}`);
  await page.getByRole("button", { name: "Nova cotação" }).first().click();
  await expect(dialog(page).getByRole("combobox", { name: "Plano", exact: true })).toBeVisible();
  await expect(dialog(page).getByRole("combobox", { name: "Plano", exact: true }).locator("option").filter({ hasText: plan })).toHaveCount(0);
  await dialog(page).getByRole("button", { name: "Fechar", exact: true }).click();

  await page.goto("/green_crm/settings/statuses");
  await search.fill(stage);
  await expect(page.getByRole("row").filter({ hasText: stage })).toContainText("1 oportunidade");
  await page.getByRole("button", { name: `Editar ${stage}` }).click();
  await dialog(page).getByLabel("Etapa ativa").uncheck();
  await dialog(page).getByLabel("Levar para (1 oportunidade)").selectOption({ label: "Negociação" });
  await submit(page);
  await expect(page.getByRole("row").filter({ hasText: stage })).toContainText("Inativa");
  expect((await session.get(`/leads/${id}`)).lead.status_title).toBe("Negociação");

  await page.goto("/green_crm/kanban");
  await expect(page.getByRole("region", { name: "Novo", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: stage, exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});
