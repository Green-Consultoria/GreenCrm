/** F14 pela interface: excluir mostra o que fica para trás e pede destino para a tarefa aberta. */
import { expect, test } from "@playwright/test";
import { createLead, dialog, login, watchErrors } from "./helpers";

test("excluir uma oportunidade com tarefa aberta pede destino e guarda o histórico", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const name = `Arquivo ${info.project.name}`;
  const { id, session: api } = await createLead(request, name);
  expect((await api.post(`/leads/${id}/tasks`, { title: "Retornar ligação" })).status).toBe(200);

  await login(page);
  await page.goto("/green_crm/leads");
  await page.getByRole("searchbox", { name: "Buscar clientes" }).fill(name);
  await expect(page.getByTestId("lead-total")).toContainText("1");
  await page.getByRole("row").filter({ hasText: name }).getByRole("button", { name: "Excluir" }).click();

  await expect(dialog(page)).toContainText("1 tarefa(s) aberta(s)");
  const confirm = dialog(page).getByRole("button", { name: "Excluir" });
  await expect(confirm).toBeDisabled();
  await dialog(page).getByLabel("Cancelar as tarefas").check();
  await confirm.click();
  await expect(page.getByText("Lead excluido.")).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: name })).toHaveCount(0);
  expect(await api.status(`/leads/${id}`)).toBe(404);

  await page.goto(`/green_crm/lead/${id}?historico=1`);
  await expect(page.getByRole("status").filter({ hasText: "Oportunidade excluída" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Editar lead" })).toHaveCount(0);
  await page.getByRole("tab", { name: "Tarefas" }).click();
  await expect(page.getByRole("row").filter({ hasText: "Retornar ligação" })).toContainText("cancelada");
  await expect(page.getByRole("status").filter({ hasText: "Oportunidade excluída" })).toBeVisible();
  expect(errors).toEqual([]);
});
