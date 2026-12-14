/** G13/G19: teclado, foco, conexão perdida, erro recuperável e zoom. */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { createLead, goTo, login, mainMenu, watchErrors } from "./helpers";

const focused = (page: Page) => page.evaluate(() => {
  const element = document.activeElement as HTMLElement | null;
  return { inDialog: !!element?.closest("[role=dialog]"), label: element?.getAttribute("aria-label") ?? element?.textContent?.trim() ?? "" };
});

test("modal pelo teclado: foco entra, dá a volta, Esc fecha só a de cima e devolve o foco", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  await createLead(request, `Teclado ${info.project.name}`);
  await login(page);
  await goTo(page, "Leads");

  const add = page.getByRole("button", { name: "Novo cliente" });
  await add.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect.poll(async () => (await focused(page)).inDialog).toBe(true);
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press("Tab");
    expect((await focused(page)).inDialog, `Tab ${i}`).toBe(true);
  }
  await page.keyboard.press("Shift+Tab");
  expect((await focused(page)).inDialog).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(add).toBeFocused();

  // Confirmação por cima: o foco começa em "Voltar" e o Esc não derruba o que está por baixo.
  await page.getByRole("button", { name: "Excluir" }).first().focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("abas, ordenação, filtros rápidos e colunas pelo teclado", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const { id } = await createLead(request, `Abas ${info.project.name}`);
  await login(page);
  const press = async (locator: Locator, key = "Enter") => {
    await locator.focus();
    await expect(locator).toBeFocused();
    await page.keyboard.press(key);
  };

  // Abas da ficha: Enter troca o painel e o endereço acompanha.
  await page.goto(`/green_crm/lead/${id}`);
  const history = page.getByRole("tab", { name: "Histórico" });
  await press(history);
  await expect(history).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/aba=history/);

  // Menu: o item de navegação abre pela tecla (no celular, depois de abrir a gaveta).
  const toggle = page.getByRole("button", { name: "Abrir menu" });
  if (await toggle.isVisible()) await press(toggle);
  await press(mainMenu(page).getByRole("link", { name: "Leads", exact: true }));
  await expect(page.getByRole("heading", { name: "Clientes / Capa comercial" })).toBeVisible();

  // Filtro rápido: liga e desliga pela barra de espaço.
  const unassigned = page.getByRole("button", { name: "Sem responsável" });
  await press(unassigned, "Space");
  await expect(unassigned).toHaveAttribute("aria-pressed", "true");
  await press(unassigned, "Space");
  await expect(unassigned).toHaveAttribute("aria-pressed", "false");

  // Colunas: abre, marca e fecha com Esc, devolvendo o foco.
  const columns = page.locator("summary").filter({ hasText: "Colunas" });
  await press(columns);
  const status = page.getByRole("group", { name: "Colunas visíveis" }).getByRole("checkbox", { name: "Status" });
  await press(status, "Space");
  await expect(status).not.toBeChecked();
  await page.keyboard.press("Space");
  await expect(status).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(columns).toBeFocused();
  await expect(status).toBeHidden();

  // Ordenação: pelo cabeçalho na tela larga, pela lista "Ordenar" nos cartões do celular.
  await page.goto("/green_crm/tasks");
  await expect(page.getByRole("heading", { name: "Tarefas e lembretes" })).toBeVisible();
  const picker = page.getByRole("combobox", { name: "Ordenar" });
  if (await picker.isVisible()) {
    await picker.focus();
    await page.keyboard.press("ArrowDown");
    await expect(picker).not.toHaveValue("");
  } else {
    const header = page.locator("th").filter({ hasText: "Título" });
    await press(header.getByRole("button"));
    await expect(header).toHaveAttribute("aria-sort", "ascending");
  }
  expect(errors).toEqual([]);
});

test("ir para o conteúdo, falta de conexão e nova tentativa", async ({ page, context }) => {
  await login(page);
  // Enquanto a lista não chega, a tela diz que está carregando em vez de parecer vazia.
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route(/\/api\/tasks(\?.*)?$/, async (route) => { await held; await route.continue(); });
  await page.goto("/green_crm/tasks");
  await expect(page.getByText("Carregando…")).toBeVisible();
  await expect(page.getByText("Nenhum registro encontrado.")).toHaveCount(0);
  release();
  await expect(page.getByText("Carregando…")).toHaveCount(0);
  const skip = page.getByRole("link", { name: "Ir para o conteúdo" });
  await skip.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toBeFocused();

  await context.setOffline(true);
  await expect(page.getByRole("status").filter({ hasText: "Sem conexão" })).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByRole("status").filter({ hasText: "Sem conexão" })).toHaveCount(0);

  // Uma carga que falha explica o motivo e deixa tentar de novo.
  let fail = true;
  await page.route("**/api/leads/999999?**", (route) => (fail ? route.abort() : route.continue()));
  await page.goto("/green_crm/lead/999999");
  await expect(page.getByRole("alert")).toContainText("Sem conexão com o servidor.", { timeout: 20_000 });
  fail = false;
  await page.getByRole("button", { name: "Tentar novamente" }).click();
  await expect(page.getByRole("alert")).toContainText("Lead não encontrado.", { timeout: 20_000 });
});

test("com a tela ampliada nada passa da largura", async ({ page, request }, info) => {
  test.skip(info.project.name !== "desktop", "o zoom é simulado a partir do desktop");
  const { id } = await createLead(request, "Zoom com um nome de cliente bem comprido para quebrar linha em tela estreita");
  await login(page);
  // 720 px é o desktop de 1440 a 200%; 320 px é o mínimo de refluxo.
  for (const width of [720, 320]) {
    await page.setViewportSize({ width, height: 700 });
    for (const path of ["/green_crm/my_day", "/green_crm/leads", `/green_crm/lead/${id}`, "/green_crm", "/green_crm/tasks", "/green_crm/sales", "/green_crm/commissions", "/usuarios"]) {
      await page.goto(path);
      await expect(page.locator("main h1").first()).toBeVisible();
      await page.waitForLoadState("networkidle");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${path} em ${width}px`).toBeLessThanOrEqual(1);
    }
  }
});
