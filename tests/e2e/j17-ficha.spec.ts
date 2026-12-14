/** G18 e F10: resumo sempre à vista, interação sem sair da aba e ida e volta da parcela. */
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { createLead, dialog, login, submit, watchErrors } from "./helpers";

async function capture(page: Page, info: TestInfo, name: string) {
  const file = `${info.project.name}-${name}.png`;
  await page.screenshot({ path: process.env.GREEN_CAPTURAS ? `docs/evolucao/capturas/${file}` : info.outputPath(file) });
}

test("ficha: resumo acompanha as abas; registrar interação não perde o lugar; parcela vai e volta", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const tag = info.project.name;
  const { id, session } = await createLead(request, `Ficha ${tag}`);
  const ok = async (url: string, data: unknown) => {
    const result = await session.post(url, data);
    expect([url, result.status]).toEqual([url, 200]);
    return result.body;
  };
  const amil = (await session.get("/lookups")).operators.find((o: any) => o.name === "AMIL").id;
  const clientId = (await session.get(`/leads/${id}`)).lead.client_id;
  const grade = (await ok("/grades", { name: `Grade ficha ${tag}`, partner_name: "Sintético" })).id;
  const version = (await ok("/grade-versions", { grade_id: grade, version_name: "V1", valid_from: "2020-01-01" })).id;
  await ok("/grade-rules", { grade_version_id: version, operator_id: amil, installments: [{ installment_no: 1, commission_rate: "1", due_offset_months: 0 }] });
  await ok("/sales", { lead_id: id, client_id: clientId, sale_date: "2026-01-15", sale_value: "900,00", operator_id: amil, commission_grade_id: grade });
  await ok(`/leads/${id}/tasks`, { title: "Enviar contrato", due_date: "2020-01-02T10:00" });

  await login(page);
  await page.goto(`/green_crm/lead/${id}`);
  const summary = page.locator("dl[aria-label='Resumo da oportunidade']");
  await expect(summary).toContainText("Enviar contrato");
  await expect(summary).toContainText("atrasada");
  await expect(summary).toContainText("Nenhuma conversa registrada");
  await capture(page, info, "16-ficha");

  await page.getByRole("tab", { name: "Histórico" }).click();
  await expect(summary).toBeVisible();
  await page.getByRole("tabpanel").getByRole("button", { name: "Registrar interação" }).click();
  await dialog(page).getByLabel("Assunto").fill("Contrato enviado");
  await submit(page);
  await expect(page.getByRole("tab", { name: "Histórico" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel").getByRole("row").filter({ hasText: "Contrato enviado" })).toBeVisible();
  await expect(summary).toContainText("Contrato enviado");

  // Da ficha à parcela e de volta em dois comandos.
  await page.getByRole("tab", { name: "Comissões" }).click();
  await page.getByRole("tabpanel").getByRole("link", { name: /^SALE-/ }).click();
  await expect(page.locator("mark[aria-current='true']")).toHaveText("1");
  await page.getByRole("link", { name: "Voltar à ficha" }).click();
  await expect(page.getByRole("tab", { name: "Comissões" })).toHaveAttribute("aria-selected", "true");
  expect(errors).toEqual([]);
});
