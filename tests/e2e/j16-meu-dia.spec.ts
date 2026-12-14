/** G16: a consultora entra, atende o que está na fila e não perde o lugar. */
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { E2E } from "./env";
import { apiSession, dialog, goTo, login, submit, watchErrors } from "./helpers";

async function capture(page: Page, info: TestInfo, name: string) {
  const file = `${info.project.name}-${name}.png`;
  await page.screenshot({ path: process.env.GREEN_CAPTURAS ? `docs/evolucao/capturas/${file}` : info.outputPath(file) });
}

test("meu dia: fila vazia orienta; concluir o retorno tira da fila e atualiza a ficha", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const admin = await apiSession(request);
  const email = `meu-dia-${info.project.name}@example.test`;
  const created = await admin.post("/users", {
    first_name: "Dalva", email, status: "active", password: E2E.password,
    permissions: ["green_crm_view", "green_crm_manage_leads"], scopes: { carteira: "own" },
  });
  expect(created.status).toBe(200);

  await login(page, email);
  await expect(page.getByRole("heading", { name: "Meu dia" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Nada pendente para agora" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Equipe" })).toHaveCount(0);
  await capture(page, info, "15-meu-dia-vazio");

  const mine = await apiSession(request, email);
  const retorno = `Retorno ${info.project.name}`;
  const novo = `Primeiro ${info.project.name}`;
  const comRetorno = (await mine.post("/leads", { name: retorno })).body.id as number;
  await mine.post("/leads", { name: novo });
  await mine.post(`/leads/${comRetorno}/followup`, { next_followup_at: "2020-01-10T09:00" });
  await mine.post("/tasks", { title: "Enviar proposta", due_date: "2020-01-09T09:00" });
  await page.reload();

  const atrasadas = page.getByRole("region", { name: "Atrasadas" });
  const esperando = page.getByRole("region", { name: "Aguardando primeiro contato" });
  await expect(atrasadas.getByRole("listitem")).toHaveCount(2);
  await expect(esperando.getByRole("listitem")).toHaveCount(1);
  await capture(page, info, "14-meu-dia");

  await atrasadas.getByRole("button", { name: "Concluir: Enviar proposta" }).click();
  await expect(atrasadas.getByRole("listitem")).toHaveCount(1);
  await atrasadas.getByRole("button", { name: `Concluir: ${retorno}` }).click();
  await dialog(page).getByLabel("O que aconteceu").fill("Cliente pediu a proposta");
  await submit(page);
  await expect(atrasadas).toHaveCount(0);

  // A próxima ação é quem ainda espera o primeiro contato.
  await page.getByRole("button", { name: "Próxima ação" }).click();
  await expect(page.getByRole("heading", { name: novo })).toBeVisible();
  await goTo(page, "Meu dia");
  await esperando.getByRole("button", { name: `Registrar atendimento: ${novo}` }).click();
  await dialog(page).getByLabel("Assunto").fill("Primeira conversa");
  await submit(page);
  await expect(page.getByRole("heading", { name: "Nada pendente para agora" })).toBeVisible();

  await page.goto(`/green_crm/lead/${comRetorno}`);
  await expect(page.getByText("Próximo follow-up").locator("..")).toContainText("-");
  await page.getByRole("tab", { name: "Histórico" }).click();
  await expect(page.getByText("Cliente pediu a proposta")).toBeVisible();
  expect(errors).toEqual([]);
});

test("meu dia: o cartão abre a lista com o mesmo total e o endereço guarda o filtro", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const admin = await apiSession(request);
  for (let i = 1; i <= 7; i++) await admin.post("/tasks", { title: `Pendência ${info.project.name} ${i}`, due_date: "2020-02-01T09:00" });

  await login(page);
  const card = page.getByRole("button", { name: /^\d+\s*Atrasadas$/ });
  const total = Number((await card.innerText()).match(/\d+/)![0]);
  expect(total).toBeGreaterThanOrEqual(7);
  await card.click();
  await expect(page).toHaveURL(/secao=atrasadas/);
  await expect(page.getByRole("region", { name: "Atrasadas" }).getByRole("listitem")).toHaveCount(Math.min(total, 25));
  await page.reload();
  await expect(card).toHaveAttribute("aria-pressed", "true");

  // Quem vê a carteira toda alterna entre a própria fila e a da equipe.
  await page.getByRole("button", { name: "Equipe" }).click();
  await expect(page).toHaveURL(/visao=equipe/);
  await expect(page.getByRole("button", { name: "Equipe" })).toHaveAttribute("aria-pressed", "true");
  expect(errors).toEqual([]);
});
