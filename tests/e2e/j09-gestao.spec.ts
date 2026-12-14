import { expect, test } from "@playwright/test";
import { createLead, dialog, goTo, login, submit, watchErrors } from "./helpers";

test("J04 e J09 · reajuste gera follow-up que aparece e é concluído nas tarefas", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const name = `Reajuste Sintético ${info.project.name}`;
  const month = (new Date().getMonth() + 1) % 12 + 1;
  await createLead(request, name, { renewal_month: month });
  await login(page);
  await goTo(page, "Reajustes");

  await page.getByLabel("Mês de reajuste").selectOption(String(month));
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toContainText("Sem tarefa futura");
  await row.getByRole("button", { name: "Criar tarefa de follow-up" }).click();
  await submit(page, "Criar tarefa");
  await expect(page.getByText("Follow-up de reajuste criado.")).toBeVisible();
  await expect(row).not.toContainText("Sem tarefa futura");

  await goTo(page, "Tarefas e lembretes");
  const task = page.getByRole("row").filter({ hasText: name });
  await expect(task).toContainText("Follow-up de reajuste");
  await task.getByRole("button", { name: "Concluir" }).click();
  await expect(task).toContainText("Concluída");
  expect(errors).toEqual([]);
});

test("J09 · pendências apontam o lead e anúncios são cadastrados pela tela", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const name = `Pendência Sintética ${info.project.name}`;
  const { id } = await createLead(request, name);
  await login(page);

  await goTo(page, "Dados Pendentes");
  await page.getByLabel("Buscar na tabela").fill(name);
  await expect(page.getByRole("row").filter({ hasText: "sem quantidade de vidas" })).toContainText(name);
  await page.getByRole("row").filter({ hasText: "sem quantidade de vidas" }).getByRole("link", { name: "Abrir lead" }).click();
  await expect(page).toHaveURL(new RegExp(`/green_crm/lead/${id}$`));

  await goTo(page, "Gerenciador de anúncios");
  const campaign = `Campanha ${info.project.name}`;
  await page.getByRole("button", { name: "Nova campanha" }).click();
  await dialog(page).getByLabel("Campanha", { exact: true }).fill(campaign);
  await dialog(page).getByLabel("Investimento (R$)").fill("1.250,00");
  await submit(page);
  const row = page.getByRole("row").filter({ hasText: campaign });
  await expect(row).toContainText("R$ 1.250,00");

  await row.getByRole("button", { name: "Editar" }).click();
  await dialog(page).getByLabel("Status").selectOption("active");
  await submit(page);
  await expect(row).toContainText("Ativo");
  await expect(row).toContainText("R$ 1.250,00");

  await row.getByRole("button", { name: "Excluir" }).click();
  await dialog(page).getByRole("button", { name: "Excluir" }).click();
  await expect(row).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("R001 · painel filtra por operadora e abre a importação", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  await createLead(request, `Painel Sintético ${info.project.name}`);
  await login(page);
  await goTo(page, "Dashboard");
  await expect(page.getByRole("heading", { name: "Green Dashboard" })).toBeVisible();
  await expect(page.getByText("Leads no período")).toBeVisible();
  await expect(page.getByRole("region", { name: "Leads por status" })).toContainText("Novo");

  const operator = page.locator("select[name=operator_id]");
  await operator.selectOption({ label: "AMIL" });
  await page.getByRole("button", { name: "Aplicar filtros" }).click();
  await expect(page).toHaveURL(/operator_id=\d+/);
  await page.reload();
  await expect(operator.locator("option:checked")).toHaveText("AMIL");

  await page.getByRole("button", { name: "Importar vendidos" }).click();
  await expect(dialog(page).getByLabel("Arquivo")).toBeVisible();
  await dialog(page).getByRole("button", { name: "Fechar", exact: true }).click();
  await page.getByRole("button", { name: "Limpar" }).click();
  await expect(page).toHaveURL(/\/green_crm$/);
  await page.screenshot({ path: info.outputPath("painel.png"), fullPage: true });
  expect(errors).toEqual([]);
});
