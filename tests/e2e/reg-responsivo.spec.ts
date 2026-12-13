/**
 * Responsividade: em cada tela e janela, nada pode passar da borda sem uma área que role na horizontal.
 * O cartão da página corta o excesso (overflow hidden), então olhar só a rolagem do documento não basta.
 */
import { expect, test, type Page } from "@playwright/test";
import { E2E } from "./env";
import { createLead, dialog, login, watchErrors } from "./helpers";

test.describe.configure({ mode: "serial" });

const LONG = "Nome bastante comprido para testar quebra de linha em telas estreitas";
const ids = { lead: 0, quote: 0, sale: 0, grade: 0, version: 0 };

test.beforeAll(async ({ playwright }, info) => {
  const request = await playwright.request.newContext({ baseURL: `http://127.0.0.1:${E2E.port}` });
  const { id, session } = await createLead(request, `${LONG} ${info.project.name}`, {
    phone: info.project.name === "desktop" ? "62999980000" : "62999980001",
    email: `um.endereco.de.email.bem.comprido.${info.project.name}@example.test`,
  });
  ids.lead = id;
  const ok = async (url: string, data: unknown) => {
    const result = await session.post(url, data);
    expect([url, result.status, result.body.message]).toEqual([url, 200, result.body.message]);
    return result.body;
  };
  const amil = (await session.get("/lookups")).operators.find((o: any) => o.name === "AMIL").id;
  const clientId = (await session.get(`/leads/${id}`)).lead.client_id;
  await ok(`/leads/${id}/lives`, { name: LONG, age: 30 });
  await ok(`/leads/${id}/interactions`, { subject: LONG, description: `https://example.test/${"a".repeat(120)}` });
  await ok(`/leads/${id}/tasks`, { title: LONG, due_date: "2020-01-02T10:00" });
  ids.quote = (await ok("/quotes", { lead_id: id, operator_id: amil, plan_name: LONG, monthly_value: "1234567,89" })).id;
  ids.grade = (await ok("/grades", { name: `${LONG} ${info.project.name}`, partner_name: LONG })).id;
  ids.version = (await ok("/grade-versions", { grade_id: ids.grade, version_name: "Versão responsiva", valid_from: "2020-01-01" })).id;
  await ok("/grade-rules", { grade_version_id: ids.version, operator_id: amil, installments: [{ installment_no: 1, commission_rate: "1", due_offset_months: 0 }] });
  ids.sale = (await ok("/sales", { lead_id: id, client_id: clientId, sale_date: "2026-01-15", sale_value: "1234567,89", operator_id: amil, commission_grade_id: ids.grade })).id;
  await request.dispose();
});

async function clipped(page: Page, scope: string) {
  return page.evaluate((selector) => {
    const limit = document.documentElement.clientWidth + 1;
    const scrollable = (element: Element) => {
      for (let parent = element.parentElement; parent && !parent.matches(selector); parent = parent.parentElement) {
        const { overflowX } = getComputedStyle(parent);
        if ((overflowX === "auto" || overflowX === "scroll") && parent.getBoundingClientRect().right <= limit) return true;
      }
      return false;
    };
    return [...document.querySelectorAll(`${selector} *`)]
      .filter((element) => {
        const box = element.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && box.right > limit && getComputedStyle(element).visibility !== "hidden" && !scrollable(element);
      })
      .slice(0, 5)
      .map((element) => `${element.tagName.toLowerCase()}.${element.getAttribute("class") ?? ""} "${(element.textContent ?? "").trim().slice(0, 30)}"`);
  }, scope);
}

const SHOTS = process.env.SHOTS_DIR;

async function fits(page: Page, url: string) {
  await page.goto(url);
  await expect(page.locator("main h1").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${page.viewportSize()!.width}${url.replace(/[/?=]+/g, "_")}.png` });
  expect([url, await clipped(page, "main")]).toEqual([url, []]);
  expect([url, await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)]).toEqual([url, 0]);
}

async function windowFits(page: Page, name: string) {
  await expect(dialog(page)).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect([name, await clipped(page, "[role=dialog]")]).toEqual([name, []]);
  const overflow = await dialog(page).evaluate((node) => {
    const body = node.querySelector(".modal-body") ?? node;
    return Math.max(body.scrollWidth - body.clientWidth, Math.ceil(node.getBoundingClientRect().right) - document.documentElement.clientWidth);
  });
  expect([name, overflow <= 0]).toEqual([name, true]);
  await dialog(page).getByRole("button", { name: "Fechar janela" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test("todas as telas cabem na largura", async ({ page }) => {
  test.setTimeout(180_000);
  const errors = watchErrors(page);
  await login(page);
  const lead = `/green_crm/lead/${ids.lead}`;
  const pages = [
    "/green_crm", "/green_crm/leads", lead,
    ...["client", "contacts", "lives", "needs", "quotes", "sales", "commissions", "history", "tasks", "audit"].map((tab) => `${lead}?aba=${tab}`),
    "/green_crm/kanban", "/green_crm/tasks", "/green_crm/quotes", `/green_crm/quote/${ids.quote}`, "/green_crm/sales", "/green_crm/commissions",
    "/green_crm/commission_grades", `/green_crm/commission_grade/${ids.grade}`, `/green_crm/commission_grade_version/${ids.version}`,
    "/green_crm/ad_campaigns", "/green_crm/ad_sets", "/green_crm/ads", "/green_crm/roi", "/green_crm/renewals", "/green_crm/data_quality",
    "/green_crm/passwords", "/green_crm/settings/statuses", "/green_crm/settings/operators", "/green_crm/settings/plans",
    "/green_meta_leads", "/green_meta_leads/settings", "/usuarios",
  ];
  for (const url of pages) await fits(page, url);

  // O próprio detector: um bloco largo dentro do cartão precisa ser acusado.
  await page.locator("main .green-inner-card").first().evaluate((card) => card.insertAdjacentHTML("beforeend", '<div style="width:3000px">estouro</div>'));
  expect(await clipped(page, "main")).not.toEqual([]);
  expect(errors).toEqual([]);
});

test("as janelas de criação e edição cabem na largura", async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  await login(page);
  const windows: [url: string, button: string | RegExp][] = [
    ["/green_crm/leads", "Novo cliente"],
    ["/green_crm/sales", "Nova venda"],
    ["/green_crm/sales", "Importar vendidos"],
    ["/green_crm/sales", "Editar venda"],
    ["/green_crm/sales", "Gerar comissões"],
    ["/green_crm/commissions", "Dar baixa"],
    ["/green_crm/quotes", "Nova cotação"],
    [`/green_crm/quote/${ids.quote}`, /Adicionar opção/],
    ["/green_crm/tasks", "Nova tarefa"],
    [`/green_crm/commission_grade_version/${ids.version}`, "Nova regra"],
    ["/green_crm/passwords", "Novo acesso"],
    ["/green_crm/ad_campaigns", "Nova campanha"],
    ["/usuarios", "Novo usuário"],
    ["/usuarios", "Novo cargo"],
  ];
  for (const [url, name] of windows) {
    await page.goto(url);
    await page.getByRole("button", { name }).first().click();
    await windowFits(page, `${url} · ${name}`);
  }
  expect(errors).toEqual([]);
});
