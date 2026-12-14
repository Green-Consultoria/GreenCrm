import { expect, test } from "@playwright/test";
import { createLead, dialog, login, submit, watchErrors } from "./helpers";

test("J23 · a pendência é corrigida pela lista e sai dela", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const name = `Pendência ${info.project.name}`;
  await createLead(request, name);
  await login(page);
  await page.goto("/green_crm/data_quality");
  await page.getByRole("searchbox", { name: "Buscar na tabela" }).fill(name);
  const row = (problem: string) => page.getByRole("row").filter({ hasText: name }).filter({ hasText: problem });

  await expect(row("sem quantidade de vidas")).toContainText("0");
  await row("sem quantidade de vidas").getByRole("button", { name: "Corrigir" }).click();
  await dialog(page).getByLabel("Qtd vidas").fill("3");
  await submit(page);
  await expect(row("sem quantidade de vidas")).toHaveCount(0);

  await row("sem proximo follow-up").getByRole("button", { name: "Corrigir" }).click();
  await dialog(page).getByLabel("Data do retorno").fill("2035-07-01T09:00");
  await submit(page);
  await expect(row("sem proximo follow-up")).toHaveCount(0);

  await page.getByRole("combobox", { name: "Responsável" }).selectOption({ index: 1 });
  await expect(page).toHaveURL(/responsavel=\d+/);
  expect(errors).toEqual([]);
});
