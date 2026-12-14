import { expect, test } from "@playwright/test";
import { apiSession, dialog, login, watchErrors } from "./helpers";

test("J31 · baixa sobre tela antiga é recusada e o cancelamento mostra o impacto antes", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const session = await apiSession(request);
  const amil = (await session.get("/lookups")).operators.find((o: any) => o.name === "AMIL").id;
  const name = `Operação ${info.project.name}`;
  const grade = (await session.post("/grades", { name })).body.id;
  const version = (await session.post("/grade-versions", { grade_id: grade, version_name: "V1", valid_from: "2020-01-01" })).body.id;
  const installments = [0, 1].map((offset) => ({ installment_no: offset + 1, commission_rate: "0,1", due_offset_months: offset }));
  await session.post("/grade-rules", { grade_version_id: version, operator_id: amil, installments });
  const date = new Date(Date.now() + 40 * 86_400_000).toLocaleDateString("sv-SE");
  const sale = await session.post("/sales", { quick_client_name: name, operator_id: amil, sale_value: "1000,00", sale_date: date, commission_grade_id: grade });
  expect(sale.status).toBe(200);

  await login(page);
  await page.goto(`/green_crm/commissions?sale_id=${sale.body.id}`);
  const row = page.getByRole("row").filter({ hasText: name }).first();
  await row.getByRole("button", { name: "Dar baixa" }).click();
  // Enquanto a janela está aberta, outra pessoa dá baixa na mesma parcela.
  const [first] = (await session.get(`/commissions?sale_id=${sale.body.id}`)).data.sort((a: any, b: any) => b.due_month - a.due_month || b.installment_no - a.installment_no);
  const other = await session.post(`/commissions/${first.id}/payment`, { received_amount: "30,00", paid_at: "2026-03-10", operation_key: `outra-${info.project.name}-1`, version: first.version });
  expect(other.status).toBe(200);
  await dialog(page).getByRole("textbox", { name: "Valor desta baixa" }).fill("50,00");
  await dialog(page).getByRole("button", { name: "Salvar baixa" }).click();
  await expect(dialog(page).getByRole("alert")).toContainText("Esta parcela mudou");
  await dialog(page).getByRole("button", { name: "Fechar", exact: true }).click();

  await page.goto("/green_crm/sales");
  const listed = page.getByRole("row").filter({ hasText: name });
  await listed.getByRole("button", { name: "Cancelar venda" }).click();
  const impact = dialog(page).getByTestId("cancel-impact");
  await expect(impact).toContainText("2 parcela(s) futura(s) cancelada(s)");
  await expect(impact).toContainText(/R\$\s*30,00 já recebidos continuam registrados/);
  await page.screenshot({ path: `.tmp/g34/${info.project.name}-impacto.png`, fullPage: true });
  await dialog(page).getByRole("button", { name: "Voltar" }).click();
  await expect(listed).toContainText("Vendida");

  await listed.getByRole("button", { name: "Cancelar venda" }).click();
  await dialog(page).getByRole("button", { name: "Cancelar venda" }).click();
  await expect(page.getByText(/^Venda cancelada com sucesso\./)).toBeVisible();
  await expect(listed).toContainText("Cancelada");
  expect(errors.filter((message) => !message.includes("409"))).toEqual([]);
});
