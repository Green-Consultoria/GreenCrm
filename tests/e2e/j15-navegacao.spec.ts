/** G14/G15: entrar, sessão vencida, menu por rotina, busca de cliente e voltar ao mesmo ponto da lista. */
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { E2E } from "./env";
import { apiSession, createLead, goTo, login, mainMenu, watchErrors } from "./helpers";

// Capturas em test-results; com GREEN_CAPTURAS=1 vão para docs/evolucao/capturas.
async function capture(page: Page, info: TestInfo, name: string) {
  const file = `${info.project.name}-${name}.png`;
  await page.screenshot({ path: process.env.GREEN_CAPTURAS ? `docs/evolucao/capturas/${file}` : info.outputPath(file) });
}

test("sessão vencida avisa e volta ao mesmo endereço; sair não deixa o endereço para a próxima pessoa", async ({ page }, info) => {
  const errors = watchErrors(page);
  await login(page);
  await page.goto("/green_crm/sales");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Vendas" })).toBeVisible();

  await page.evaluate(() => sessionStorage.setItem("green.token", "vencido"));
  await goTo(page, "Cotações");
  await expect(page.getByRole("alert")).toHaveText("Sua sessão expirou. Entre novamente para continuar de onde parou.");
  await capture(page, info, "10-sessao-vencida");
  await page.getByLabel("E-mail").fill("admin@example.test");
  await page.getByLabel("Senha").fill(E2E.password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/green_crm\/quotes$/);

  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page).toHaveURL(/\/$/);
  await login(page, "equipe@example.test");
  await expect(page.getByRole("heading", { name: "Green Dashboard" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("menu por rotina, busca de cliente e volta à mesma página da lista", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const tag = `Pagina${info.project.name}`;
  const api = await apiSession(request);
  for (let i = 1; i <= 27; i++) expect((await api.post("/leads", { name: `${tag} ${String(i).padStart(2, "0")}` })).status).toBe(200);
  await createLead(request, `Sozinho ${info.project.name}`);

  await login(page);
  if (info.project.name === "mobile") await page.getByRole("button", { name: "Abrir menu" }).click();
  await expect(mainMenu(page).getByRole("heading")).toHaveText(["Rotina", "Negócios", "Financeiro", "Marketing", "Gestão e sistema"]);
  await capture(page, info, "11-menu");
  if (info.project.name === "mobile") {
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Abrir menu" })).toHaveAttribute("aria-expanded", "false");
  } else {
    // Numa tela de 900px o último item cabe inteiro acima de "Recolher menu".
    const last = await mainMenu(page).getByRole("link", { name: "Usuários e permissões" }).boundingBox();
    const collapse = await page.getByRole("button", { name: "Recolher menu" }).boundingBox();
    expect(last!.y + last!.height).toBeLessThanOrEqual(collapse!.y);
    await page.getByRole("button", { name: "Recolher menu" }).click();
    await page.reload();
    await expect(page.getByRole("button", { name: "Recolher menu" })).toHaveAttribute("aria-pressed", "true");
    // Recolhido, o item continua com o mesmo nome.
    await expect(mainMenu(page).getByRole("link", { name: "Vendas", exact: true })).toBeVisible();
    await capture(page, info, "12-menu-recolhido");
    await page.getByRole("button", { name: "Recolher menu" }).click();
  }

  await goTo(page, "Leads");
  await page.getByRole("searchbox", { name: "Buscar clientes" }).fill(tag);
  await expect(page.getByTestId("lead-total")).toHaveText("27 cliente(s)");
  // Voltar da ficha devolve a rolagem de onde se saiu.
  const row = page.getByRole("link", { name: "Abrir ficha" }).nth(20);
  await row.scrollIntoViewIfNeeded();
  const left = await page.evaluate(() => window.scrollY);
  expect(left).toBeGreaterThan(300);
  await row.click();
  await expect(page.getByRole("heading", { name: new RegExp(tag) })).toBeVisible();
  await page.getByRole("link", { name: "Leads", exact: true }).filter({ visible: true }).last().click();
  await expect.poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - left)).toBeLessThanOrEqual(5);

  await page.getByRole("button", { name: "Próxima" }).click();
  await expect(page.getByText("Página 2 de 2")).toBeVisible();
  await page.getByRole("link", { name: "Abrir ficha" }).first().click();
  await expect(page.getByRole("heading", { name: new RegExp(tag) })).toBeVisible();
  await page.getByRole("link", { name: "Leads" , exact: true }).filter({ visible: true }).last().click();
  await expect(page.getByText("Página 2 de 2")).toBeVisible();
  await expect(page.getByRole("searchbox", { name: "Buscar clientes" })).toHaveValue(tag);

  await page.getByRole("searchbox", { name: "Ir para cliente" }).fill(tag);
  await expect(page.getByRole("button", { name: "Ver os 27 na lista" })).toBeVisible();
  await capture(page, info, "13-busca-cliente");
  // O código que a lista mostra em "Cod Cliente" também encontra o cliente.
  const code = (await api.get(`/leads?search=${encodeURIComponent(`Sozinho ${info.project.name}`)}`)).data[0].client_code as string;
  await page.getByRole("searchbox", { name: "Ir para cliente" }).fill(code);
  await expect(page.getByRole("list", { name: "Clientes encontrados" }).getByRole("button")).toHaveCount(1);
  await page.getByRole("button", { name: new RegExp(`Sozinho ${info.project.name}`) }).click();
  await expect(page.getByRole("heading", { name: `Sozinho ${info.project.name}` })).toBeVisible();
  expect(errors).toEqual([]);
});

test("quem não alcança o cliente não o encontra pela busca do topo", async ({ page, request }, info) => {
  const name = `Alheio ${info.project.name}`;
  await createLead(request, name);
  const api = await apiSession(request);
  const email = `so-meus-${info.project.name}@example.test`;
  expect((await api.post("/users", { first_name: "So", email, status: "active", password: E2E.password, permissions: ["green_crm_view"], scopes: { carteira: "own" } })).status).toBe(200);
  await login(page, email);
  await page.getByRole("searchbox", { name: "Ir para cliente" }).fill(name);
  await expect(page.getByRole("list", { name: "Clientes encontrados" })).toHaveText("Nenhum cliente no seu alcance.");
});
