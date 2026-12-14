/**
 * Jornada da seção 1 do plano de produto, pela interface e pela API, com quatro pessoas sintéticas:
 * gerente (Lia), duas consultoras/consultores (Ana e Caio) e financeiro (Bia).
 * Capturas em test-results; com GREEN_CAPTURAS=1 vão para docs/evolucao/capturas.
 */
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { E2E } from "./env";
import { apiSession, dialog, login, submit, syncMeta, watchErrors } from "./helpers";

test.describe.configure({ mode: "serial" });

const CONSULTANT = ["green_crm_view", "green_crm_manage_leads", "green_crm_manage_sales"];
const ids = { lead: 0, quote: 0, sale: 0, ana: 0, caio: 0 };
let tag = "";
const email = (who: string) => `${who}-${tag}@example.test`;
const leadName = () => `Triagem ${tag}`;

async function capture(page: Page, info: TestInfo, name: string) {
  const file = `${info.project.name}-${name}.png`;
  await page.screenshot({ path: process.env.GREEN_CAPTURAS ? `docs/evolucao/capturas/${file}` : info.outputPath(file), fullPage: true });
}

async function switchTo(page: Page, who: string) {
  const logout = page.getByRole("button", { name: "Sair" });
  await page.goto("/");
  if (await logout.isVisible().catch(() => false)) await logout.click();
  await login(page, email(who));
}

test.beforeAll(async ({ playwright }, info) => {
  tag = info.project.name;
  const request = await playwright.request.newContext({ baseURL: `http://127.0.0.1:${E2E.port}` });
  const admin = await apiSession(request);
  const ok = async (url: string, data: unknown = {}) => {
    const result = await admin.post(url, data);
    expect([url, result.status, result.body.message]).toEqual([url, 200, result.body.message]);
    return result.body;
  };
  const person = async (who: string, firstName: string, permissions: string[], scopes: Record<string, string>) =>
    (await ok("/users", { first_name: firstName, last_name: tag, email: email(who), status: "active", password: E2E.password, permissions, scopes })).id as number;

  const lia = await person("lia", "Lia", [...CONSULTANT, "green_crm_transfer_leads", "green_crm_view_passwords"], { carteira: "teams", vendas: "teams", financeiro: "none" });
  ids.ana = await person("ana", "Ana", [...CONSULTANT, "green_crm_view_passwords", "green_crm_manage_passwords"], { carteira: "own", vendas: "own", financeiro: "none" });
  ids.caio = await person("caio", "Caio", CONSULTANT, { carteira: "own", vendas: "own", financeiro: "none" });
  await person("bia", "Bia", ["green_crm_view", "green_crm_view_commissions", "green_crm_manage_commissions"], { carteira: "none", vendas: "all", financeiro: "all" });
  const team = (await ok("/teams", { name: `Norte ${tag}` })).id;
  await ok(`/teams/${team}/members`, { profile_id: lia, is_manager: 1 });
  for (const id of [ids.ana, ids.caio]) await ok(`/teams/${team}/members`, { profile_id: id });

  // O lead de teste da Meta chega pela sincronização e fica na triagem, sem responsável.
  await ok("/meta/settings", { green_meta_form_ids: E2E.jornada[tag as keyof typeof E2E.jornada].form, green_meta_since_days: 30 });
  await syncMeta(admin);
  const found = await admin.get(`/leads?search=${encodeURIComponent(leadName())}`);
  expect(found.total).toBe(1);
  expect(found.data[0].owner_id).toBeNull();
  ids.lead = found.data[0].id;
  await request.dispose();
});

