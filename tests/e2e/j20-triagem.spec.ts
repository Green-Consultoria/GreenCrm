/** G21 pela tela: duas pessoas no mesmo telefone ficam separadas até alguém decidir. */
import { expect, test } from "@playwright/test";
import { createLead, dialog, goTo, login, watchErrors } from "./helpers";

test("triagem: compara com o mínimo, une o cadastro e depois mantém as duas oportunidades", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const phone = info.project.name === "desktop" ? "62983330001" : "62983330002";
  const first = `Marta Triagem ${info.project.name}`;
  const second = `Paulo Triagem ${info.project.name}`;
  const { session: api } = await createLead(request, first, { phone });
  await createLead(request, second, { phone });

  await login(page);
  await goTo(page, "Triagem");
  await page.getByRole("tab", { name: "Possíveis repetidos" }).click();
  const search = page.getByRole("searchbox", { name: "Buscar na tabela" });
  await search.fill(second);
  const row = page.getByRole("row").filter({ hasText: second });
  await expect(row).toContainText(first);
  await expect(row).toContainText(`•••• ${phone.slice(-4)}`);
  await expect(row).not.toContainText(phone);

  await row.getByRole("button", { name: "Mesma pessoa" }).click();
  await expect(dialog(page)).toContainText("não se desfaz");
  await dialog(page).getByRole("button", { name: "Unir" }).click();
  await expect(page.getByText("Decisão registrada.")).toBeVisible();

  // Unidos os cadastros, a pergunta passa a ser sobre a oportunidade. A busca era pelo nome da entrada nova e
  // deixa de valer: os dois lados agora têm o mesmo nome (sem limpar, o resultado dependia de a busca já ter rodado).
  await search.fill("");
  const repeated = page.getByRole("row").filter({ hasText: "outra oportunidade aberta" }).filter({ hasText: first });
  await expect(repeated).toHaveCount(1);
  await repeated.getByRole("button", { name: "É outra" }).click();
  await expect(repeated).toHaveCount(0);
  const leads = await api.get(`/leads?search=${encodeURIComponent(first)}`);
  expect(leads.total).toBe(2);
  expect(errors).toEqual([]);
});

test("quem não distribui não vê a triagem", async ({ page }) => {
  await login(page, "equipe@example.test");
  await page.goto("/green_crm/triage");
  await expect(page.getByRole("alert").filter({ hasText: "permissão" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Menu principal", includeHidden: true }).getByRole("link", { name: "Triagem", includeHidden: true })).toHaveCount(0);
});
