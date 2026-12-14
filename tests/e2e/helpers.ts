import { expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { E2E } from "./env";

export async function login(page: Page, email = "admin@example.test") {
  await page.goto("/");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha").fill(E2E.password);
  await page.getByRole("button", { name: "Entrar" }).click();
  // Só segue quando o login terminou (entrou ou recusou).
  await expect(page.getByRole("button", { name: "Sair" }).or(page.getByRole("alert")).first()).toBeVisible();
}

/** Arrastar nativo do HTML5: o segundo movimento é o que dispara dragover no Playwright. */
export async function drag(page: Page, source: Locator, target: Locator) {
  await source.hover();
  const box = (await source.boundingBox())!;
  await page.mouse.down();
  // Inicia o arraste antes de rolar o quadro até a coluna de destino.
  await page.mouse.move(box.x + box.width / 2 + 12, box.y + box.height / 2 + 12, { steps: 4 });
  await target.hover();
  await target.hover();
  await page.mouse.up();
}

export const mainMenu = (page: Page) => page.getByRole("navigation", { name: "Menu principal", includeHidden: true });

export async function goTo(page: Page, label: string) {
  const toggle = page.getByRole("button", { name: "Abrir menu" });
  if (await toggle.isVisible()) await toggle.click();
  await mainMenu(page).getByRole("link", { name: label, exact: true }).click();
}

export const dialog = (page: Page) => page.getByRole("dialog").last();

export async function submit(page: Page, button = "Salvar") {
  await dialog(page).getByRole("button", { name: button, exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

export async function apiSession(request: APIRequestContext, email = "admin@example.test") {
  const login = await request.post("/api/auth/local-login", { data: { email, password: E2E.password } });
  const headers = { authorization: `Bearer ${(await login.json()).token}` };
  return {
    get: async (url: string) => (await request.get(`/api${url}`, { headers })).json(),
    status: async (url: string) => (await request.get(`/api${url}`, { headers })).status(),
    post: async (url: string, data: unknown = {}) => {
      const response = await request.post(`/api${url}`, { headers, data: data as object });
      return { status: response.status(), body: await response.json() };
    },
  };
}

/** Pede a sincronização da Meta e espera o processador terminar. */
export async function syncMeta(session: Awaited<ReturnType<typeof apiSession>>) {
  const asked = await session.post("/meta/sync");
  expect(asked.status).toBe(200);
  await expect
    .poll(async () => {
      const run = (await session.get("/meta/overview")).last_run;
      return run?.id >= asked.body.run_id ? run.status : "queued";
    }, { timeout: 20_000 })
    .toBe("success");
}

/** Lead sintético criado pela API, para os testes que começam depois do cadastro. */
export async function createLead(request: APIRequestContext, name: string, extra: Record<string, unknown> = {}) {
  const session = await apiSession(request);
  const lookups = await session.get("/lookups");
  const operator = lookups.operators.find((o: any) => o.name === "AMIL");
  const status = lookups.statuses.find((s: any) => s.title === "Novo");
  const created = await session.post("/leads", { name, status_id: status.id, current_operator_id: operator.id, ...extra });
  expect(created.status).toBe(200);
  return { id: created.body.id as number, session };
}

/** Falha o teste se a página gerar erro de script. */
export function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}
