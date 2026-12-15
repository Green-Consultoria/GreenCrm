/**
 * Inventário das telas (G02) e corte nos quatro tamanhos (G19): cada rota, aba e janela em 1440, 1280 e 768 px
 * (projeto desktop) e em 390 px com toque (projeto mobile). Nada pode passar da borda nem ficar escondido
 * sem uma área que role na horizontal, e os botões do rodapé de cada janela precisam ser alcançáveis.
 * O cartão da página corta o excesso (overflow hidden), então olhar só a rolagem do documento não basta.
 * Em cada tela, o texto visível também precisa ter o contraste mínimo.
 *
 * SHOTS_DIR=<pasta> grava as capturas como <largura>-<vista do plugin>-<tela>.jpg.
 */
import { mkdirSync } from "node:fs";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { csv, HEADER, sheetRow } from "../support/sheets";
import { E2E } from "./env";
import { createLead, dialog, login, syncMeta, watchErrors } from "./helpers";

test.describe.configure({ mode: "serial" });

const SIZES: Record<string, [width: number, height: number][]> = {
  desktop: [[1440, 900], [1280, 800], [768, 1024]],
  mobile: [[390, 844]],
};
const SHOTS = process.env.SHOTS_DIR;
// E2E_SCHEME=dark roda o inventário no tema escuro (contraste e largura também valem lá).
test.use({ colorScheme: process.env.E2E_SCHEME === "dark" ? "dark" : "light" });
const LONG = "Nome bastante comprido para testar quebra de linha em telas estreitas";
const ids = { lead: 0, quote: 0, sale: 0, grade: 0, version: 0 };
let leadName = "";
let lostStatus = "";

