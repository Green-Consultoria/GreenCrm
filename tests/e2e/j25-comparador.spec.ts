import { expect, test } from "@playwright/test";
import { createLead, dialog, login, submit, watchErrors } from "./helpers";

test("J25 · três opções lado a lado no desktop e alternadas no celular, com versão e revisões", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const mobile = info.project.name === "mobile";
  const { id, session } = await createLead(request, `Comparar ${info.project.name}`, { current_paid_value: "1.000,00" });
  const operators = (await session.get("/lookups")).operators;
  const operator = (name: string) => operators.find((o: any) => o.name === name).id;
  const quote = (await session.post("/quotes", { lead_id: id, operator_id: operator("AMIL"), plan_name: "Essencial", monthly_value: "900,00" })).body.id;
  for (const [name, plan, value] of [["BRADESCO", "Pleno", "700,00"], ["ALICE", "Conforto", "800,00"]] as const) {
    expect((await session.post("/quote-options", { quote_id: quote, operator_id: operator(name), plan_name: plan, monthly_value: value })).status).toBe(200);
  }
  await login(page);
  await page.goto(`/green_crm/quote/${quote}`);

  const cards = page.getByRole("article");
  const card = (name: string) => cards.filter({ hasText: name });
  if (mobile) {
    // Uma opção por vez, começando pela mais barata.
    await expect(cards.filter({ visible: true })).toHaveCount(1);
    await expect(card("BRADESCO")).toBeVisible();
    await page.getByRole("group", { name: "Opção exibida" }).getByRole("button", { name: /AMIL/ }).click();
    await expect(card("AMIL")).toBeVisible();
    await expect(card("BRADESCO")).toBeHidden();
  } else {
    await expect(cards.filter({ visible: true })).toHaveCount(3);
    await expect(cards.first()).toContainText("BRADESCO");
    await page.getByLabel("Ordenar por").selectOption("operator");
    await expect(cards.first()).toContainText("ALICE");
  }

  await page.getByRole("button", { name: "Marcar enviada" }).click();
  const revisions = page.getByRole("region", { name: "Revisões" });
  await expect(revisions).toContainText("Versão 3 · Marcada como enviada");
  await page.getByRole("button", { name: "Marcar aceita" }).click();
  await dialog(page).getByRole("radio", { name: /ALICE/ }).check();
  await submit(page, "Confirmar aceite");
  await expect(revisions).toContainText("Versão 3 · Aceita");
  await expect(revisions).toContainText("ALICE - Conforto");
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${info.project.name}-comparador.jpg`, fullPage: true });
  expect(errors).toEqual([]);
});
