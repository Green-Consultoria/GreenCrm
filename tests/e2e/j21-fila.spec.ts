/** G22 e G23 pela tela: prazo do primeiro contato, distribuição à mão e rodízio ligado pela equipe. */
import { expect, test } from "@playwright/test";
import { E2E } from "./env";
import { apiSession, dialog, goTo, login, submit, syncMeta, watchErrors } from "./helpers";

const EXPEDIENTE = { weekdays: [1, 2, 3, 4, 5], start: "09:00", end: "18:00", holidays: "", firstContactHours: 2 };

test("fila: prazo, distribuição manual, rodízio e resumo da ficha", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const tag = info.project.name;
  const admin = await apiSession(request);
  const ok = async (url: string, data: unknown) => {
    const result = await admin.post(url, data);
    expect([url, result.status, result.body.message]).toEqual([url, 200, result.body.message]);
    return result.body;
  };
  const email = `rodizio-${tag}@example.test`;
  const consultant = (await ok("/users", {
    first_name: "Vez", last_name: tag, email, status: "active", password: E2E.password,
    permissions: ["green_crm_view", "green_crm_manage_leads"], scopes: { carteira: "own" },
  })).id;
  const teamName = `Rodízio ${tag}`;
  const team = (await ok("/teams", { name: teamName })).id;
  await ok(`/teams/${team}/members`, { profile_id: consultant });
  await ok("/meta/settings", { green_meta_form_ids: E2E.fila[tag as keyof typeof E2E.fila].form, green_meta_since_days: 30 });
  await syncMeta(admin);
  const manual = `Fila Manual ${tag}`;
  const automatic = `Fila Rodizio ${tag}`;

  await login(page);
  // Expediente o tempo todo, para o teste não depender da hora em que roda.
  await page.goto("/green_crm/settings/deadlines");
  await page.getByLabel("Sáb").check();
  await page.getByLabel("Dom").check();
  await page.getByLabel("Começa às").fill("00:00");
  await page.getByLabel("Termina às").fill("23:59");
  await page.getByRole("button", { name: "Salvar prazos" }).click();
  await expect(page.getByText("Prazos salvos.")).toBeVisible();

  await page.goto("/usuarios?aba=equipes");
  await page.getByRole("button", { name: `Editar equipe ${teamName}` }).click();
  await dialog(page).getByLabel("Usar rodízio para distribuir a fila").check();
  await dialog(page).getByLabel("Limite de oportunidades abertas por pessoa").fill("500");
  await submit(page);

  await goTo(page, "Triagem");
  const search = page.getByRole("searchbox", { name: "Buscar na tabela" });
  await search.fill(manual);
  const row = page.getByRole("row").filter({ hasText: manual });
  await expect(row).toContainText("Até ");
  await row.getByRole("button", { name: `Distribuir: ${manual}` }).click();
  await dialog(page).getByLabel("Novo responsável").selectOption({ label: `Vez ${tag}` });
  await dialog(page).getByLabel("Motivo").fill("Indicação do cliente");
  await submit(page, "Distribuir");
  await expect(row).toHaveCount(0);

  const rotation = page.getByRole("region", { name: "Rodízio" });
  const chip = rotation.getByRole("button", { name: new RegExp(`Vez ${tag}`) });
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "false");
  await expect(chip).toContainText("fora da vez");
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  await rotation.getByRole("button", { name: "Distribuir pelo rodízio" }).click();
  await expect(page.getByText(/oportunidades? distribuídas?\./)).toBeVisible();
  await search.fill(automatic);
  await expect(page.getByRole("row").filter({ hasText: automatic })).toHaveCount(0);

  const found = await admin.get(`/leads?search=${encodeURIComponent(automatic)}`);
  expect(found.data[0].owner_id).toBe(consultant);
  await page.goto(`/green_crm/lead/${found.data[0].id}`);
  const summary = page.locator("[aria-label='Resumo da oportunidade']");
  await expect(summary).toContainText("Primeiro contato");
  await expect(summary).toContainText("Até ");
  await expect(summary).toContainText("recebida em");

  // Deixa o banco compartilhado como estava para os testes seguintes.
  await ok("/teams", { id: team, name: teamName, rotation: 0 });
  await ok("/settings/deadlines", EXPEDIENTE);
  expect(errors).toEqual([]);
});