test.beforeAll(async ({ playwright }, info) => {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  const desktop = info.project.name === "desktop";
  const request = await playwright.request.newContext({ baseURL: `http://127.0.0.1:${E2E.port}` });
  leadName = `${LONG} ${info.project.name}`;
  const today = new Date();
  const inDays = (days: number) => new Date(today.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  const { id, session } = await createLead(request, leadName, {
    phone: desktop ? "62999980000" : "62999980001",
    email: `um.endereco.de.email.bem.comprido.${info.project.name}@example.test`,
    renewal_month: today.getMonth() + 1,
  });
  ids.lead = id;
  const ok = async (url: string, data: unknown) => {
    const result = await session.post(url, data);
    expect([url, result.status, result.body.message]).toEqual([url, 200, result.body.message]);
    return result.body;
  };
  const lookups = await session.get("/lookups");
  const amil = lookups.operators.find((o: any) => o.name === "AMIL").id;
  lostStatus = lookups.statuses.find((s: any) => s.is_lost).title;
  const clientId = (await session.get(`/leads/${id}`)).lead.client_id;
  await ok(`/leads/${id}/lives`, { name: LONG, age: 30 });
  await ok("/contacts", { lead_id: id, client_id: clientId, name: LONG, role: LONG, phone: "62999970000", email: "contato@example.test" });
  await ok(`/leads/${id}/interactions`, { subject: LONG, description: `https://example.test/${"a".repeat(120)}` });
  await ok(`/leads/${id}/tasks`, { title: LONG, due_date: "2020-01-02T10:00" });
  ids.quote = (await ok("/quotes", { lead_id: id, operator_id: amil, plan_name: LONG, monthly_value: "1234567,89" })).id;
  ids.grade = (await ok("/grades", { name: `${LONG} ${info.project.name}`, partner_name: LONG })).id;
  ids.version = (await ok("/grade-versions", { grade_id: ids.grade, version_name: "Versão responsiva", valid_from: "2020-01-01" })).id;
  await ok("/grade-rules", {
    grade_version_id: ids.version,
    operator_id: amil,
    installments: [1, 2].map((n) => ({ installment_no: n, commission_rate: "1", due_offset_months: n - 1 })),
  });
  ids.sale = (await ok("/sales", {
    lead_id: id, client_id: clientId, sale_date: "2026-01-15", sale_value: "1234567,89", operator_id: amil, commission_grade_id: ids.grade, fidelity_until: inDays(45),
  })).id;
  // Uma parcela paga e outra em aberto: a lista mostra tanto a baixa quanto o estorno.
  const [first] = (await session.get(`/sales/${ids.sale}/commissions`)).installments;
  await ok(`/commissions/${first.id}/payment`, { received_amount: "100,00", paid_at: inDays(0), payment_method: "pix", operation_key: `responsivo-${first.id}`, version: first.version });

  // Uma equipe com rodízio, para o painel aparecer na fila.
  const people = (await session.get("/users")).data;
  const rotating = (await ok("/teams", { name: `${LONG} rodízio ${info.project.name}`, rotation: 1 })).id;
  await ok(`/teams/${rotating}/members`, { profile_id: people.find((p: any) => p.email === "equipe@example.test").id });

  // Outro nome no mesmo telefone: uma suspeita para a triagem.
  await createLead(request, `Parente ${LONG} ${info.project.name}`, { phone: desktop ? "62999980000" : "62999980001" });

  // Uma oportunidade sem telefone nem e-mail alimenta "Dados pendentes".
  await createLead(request, `Sem contato ${info.project.name}`);
  await ok("/passwords", { title: LONG, category: "Operadora", system_url: `https://example.test/${"b".repeat(60)}`, login_username: "usuario.de.teste", password: "segredo-artificial" });
  const campaign = (await ok("/ads/campaign", { name: `${LONG} ${info.project.name}`, status: "active", spend: "1000,00" })).id;
  const adset = (await ok("/ads/adset", { name: LONG, campaign_id: campaign, status: "active" })).id;
  await ok("/ads/ad", { name: LONG, campaign_id: campaign, adset_id: adset, status: "active" });

  // Um lead capturado, de um formulário só do inventário; a configuração volta ao que era.
  const meta = await session.get("/meta/settings");
  await ok("/meta/settings", { green_meta_form_ids: E2E.inventario[info.project.name as keyof typeof E2E.inventario].form });
  await syncMeta(session);
  await ok("/meta/settings", { green_meta_form_ids: meta.form_ids, green_meta_since_days: meta.since_days });
  await request.dispose();
});

/** Elementos que passam da borda da janela sem uma área que role na horizontal. */
async function beyond(page: Page, scope: string) {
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

/** Botões e links de ação cortados: pelo próprio tamanho ou por um contêiner que esconde o excesso. */
async function cut(page: Page, scope: string) {
  return page.evaluate((selector) => {
    const actions = document.querySelectorAll(`${selector} button, ${selector} a.btn, ${selector} [role=tab], ${selector} .nav-link`);
    return [...actions]
      .filter((element) => {
        const box = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        // 1 px é o texto só para leitor de tela.
        if (box.width <= 1 || box.height <= 1 || style.visibility === "hidden") return false;
        if (style.overflowX === "hidden" && element.scrollWidth > element.clientWidth + 1) return true;
        for (let parent = element.parentElement; parent; parent = parent.parentElement) {
          const { overflowX } = getComputedStyle(parent);
          if (overflowX === "auto" || overflowX === "scroll") return false;
          if (overflowX === "hidden" || overflowX === "clip") {
            const frame = parent.getBoundingClientRect();
            if (box.right > frame.right + 1 || box.left < frame.left - 1) return true;
          }
        }
        return false;
      })
      .slice(0, 5)
      .map((element) => `${element.tagName.toLowerCase()} "${(element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 30)}"`);
  }, scope);
}

/** Texto com contraste abaixo do mínimo (4,5:1; 3:1 se grande), medido sobre a cor de fundo sólida por trás dele. */
async function faint(page: Page, scope: string) {
  return page.evaluate((selector) => {
    type Color = [r: number, g: number, b: number, a: number];
    const parse = (value: string): Color => {
      const parts = (value.match(/-?[\d.]+(e-?\d+)?/g) ?? []).map(Number);
      const scale = value.startsWith("color(") ? 255 : 1;
      return [(parts[0] ?? 0) * scale, (parts[1] ?? 0) * scale, (parts[2] ?? 0) * scale, parts[3] ?? 1];
    };
    const over = (top: Color, under: Color): Color => [0, 1, 2].map((i) => top[i]! * top[3] + under[i]! * (1 - top[3])).concat(1) as Color;
    const background = (element: Element): Color => {
      const layers: Color[] = [];
      for (let node: Element | null = element; node; node = node.parentElement) {
        const color = parse(getComputedStyle(node).backgroundColor);
        if (color[3]) layers.push(color);
        if (color[3] === 1) break;
      }
      return layers.reverse().reduce((under, layer) => over(layer, under), [255, 255, 255, 1] as Color);
    };
    const light = ([r, g, b]: Color) => {
      const channel = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    const found = new Set<string>();
    for (const element of document.querySelectorAll(`${selector} *`)) {
      const own = [...element.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent ?? "").join("").trim();
      const box = element.getBoundingClientRect();
      // Controle desativado não entra na regra; 1 px é texto só para leitor de tela.
      if (!own || box.width <= 1 || box.height <= 1 || element.closest(":disabled, .disabled, option")) continue;
      const style = getComputedStyle(element);
      let opacity = 1;
      for (let node: Element | null = element; node; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity);
      if (style.visibility === "hidden" || !opacity) continue;
      const behind = background(element);
      const text = parse(style.color);
      const [a, b] = [light(over([text[0], text[1], text[2], text[3] * opacity], behind)), light(behind)];
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      const size = parseFloat(style.fontSize);
      const minimum = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
      if (ratio < minimum) found.add(`${element.tagName.toLowerCase()}.${element.getAttribute("class") ?? ""} "${own.slice(0, 30)}" ${ratio.toFixed(2)}`);
    }
    return [...found].slice(0, 8);
  }, scope);
}

async function eachSize(page: Page, info: TestInfo, run: (width: number) => Promise<void>) {
  for (const [width, height] of SIZES[info.project.name]!) {
    await page.setViewportSize({ width, height });
    await run(width);
  }
}

/** Volta à primeira largura do projeto antes de abrir a próxima tela. */
async function firstSize(page: Page, info: TestInfo) {
  const [width, height] = SIZES[info.project.name]![0]!;
  await page.setViewportSize({ width, height });
}

async function shot(page: Page, width: number, name: string, fullPage: boolean) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${width}-${name}.jpg`, type: "jpeg", quality: 45, fullPage, animations: "disabled" });
}

async function ready(page: Page, url: string) {
  await page.goto(url);
  await expect(page.locator("main h1").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
}

test("todas as telas cabem nas larguras", async ({ page }, info) => {
  test.setTimeout(300_000);
  const errors = watchErrors(page);
  await eachSize(page, info, async (width) => {
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Entrar" })).toBeVisible();
    await shot(page, width, "V00-entrada", true);
  });
  await firstSize(page, info);
  await login(page);
  const lead = `/green_crm/lead/${ids.lead}`;
  const screens: [name: string, url: string][] = [
    ["V00-meu-dia", "/green_crm/my_day"], ["V00-fila", "/green_crm/triage"], ["V00-triagem", "/green_crm/triage?aba=repetidos"], ["V07-painel", "/green_crm"], ["V15-clientes", "/green_crm/leads"], ["V02-ficha", lead],
    ["V27-ficha-cliente", `${lead}?aba=client`], ["V27-ficha-contatos", `${lead}?aba=contacts`], ["V30-ficha-vidas", `${lead}?aba=lives`],
    ["V02-ficha-necessidade", `${lead}?aba=needs`], ["V02-ficha-cotacoes", `${lead}?aba=quotes`], ["V02-ficha-vendas", `${lead}?aba=sales`],
    ["V02-ficha-comissoes", `${lead}?aba=commissions`], ["V02-ficha-historico", `${lead}?aba=history`], ["V02-ficha-tarefas", `${lead}?aba=tasks`],
    ["V02-ficha-auditoria", `${lead}?aba=audit`], ["V08-funil", "/green_crm/kanban"], ["V20-tarefas", "/green_crm/tasks"],
    ["V17-cotacoes", "/green_crm/quotes"], ["V44-comparador", `/green_crm/quote/${ids.quote}`], ["V19-vendas", "/green_crm/sales"],
    ["V03-venda-implantacao", `/green_crm/sales/${ids.sale}`], ["V13-comissoes", "/green_crm/commissions"],
    ["G38-fechamento", "/green_crm/closing?mes=3&ano=2026"], ["G38-fechamento-ocorrencias", "/green_crm/closing?mes=3&ano=2026&aba=ocorrencias"],
    ["V12-grades", "/green_crm/commission_grades"], ["V49-grade", `/green_crm/commission_grade/${ids.grade}`],
    ["V50-versao-da-grade", `/green_crm/commission_grade_version/${ids.version}`], ["V09-campanhas", "/green_crm/ad_campaigns"],
    ["V10-conjuntos", "/green_crm/ad_sets"], ["V11-criativos", "/green_crm/ads"], ["V45-roi", "/green_crm/roi"],
    ["V18-reajustes", "/green_crm/renewals"], ["V14-dados-pendentes", "/green_crm/data_quality"], ["V16-senhas", "/green_crm/passwords"],
    ["V48-config-status", "/green_crm/settings/statuses"], ["V46-config-operadoras", "/green_crm/settings/operators"],
    ["V47-config-planos", "/green_crm/settings/plans"], ["V00-config-prazos", "/green_crm/settings/deadlines"], ["V51-leads-meta", "/green_meta_leads"], ["V54-config-meta", "/green_meta_leads/settings"],
    ["V43-usuarios", "/usuarios"], ["V53-cargos", "/usuarios?aba=cargos"], ["V43-equipes", "/usuarios?aba=equipes"], ["V43-historico", "/usuarios?aba=historico"],
  ];
  const problems: unknown[] = [];
  for (const [name, url] of screens) {
    await firstSize(page, info);
    await ready(page, url);
    const dim = await faint(page, "body");
    if (dim.length) problems.push([name, "contraste", dim]);
    await eachSize(page, info, async (width) => {
      await shot(page, width, name, true);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      const found = [...(await beyond(page, "main")), ...(await cut(page, "main"))];
      if (found.length || overflow) problems.push([name, width, overflow, found]);
    });
  }
  expect(problems).toEqual([]);

  // Os próprios detectores: um bloco largo dentro do cartão e um botão cortado precisam ser acusados.
  await firstSize(page, info);
  await ready(page, "/green_crm/leads");
  await page.locator("main .green-inner-card").first().evaluate((card) =>
    card.insertAdjacentHTML("beforeend", '<div style="width:40px;overflow:hidden"><button style="width:200px">cortado</button></div><div style="width:3000px">estouro</div>'));
  expect(await beyond(page, "main")).not.toEqual([]);
  expect(await cut(page, "main")).toContain('button "cortado"');
  await page.locator("main .green-inner-card").first().evaluate((card, faded) => card.insertAdjacentHTML("beforeend", `<p style="color:${faded}">apagado</p>`), process.env.E2E_SCHEME === "dark" ? "#3a4a42" : "#bbb");
  expect((await faint(page, "main")).join()).toContain('"apagado"');
  expect(errors).toEqual([]);
});

/** Confere a janela aberta em cada largura e a fecha (a não ser que o passo seguinte precise dela). */
async function windowFits(page: Page, info: TestInfo, name: string, problems: unknown[], keep = false) {
  await expect(dialog(page)).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(dialog(page)).not.toContainText("Carregando…");
  // A folha entra deslizando: só se mede depois que a animação terminou.
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  await eachSize(page, info, async (width) => {
    await shot(page, width, name, false);
    const overflow = await dialog(page).evaluate((node) => {
      const body = node.querySelector(".modal-body") ?? node;
      return Math.max(body.scrollWidth - body.clientWidth, Math.ceil(node.getBoundingClientRect().right) - document.documentElement.clientWidth);
    });
    const found = [...(await beyond(page, "[role=dialog]")), ...(await cut(page, "[role=dialog]"))];
    if (found.length || overflow > 0) problems.push([name, width, overflow, found]);
    for (const action of await dialog(page).locator(".modal-footer").locator("button, a").all()) {
      await action.scrollIntoViewIfNeeded();
      await expect(action, `${name} em ${width}px`).toBeInViewport({ ratio: 0.99 });
    }
  });
  if (keep) return;
  await dialog(page).getByRole("button", { name: "Fechar janela" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test("as janelas cabem nas larguras e os botões do rodapé são alcançáveis", async ({ page }, info) => {
  test.setTimeout(300_000);
  const errors = watchErrors(page);
  await login(page);
  const lead = `/green_crm/lead/${ids.lead}`;
  const windows: [name: string, url: string, button: string | RegExp][] = [
    ["V29-cliente-novo", "/green_crm/leads", "Novo cliente"],
    ["V29-lead-editar", lead, "Editar lead"],
    ["V00-distribuir", lead, /^(Transferir|Distribuir)$/],
    ["V00-excluir-cliente", "/green_crm/leads", "Excluir"],
    ["V27-contato", `${lead}?aba=contacts`, "Adicionar contato"],
    ["V30-vida", `${lead}?aba=lives`, "Adicionar vida"],
    ["V28-interacao", `${lead}?aba=history`, "Registrar interação"],
    ["V38-tarefa-do-lead", `${lead}?aba=tasks`, "Criar tarefa"],
    ["V38-tarefa-nova", "/green_crm/tasks", "Nova tarefa"],
    ["V34-cotacao-nova", "/green_crm/quotes", "Nova cotação"],
    ["V35-opcao", `/green_crm/quote/${ids.quote}`, /Adicionar opção/],
    ["V44-aceite", `/green_crm/quote/${ids.quote}`, "Marcar aceita"],
    ["V36-venda-nova", "/green_crm/sales", "Nova venda"],
    ["V36-venda-editar", "/green_crm/sales", "Editar venda"],
    ["V22-gerar-comissoes", "/green_crm/sales", "Gerar comissões"],
    ["V25-baixa", "/green_crm/commissions", "Dar baixa"],
    ["V13-estorno", "/green_crm/commissions", "Estornar"],
    ["V23-grade", "/green_crm/commission_grades", "Nova grade"],
    ["V24-versao", `/green_crm/commission_grade/${ids.grade}`, "Nova versão"],
    ["V49-duplicar-versao", `/green_crm/commission_grade/${ids.grade}`, "Duplicar versão"],
    ["V26-regra", `/green_crm/commission_grade_version/${ids.version}`, "Nova regra"],
    ["V32-senha-novo", "/green_crm/passwords", "Novo acesso"],
    ["V16-senha-revelada", "/green_crm/passwords", "Revelar/copiar senha"],
    ["V21-campanha", "/green_crm/ad_campaigns", "Nova campanha"],
    ["V21-conjunto", "/green_crm/ad_sets", "Novo conjunto"],
    ["V21-criativo", "/green_crm/ads", "Novo criativo"],
    ["V37-status", "/green_crm/settings/statuses", "Novo status"],
    ["V31-operadora", "/green_crm/settings/operators", "Nova operadora"],
    ["V33-plano", "/green_crm/settings/plans", "Novo plano"],
    ["V52-lead-meta", "/green_meta_leads", "Detalhes"],
    ["V00-reajuste-follow-up", "/green_crm/renewals", "Criar tarefa de follow-up"],
    ["V00-meu-dia-reagendar", "/green_crm/my_day", /^Reagendar:/],
    ["V43-usuario", "/usuarios", "Novo usuário"],
    ["V43-cargo", "/usuarios", "Novo cargo"],
    ["V43-acesso", "/usuarios", /^Ver acesso de /],
    ["V43-equipe", "/usuarios?aba=equipes", "Nova equipe"],
  ];
  const problems: unknown[] = [];
  for (const [name, url, button] of windows) {
    await firstSize(page, info);
    await ready(page, url);
    await page.getByRole("button", { name: button, exact: typeof button === "string" }).first().click();
    await windowFits(page, info, name, problems);
  }

  // Janelas que dependem de um passo anterior.
  await firstSize(page, info);
  await ready(page, "/green_crm/kanban");
  await page.getByRole("searchbox", { name: "Buscar no funil" }).fill(leadName);
  await page.getByLabel(`Mover ${leadName} para`).selectOption({ label: lostStatus });
  await windowFits(page, info, "V08-motivo-da-perda", problems);

  await firstSize(page, info);
  await ready(page, "/green_crm/sales");
  await page.getByRole("button", { name: "Importar vendidos" }).click();
  await windowFits(page, info, "V04-importar-arquivo", problems);
  await firstSize(page, info);
  await page.getByRole("button", { name: "Importar vendidos" }).click();
  const file = csv([HEADER, sheetRow({ client: `Importado ${leadName}`, saleDate: "10/02/2026", operator: "bradesco", value: "2.000,00", months: { 3: ["100%", "2.000,00"] } })]);
  await dialog(page).getByLabel("Arquivo").setInputFiles({ name: "vendidos.csv", mimeType: "text/csv", buffer: file });
  await dialog(page).getByRole("button", { name: "Gerar preview" }).click();
  await expect(dialog(page)).toContainText("Nenhum dado foi gravado ainda.");
  await windowFits(page, info, "V05-importar-previa", problems, true);
  await firstSize(page, info);
  await dialog(page).getByRole("button", { name: "Confirmar importacao" }).click();
  await expect(dialog(page)).toContainText("Relatorio de importacao");
  const report = (await dialog(page).getByRole("link", { name: "Abrir relatório em página" }).getAttribute("href"))!;
  await windowFits(page, info, "V06-importar-relatorio", problems);
  await firstSize(page, info);
  await ready(page, report);
  await eachSize(page, info, async (width) => {
    await shot(page, width, "V06-relatorio-pagina", true);
    const found = [...(await beyond(page, "main")), ...(await cut(page, "main"))];
    if (found.length) problems.push(["V06-relatorio-pagina", width, found]);
  });
  expect(problems).toEqual([]);
  expect(errors).toEqual([]);
});
