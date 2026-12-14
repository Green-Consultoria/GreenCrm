import { expect, test } from "@playwright/test";
import { apiSession, dialog, login, submit, watchErrors } from "./helpers";

test("J30 · a agenda separa saldo e parcial, e a parcela explica a conta", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const session = await apiSession(request);
  const amil = (await session.get("/lookups")).operators.find((o: any) => o.name === "AMIL").id;
  const name = `Agenda ${info.project.name}`;
  const grade = (await session.post("/grades", { name })).body.id;
  const version = (await session.post("/grade-versions", { grade_id: grade, version_name: "V1", valid_from: "2026-01-01" })).body.id;
  await session.post("/grade-rules", { grade_version_id: version, operator_id: amil, installments: [{ installment_no: 1, commission_rate: "0,125", due_offset_months: 0 }] });
  const sale = await session.post("/sales", { quick_client_name: name, operator_id: amil, sale_value: "1000,00", sale_date: "2026-03-10", commission_grade_id: grade });
  expect(sale.status).toBe(200);

  await login(page);
  await page.goto(`/green_crm/commissions?sale_id=${sale.body.id}`);
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toContainText("125,00");
  // Aberta e sem recebimento: não aparece como "recebeu menos".
  await expect(row).not.toContainText("recebeu menos");

  await row.getByRole("button", { name: "Dar baixa" }).click();
  await dialog(page).getByRole("textbox", { name: "Valor desta baixa" }).fill("50,00");
  await submit(page, "Salvar baixa");
  await expect(row).toContainText("75,00");
  await expect(row).toContainText("parcial");
  await expect(page.getByTestId("open_amount_total")).toContainText("75,00");
  await expect(page.getByTestId("received_amount_total")).toContainText(/50,00 em parcelas parciais/);
  await page.screenshot({ path: `.tmp/g33/${info.project.name}-agenda.png`, fullPage: true });

  await row.getByRole("button", { name: "Ver cálculo" }).click();
  await expect(dialog(page)).toContainText("R$ 1.000,00 × 12,5% = R$ 125,00");
  await expect(dialog(page).getByRole("row").filter({ hasText: "Baixa" })).toContainText("50,00");
  await page.screenshot({ path: `.tmp/g33/${info.project.name}-parcela.png`, fullPage: true });
  await dialog(page).getByRole("button", { name: "Fechar", exact: true }).click();
  expect(errors).toEqual([]);
});
