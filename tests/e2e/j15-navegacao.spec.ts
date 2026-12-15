/** G14/G15: entrar, sessão vencida, menu por rotina, busca de cliente e voltar ao mesmo ponto da lista. */
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { E2E } from "./env";
import { apiSession, createLead, goTo, login, mainMenu, watchErrors } from "./helpers";

// Capturas em test-results; com GREEN_CAPTURAS=1 vão para docs/evolucao/capturas.
async function capture(page: Page, info: TestInfo, name: string) {
  const file = `${info.project.name}-${name}.png`;
  await page.screenshot({ path: process.env.GREEN_CAPTURAS ? `docs/evolucao/capturas/${file}` : info.outputPath(file) });
}

/** Abre a busca rápida pelo botão do topo e devolve o campo. */
async function openSearch(page: Page) {
  await page.getByRole("button", { name: "Buscar cliente ou página" }).click();
  const field = page.getByRole("searchbox", { name: "Ir para cliente" });
  await expect(field).toBeFocused();
  return field;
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
  await expect(page.getByRole("heading", { name: "Meu dia" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("menu por rotina, busca de cliente e volta à mesma página da lista", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const tag = `Pagina${info.project.name}`;
  const api = await apiSession(request);
  for (let i = 1; i <= 27; i++) expect((await api.post("/leads", { name: `${tag} ${String(i).padStart(2, "0")}` })).status).toBe(200);
  await createLead(request, `Sozinho ${info.project.name}`);

  await login(page);
  // Atalhos no rodapé: os quatro primeiros que a pessoa abre; o resto fica no menu.
  await expect(page.getByRole("navigation", { name: "Atalhos" }).getByRole("link")).toHaveText(["Meu dia", "Leads", "Funil / Kanban", "Vendas"]);
  await expect(page.getByRole("navigation", { name: "Atalhos" }).getByRole("link", { name: "Meu dia" })).toHaveAttribute("aria-current", "page");
  // O rótulo mais comprido (Funil / Kanban) ainda deixa o rodapé inteiro na tela, no celular também.
  await page.goto("/green_crm/kanban");
  const dock = page.getByRole("navigation", { name: "Atalhos" });
  await expect(dock.getByRole("link", { name: "Funil / Kanban" })).toHaveAttribute("aria-current", "page");
  const box = (await dock.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.goto("/green_crm/my_day");
  await page.getByRole("button", { name: "Abrir menu" }).click();
  await expect(page.getByRole("button", { name: "Abrir menu" })).toHaveAttribute("aria-expanded", "true");
  await expect(mainMenu(page).getByRole("heading")).toHaveText(["Rotina", "Negócios", "Financeiro", "Marketing", "Gestão e sistema"]);
  await capture(page, info, "11-menu");
  // Com o menu aberto o último item continua ao alcance (a folha rola) e Esc devolve o foco ao botão.
  await mainMenu(page).getByRole("link", { name: "Usuários e permissões" }).scrollIntoViewIfNeeded();
  await expect(mainMenu(page).getByRole("link", { name: "Usuários e permissões" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Abrir menu" })).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("button", { name: "Abrir menu" })).toBeFocused();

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

  const search = await openSearch(page);
  await search.fill(tag);
  await expect(page.getByRole("button", { name: "Ver os 27 na lista" })).toBeVisible();
  await capture(page, info, "13-busca-cliente");
  // O código que a lista mostra em "Cod Cliente" também encontra o cliente.
  const code = (await api.get(`/leads?search=${encodeURIComponent(`Sozinho ${info.project.name}`)}`)).data[0].client_code as string;
  await search.fill(code);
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
  await (await openSearch(page)).fill(name);
  await expect(page.getByRole("list", { name: "Clientes encontrados" })).toHaveText("Nenhum cliente no seu alcance.");
});

test("busca rápida por teclado, páginas e ações; tema claro e escuro lembrado neste aparelho", async ({ page }, info) => {
  const errors = watchErrors(page);
  await login(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  // Ctrl K abre, as páginas aparecem filtradas e Enter vai para a escolhida.
  await page.keyboard.press("Control+K");
  const field = page.getByRole("searchbox", { name: "Ir para cliente" });
  await expect(field).toBeFocused();
  await field.fill("Cotações");
  await expect(page.getByRole("list", { name: "Páginas" }).getByRole("button")).toHaveText(["Cotações"]);
  // Espera a busca de clientes terminar (nenhum com esse nome): a primeira linha é a página.
  await expect(page.getByRole("list", { name: "Clientes encontrados" })).toHaveText("Nenhum cliente no seu alcance.");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/green_crm\/quotes$/);
  await expect(page.getByRole("dialog", { name: "Busca rápida" })).toHaveCount(0);

  // "/" também abre, e Esc fecha sem ir a lugar nenhum.
  await page.keyboard.press("/");
  await expect(page.getByRole("dialog", { name: "Busca rápida" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Busca rápida" })).toHaveCount(0);
  await expect(page).toHaveURL(/\/green_crm\/quotes$/);

  // Tema: a ação da busca e o botão do topo trocam e a escolha sobrevive à recarga.
  await page.getByRole("button", { name: "Buscar cliente ou página" }).click();
  await page.getByRole("list", { name: "Ações" }).getByRole("button", { name: "Usar tema escuro" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("html")).toHaveAttribute("data-bs-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await capture(page, info, "14-tema-escuro");
  await page.getByRole("button", { name: "Usar tema claro" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(errors).toEqual([]);
});
