import { expect, test } from "@playwright/test";
import { apiSession, createLead, goTo, login, watchErrors } from "./helpers";

test("J32 G36 · o cartão do painel abre os registros que contou", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const { id, session } = await createLead(request, `Painel ${info.project.name}`, { temperature: "quente" });
  const overdue = `Atrasada do painel ${info.project.name}`;
  expect((await session.post("/tasks", { lead_id: id, title: overdue, due_date: "2026-01-02T09:00" })).status).toBe(200);

  await login(page);
  await goTo(page, "Dashboard");
  for (const section of ["Fila de trabalho", "Gestão no período", "Financeiro"]) await expect(page.getByRole("main").getByRole("heading", { name: section, exact: true })).toBeVisible();
  await expect(page.getByTestId("panel-updated")).toContainText("Período: todo o histórico · Atualizado em");
  await page.screenshot({ path: info.outputPath("painel.png"), fullPage: true });

  // Leads quentes: a lista conta o mesmo que o cartão, e o recorte pode ser removido.
  const hot = page.getByTestId("card-leads_quentes");
  await expect(hot).toContainText("Leads criados no período com temperatura quente");
  const value = (await hot.locator("h1").innerText()).trim();
  await hot.click();
  await expect(page.getByTestId("panel-scope")).toContainText("Recorte do painel: Leads quentes");
  await expect(page.getByTestId("lead-total")).toHaveText(`${value} cliente(s)`);
  await page.screenshot({ path: info.outputPath("recorte.png") });
  await page.getByRole("button", { name: "Remover recorte" }).click();
  await expect(page.getByTestId("panel-scope")).toHaveCount(0);
  await expect(page).not.toHaveURL(/painel=/);

  await goTo(page, "Dashboard");
  await page.getByTestId("card-overdue_tasks").click();
  await expect(page.getByTestId("panel-scope")).toContainText("Tarefas atrasadas");
  await expect(page.getByRole("row").filter({ hasText: overdue })).toBeVisible();

  // O período do painel acompanha o recorte; a comissão da lista é a mesma do cartão.
  const admin = await apiSession(request);
  const board = await admin.get("/dashboard?date_from=2026-01-01&date_to=2026-12-31");
  await page.goto("/green_crm?date_from=2026-01-01&date_to=2026-12-31");
  await page.getByTestId("card-commission_open").click();
  await expect(page.getByTestId("panel-scope")).toContainText("período 01/01/2026 a 31/12/2026");
  const expected = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2 }).format(Number(board.data.commission_open));
  await expect(page.getByTestId("open_amount_total")).toContainText(expected);
  expect(errors).toEqual([]);
});
