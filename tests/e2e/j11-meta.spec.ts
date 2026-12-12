/** J11 · Meta Lead Ads pela tela, contra a Graph simulada do servidor de teste. */
import { expect, test } from "@playwright/test";
import { GRAPH_TOKEN } from "../support/graph";
import { E2E } from "./env";
import { dialog, goTo, login, watchErrors } from "./helpers";

test("J11 · formulário configurado, sincronização pela tela e lead aberto no CRM", async ({ page }, info) => {
  const errors = watchErrors(page);
  const project = info.project.name as keyof typeof E2E.meta;
  await login(page);
  await goTo(page, "Leads Meta Ads");
  await expect(page.getByRole("heading", { name: "Trafego Pago / Facebook Leads" })).toBeVisible();

  await page.locator('a[href="/green_meta_leads/settings"]').click();
  await expect(page.getByRole("heading", { name: "Configurações — Leads Facebook" })).toBeVisible();
  await expect(page.getByText("Page Access Token: configurado")).toBeVisible();
  await page.getByLabel("Form IDs").fill(E2E.meta[project].form);
  await page.getByRole("button", { name: "Salvar formulários" }).click();
  await expect(page.getByText("Configurações salvas.")).toBeVisible();
  await expect(page.locator("body")).not.toContainText(GRAPH_TOKEN);

  await page.getByRole("link", { name: "Voltar" }).click();
  await page.getByRole("button", { name: "Sincronizar com Facebook" }).click();
  await expect(page.getByText(/Sincronização concluída/)).toBeVisible();

  const name = `Anuncio 1 ${project}`;
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toContainText("created");
  await expect(row).toContainText(`Campanha Meta ${project}`);
  await expect(row.getByRole("link", { name: "Abrir WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/\d+$/);
  await expect(row.getByRole("button", { name: "Reprocessar lead" })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("meta-leads.png"), fullPage: true });

  const status = page.getByLabel("Status do processamento");
  await status.selectOption("error");
  await expect(row).toHaveCount(0);
  await status.selectOption("");

  await row.getByRole("button", { name, exact: true }).click();
  await expect(dialog(page)).toContainText("Lead capturado — Facebook Lead Ads");
  await expect(dialog(page)).toContainText("Outros campos do formulário");
  await expect(dialog(page)).toContainText("vidas");
  await dialog(page).getByRole("link", { name: /^Abrir Lead #/ }).click();
  await expect(page).toHaveURL(/\/green_crm\/lead\/\d+$/);
  await expect(page.getByRole("heading", { name })).toBeVisible();
  expect(errors).toEqual([]);
});

test("J11 · equipe sem flags consulta os leads, mas não sincroniza nem configura", async ({ page }) => {
  const errors = watchErrors(page);
  await login(page, "equipe@example.test");
  await goTo(page, "Leads Meta Ads");
  await expect(page.getByRole("heading", { name: "Trafego Pago / Facebook Leads" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sincronizar com Facebook" })).toHaveCount(0);
  await expect(page.locator('a[href="/green_meta_leads/settings"]')).toHaveCount(0);
  await page.goto("/green_meta_leads/settings");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByLabel("Form IDs")).toHaveCount(0);
  expect(errors).toEqual([]);
});