test("gerente vê o lead na triagem e distribui para Ana", async ({ page }, info) => {
  const errors = watchErrors(page);
  await switchTo(page, "lia");
  await page.goto("/green_crm/leads");
  await page.getByRole("button", { name: "Sem responsável" }).click();
  const row = page.getByRole("row").filter({ hasText: leadName() });
  await expect(row).toContainText("Sem responsável");
  await capture(page, info, "01-gerente-triagem");

  await row.getByRole("button", { name: "Distribuir" }).click();
  await dialog(page).getByLabel("Novo responsável").selectOption({ label: `Ana ${tag}` });
  await dialog(page).getByLabel("Motivo").fill("Distribuição da triagem");
  await capture(page, info, "02-gerente-distribui");
  await submit(page, "Distribuir");
  await expect(page.getByText("Oportunidade transferida.")).toBeVisible();
  // Deixou de ser da triagem.
  await expect(row).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("Caio não recebe nada da oportunidade de Ana, pela tela nem pela API", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  await switchTo(page, "caio");
  await page.goto("/green_crm/leads");
  await expect(page.getByText("Nenhum cliente na sua carteira.")).toBeVisible();
  await expect(page.getByTestId("lead-total")).toHaveText("0 cliente(s)");
  await page.getByRole("searchbox", { name: "Buscar clientes" }).fill(leadName());
  await expect(page.getByText("Nenhum cliente com esses filtros.")).toBeVisible();
  await capture(page, info, "03-caio-sem-dados");
  await page.goto(`/green_crm/lead/${ids.lead}`);
  await expect(page.getByRole("alert")).toContainText("Lead não encontrado.");
  await capture(page, info, "04-caio-endereco-direto");

  const session = await apiSession(request, email("caio"));
  expect((await session.get("/leads")).total).toBe(0);
  expect((await session.get(`/leads?search=${encodeURIComponent(leadName())}`)).data).toEqual([]);
  expect(await session.status(`/leads/${ids.lead}`)).toBe(404);
  expect(await session.status(`/leads/${ids.lead}/form`)).toBe(404);
  expect(await session.status(`/leads/${ids.lead}/transfer`)).toBe(403);
  expect(await session.status("/leads/export")).toBe(403);
  expect((await session.post(`/leads/${ids.lead}/interactions`, { subject: "tentativa" })).status).toBe(404);
  expect((await session.post("/quotes", { lead_id: ids.lead })).status).toBeGreaterThanOrEqual(400);
  expect(errors).toEqual([]);
});

test("Ana registra o contato, agenda, compara duas opções, aceita uma e converte", async ({ page }, info) => {
  const errors = watchErrors(page);
  await switchTo(page, "ana");
  await page.goto("/green_crm/leads");
  await expect(page.getByTestId("lead-total")).toHaveText("1 cliente(s)");
  await capture(page, info, "05-ana-carteira");
  await page.getByRole("row").filter({ hasText: leadName() }).getByRole("link", { name: "Abrir ficha" }).click();
  await expect(page.getByRole("heading", { name: leadName() })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Comissões" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Auditoria" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Transferir" })).toHaveCount(0);

  await page.getByRole("button", { name: "Registrar interação" }).first().click();
  await dialog(page).getByRole("textbox", { name: "Assunto" }).fill("Primeiro contato");
  await dialog(page).getByRole("textbox", { name: "Descricao" }).fill("Pediu duas opções.");
  await submit(page);
  await page.getByRole("button", { name: "Criar tarefa" }).first().click();
  await dialog(page).getByRole("textbox", { name: "Título" }).fill("Enviar comparativo");
  await dialog(page).getByLabel("Vencimento").fill("2030-01-15T10:00");
  await submit(page);
  await capture(page, info, "06-ana-ficha");

  await page.getByRole("button", { name: "Nova cotação" }).first().click();
  await dialog(page).getByRole("combobox", { name: "Operadora", exact: true }).selectOption({ label: "AMIL" });
  await dialog(page).getByRole("textbox", { name: "Valor mensal" }).fill("900,00");
  await submit(page);
  await expect(page).toHaveURL(/\/green_crm\/quote\/\d+$/);
  ids.quote = Number(page.url().split("/").pop());
  await page.getByRole("button", { name: "Adicionar opção" }).click();
  await dialog(page).getByRole("combobox", { name: "Operadora", exact: true }).selectOption({ label: "BRADESCO" });
  await dialog(page).getByRole("textbox", { name: "Valor mensal" }).fill("850,00");
  await submit(page);
  await capture(page, info, "07-ana-comparador");

  // Com duas opções, o aceite exige dizer qual.
  await page.getByRole("button", { name: "Marcar aceita" }).click();
  await dialog(page).getByRole("radio", { name: /BRADESCO/ }).check();
  await capture(page, info, "08-ana-aceite");
  await submit(page, "Confirmar aceite");
  await page.getByRole("button", { name: "Converter opção selecionada em venda" }).click();
  await submit(page, "Confirmar venda");

  await expect(page).toHaveURL(/\/green_crm\/sales\/\d+$/);
  ids.sale = Number(page.url().split("/").pop());
  await expect(page.getByRole("region", { name: "Contrato" })).toContainText("BRADESCO");
  await expect(page.locator("main")).toContainText("Pendente");
  // Ana não tem permissão de comissão: nada de comissão na tela.
  await expect(page.locator("main")).not.toContainText("Comiss");
  await capture(page, info, "09-ana-venda");
  expect(errors).toEqual([]);
});

test("financeiro vê a venda com comissão a configurar e nenhuma carteira", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  await switchTo(page, "bia");
  await page.goto(`/green_crm/sales/${ids.sale}`);
  await expect(page.getByRole("status").filter({ hasText: "Comissão a configurar" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Comissões" })).toBeVisible();
  await capture(page, info, "10-financeiro-venda");
  await page.goto("/green_crm/leads");
  await expect(page.getByTestId("lead-total")).toHaveText("0 cliente(s)");

  const session = await apiSession(request, email("bia"));
  expect(await session.status(`/leads/${ids.lead}`)).toBe(404);
  expect(errors).toEqual([]);
});

test("gerente acompanha a carteira sem o cofre privado; repetir não duplica", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const ana = await apiSession(request, email("ana"));
  const secret = await ana.post("/passwords", { title: `Portal pessoal ${tag}`, password: "senha-privada-sintetica", visibility_scope: "private", login_username: "ana" });
  expect(secret.status).toBe(200);

  await switchTo(page, "lia");
  await page.goto("/green_crm/leads");
  const row = page.getByRole("row").filter({ hasText: leadName() });
  await expect(row).toContainText(`Ana ${tag}`);
  await expect(row).toContainText("Vendido");
  await capture(page, info, "11-gerente-carteira");
  // As larguras intermediárias pedidas pelo plano, uma vez.
  if (info.project.name === "desktop") {
    for (const width of [1280, 768]) {
      await page.setViewportSize({ width, height: 900 });
      await capture(page, info, `12-lista-${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  await page.goto("/green_crm/passwords");
  await expect(page.getByRole("heading", { name: "Banco de senhas" })).toBeVisible();
  await expect(page.locator("main")).not.toContainText(`Portal pessoal ${tag}`);

  const lia = await apiSession(request, email("lia"));
  expect((await lia.get("/passwords")).data.map((p: any) => p.title)).not.toContain(`Portal pessoal ${tag}`);

  // O mesmo evento da Meta e a mesma conversão, de novo.
  const admin = await apiSession(request);
  await syncMeta(admin);
  expect((await admin.get(`/leads?search=${encodeURIComponent(leadName())}`)).total).toBe(1);
  const again = await ana.post(`/quotes/${ids.quote}/convert`);
  expect(again.status).toBe(409);
  expect(again.body.sale_id).toBe(ids.sale);
  expect((await ana.get(`/sales?lead_id=${ids.lead}`)).data).toHaveLength(1);
  expect(errors).toEqual([]);
});
