import { expect, test } from "@playwright/test";
import { apiSession, dialog, login, watchErrors } from "./helpers";

test("J29 · a simulação mostra versão, regra e parcelas, e a venda guarda a regra aplicada", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const session = await apiSession(request);
  const amil = (await session.get("/lookups")).operators.find((o: any) => o.name === "AMIL").id;
  const name = `Simulada ${info.project.name}`;
  const grade = (await session.post("/grades", { name })).body.id;
  const version = (await session.post("/grade-versions", { grade_id: grade, version_name: "V1", valid_from: "2026-01-01" })).body.id;
  const installments = ["1", "0,5"].map((commission_rate, i) => ({ installment_no: i + 1, installment_label: `${i + 1}ª`, commission_rate, due_offset_months: i }));
  expect((await session.post("/grade-rules", { grade_version_id: version, operator_id: amil, installments })).status).toBe(200);

  await login(page);
  await page.goto(`/green_crm/commission_grade/${grade}`);
  await page.getByRole("button", { name: "Simular comissão" }).click();
  await dialog(page).getByRole("textbox", { name: "Valor mensal" }).fill("1.000,00");
  await dialog(page).getByLabel("Data da venda").fill("2026-01-31");
  await dialog(page).getByRole("combobox", { name: "Operadora" }).selectOption({ label: "AMIL" });
  await dialog(page).getByRole("button", { name: "Simular", exact: true }).click();
  const result = dialog(page).getByTestId("commission-preview");
  await expect(result).toContainText("Versão: V1 (vigência de 01/01/2026 em aberto)");
  await expect(result).toContainText("Regra: AMIL (escolhida por operadora)");
  await expect(result).toContainText("Soma prevista: R$ 1.500,00");
  await expect(result).toContainText("Parcela(s) 2ª");
  await page.screenshot({ path: `.tmp/g32/${info.project.name}-simulacao.png`, fullPage: true });
  // O resultado antigo não fica na tela ao lado de um valor novo.
  await dialog(page).getByRole("textbox", { name: "Valor mensal" }).fill("900,00");
  await expect(result).toHaveCount(0);
  await dialog(page).getByRole("button", { name: "Fechar", exact: true }).click();

  const made = await session.post("/sales", { quick_client_name: name, operator_id: amil, sale_value: "1000,00", sale_date: "2026-03-10", commission_grade_id: grade });
  expect(made.status).toBe(200);
  await page.goto(`/green_crm/sales/${made.body.id}`);
  await expect(page.getByRole("region", { name: "Comissões" })).toContainText(`Regra aplicada: ${name} · versão V1`);
  await page.screenshot({ path: `.tmp/g32/${info.project.name}-venda.png`, fullPage: true });
  expect(errors).toEqual([]);
});
