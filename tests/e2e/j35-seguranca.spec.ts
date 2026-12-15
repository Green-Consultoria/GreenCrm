import { expect, test } from "@playwright/test";
import { GRAPH_TOKEN } from "../support/graph";
import { login, watchErrors } from "./helpers";

/** Os valores que o servidor de teste usa (tests/e2e/server.ts). Nenhum deles pode chegar ao navegador. */
const SECRETS = [
  "segredo-local-somente-para-testes-0123456789",
  "segredo-artificial-do-app",
  "verificacao-artificial",
  GRAPH_TOKEN,
  Buffer.alloc(32, 1).toString("base64"),
  "api_login",
  "postgres://",
];
const NAMES = /LOCAL_AUTH_SECRET|VAULT_KEYS|META_APP_SECRET|META_PAGE_ACCESS_TOKEN|META_WEBHOOK_VERIFY_TOKEN|SUPABASE_JWT_SECRET|service_role|DATABASE_URL/;

test("J35 · o pacote servido ao navegador não leva segredo, nome de variável do servidor nem mapa de código", async ({ request }) => {
  const html = await (await request.get("/")).text();
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1]!);
  expect(assets.length).toBeGreaterThan(1);
  for (const asset of [...new Set(assets)]) {
    const response = await request.get(asset);
    expect(response.status(), asset).toBe(200);
    if (!/\.(js|css)$/.test(asset)) continue;
    const text = await response.text();
    for (const secret of SECRETS) expect(text, `${asset} contém ${secret.slice(0, 8)}…`).not.toContain(secret);
    expect(text, asset).not.toMatch(NAMES);
    // Sem mapa de código: o navegador não recebe o fonte original.
    expect(text, asset).not.toMatch(/sourceMappingURL/);
    // O servidor devolve a página inicial para caminhos desconhecidos; o que não pode vir é um mapa de código.
    expect(await (await request.get(`${asset}.map`)).text(), `${asset}.map`).not.toMatch(/"mappings"|"sourcesContent"/);
  }
  for (const secret of SECRETS) expect(html).not.toContain(secret);
});

test("J35 · nenhuma resposta da API para o administrador traz segredo, hash de senha ou chave do cofre", async ({ page }) => {
  const errors = watchErrors(page);
  const bodies: string[] = [];
  page.on("response", async (response) => {
    if (!response.url().includes("/api/") || !response.headers()["content-type"]?.includes("json")) return;
    bodies.push(await response.text().catch(() => ""));
  });
  await login(page);
  for (const path of ["/green_meta_leads/settings", "/usuarios", "/green_crm/passwords", "/green_crm/settings/statuses", "/green_crm"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
  }
  expect(bodies.length).toBeGreaterThan(5);
  const all = bodies.join("\n");
  for (const secret of SECRETS) expect(all, secret).not.toContain(secret);
  expect(all).not.toMatch(/\$argon2|scrypt\$|password_hash|local_credentials/);
  expect(errors).toEqual([]);
});

test("J35 · limite de requisições e banco fora do ar chegam à pessoa em português, sem quebrar a tela", async ({ page }, info) => {
  const errors = watchErrors(page);
  await login(page);
  await page.route("**/api/leads?*", (route) => route.fulfill({
    status: 429, headers: { "retry-after": "12" }, contentType: "application/json",
    body: JSON.stringify({ success: false, message: "Muitas requisições em pouco tempo. Aguarde 12 s e tente de novo." }),
  }));
  await page.goto("/green_crm/leads");
  const alert = page.getByRole("alert").filter({ hasText: "Muitas requisições em pouco tempo" });
  await expect(alert.first()).toContainText("Aguarde 12 s e tente de novo.");
  await page.screenshot({ path: `.tmp/g41/${info.project.name}-limite.png`, fullPage: true });

  await page.unroute("**/api/leads?*");
  await page.route("**/api/leads?*", (route) => route.fulfill({
    status: 503, headers: { "retry-after": "5" }, contentType: "application/json",
    body: JSON.stringify({ success: false, code: "database_unavailable", message: "O banco de dados está indisponível no momento. Tente de novo em instantes." }),
  }));
  await page.goto("/green_crm/leads");
  await expect(page.getByRole("alert").filter({ hasText: "banco de dados está indisponível" }).first()).toBeVisible();
  await page.screenshot({ path: `.tmp/g41/${info.project.name}-banco.png`, fullPage: true });
  expect(errors).toEqual([]);
});
