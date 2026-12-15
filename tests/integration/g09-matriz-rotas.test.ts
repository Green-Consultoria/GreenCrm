/**
 * G09: a superfície inteira, rota por rota. Duas pessoas com todas as permissões e alcance "próprios": o que
 * muda entre elas é só de quem é o registro. A dona consegue; a outra não vê, não grava e nada muda no banco.
 */
import { naAgenda, naParcela } from "../support/financeiro";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { teams } from "@green/db";
import { ALL_PERMISSION_KEYS } from "@green/domain";
import { ACCESS } from "../../apps/api/src/access";
import { createTestApp, type Session, type TestApp } from "../support/app";

let t: TestApp;
let admin: Session;
let dona: Session;
let outra: Session;
let colega: Session;
const registered: string[] = [];
const id: Record<string, number> = {};

beforeAll(async () => {
  t = await createTestApp({}, { onRoute: (method, url) => method !== "HEAD" && registered.push(`${method} ${url}`) });
  admin = await t.admin();
  const own = { carteira: "own", vendas: "own", financeiro: "own" } as const;
  const all = [...ALL_PERMISSION_KEYS];
  dona = await t.login({ email: "dona@example.test", permissions: all, scopes: own });
  outra = await t.login({ email: "outra@example.test", permissions: all, scopes: own });
  // A colega gerencia a equipe da dona: é para quem ela pode transferir.
  colega = await t.login({ email: "colega@example.test", permissions: all, scopes: own });
  const team = await teams.saveTeam(t.owner, { name: "Equipe da dona" }, admin.id);
  await teams.addMember(t.owner, team, { profile_id: dona.id }, admin.id);
  await teams.addMember(t.owner, team, { profile_id: colega.id, is_manager: 1 }, admin.id);
  await montar();
});
afterAll(async () => t.close());

const ok = async (session: Session, url: string, data: unknown) => {
  const res = await session.post(url, data);
  if (res.status !== 200) throw new Error(`${url}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};

/** Registros da dona, com marcas que não podem aparecer para mais ninguém. */
async function montar() {
  id.operator = (await t.owner.one("select id from green.operators where name='AMIL'"))!.id as number;
  id.status = (await t.owner.one("select id from green.lead_statuses where title='Negociação' and not deleted"))!.id as number;
  const lead = async (name: string, phone: string) => (await ok(dona, "/api/leads", { name, phone, notes: "Nota Sentinela" })).id as number;
  id.lead = await lead("Cliente Sentinela", "11 97777-0001");
  id.descarte = await lead("Descarte Sentinela", "11 97777-0002");
  id.client = (await dona.get(`/api/leads/${id.lead}`)).body.lead.client_id;
  id.contact = (await ok(dona, "/api/contacts", { client_id: id.client, name: "Contato Sentinela", phone: "11 97777-0003" })).id;
  id.life = (await ok(dona, `/api/leads/${id.lead}/lives`, { name: "Vida Sentinela" })).id;
  id.task = (await ok(dona, `/api/leads/${id.lead}/tasks`, { title: "Tarefa Sentinela" })).id;
  await ok(dona, `/api/leads/${id.descarte}/tasks`, { title: "Tarefa do descarte Sentinela" });

  const quote = async (leadId: number) => (await ok(dona, "/api/quotes", { lead_id: leadId, operator_id: id.operator, plan_name: "Plano Sentinela", monthly_value: "7331,13" })).id as number;
  const optionOf = async (quoteId: number) => (await dona.get(`/api/quotes/${quoteId}`)).body.options[0].id as number;
  id.quote = await quote(id.lead);
  id.option = await optionOf(id.quote);
  id.extra = (await ok(dona, "/api/quote-options", { quote_id: id.quote, operator_id: id.operator, plan_name: "Extra Sentinela", monthly_value: "900,00" })).id;
  const sold = await quote(id.lead);
  await ok(dona, `/api/quotes/${sold}/accept`, {});
  id.sale = (await ok(dona, `/api/quotes/${sold}/convert`, {})).id;
  id.item = (await dona.get(`/api/sales/${id.sale}/checklist`)).body.items[0].id;

  const parcela = { expected_amount: "913.57", due_month: 1, due_year: 2030 };
  await ok(dona, "/api/commissions/generate", { sale_id: id.sale, schedule: [parcela, parcela, parcela] });
  [id.baixa, id.cancelar, id.estornar] = (await t.owner.query("select id from green.commission_installments where sale_id=$1 and not deleted order by installment_no", [id.sale])).map((r) => r.id as number);

  id.vault = (await ok(dona, "/api/passwords", { title: "Cofre Sentinela", visibility_scope: "private", password: "segredo-sentinela" })).id;

  // O que a outra pessoa tem de seu, para as tentativas de ligar um registro alheio ao próprio.
  id.meuLead = (await ok(outra, "/api/leads", { name: "Lead da outra" })).id;
  id.review = (await t.owner.one(
    `insert into green.duplicate_reviews (kind, lead_id, client_id, other_client_id, other_lead_id, matched_on, origin)
     values ('oportunidade', $1, $2, $2, $3, 'cliente', 'manual') returning id`,
    [id.lead, id.client, id.descarte],
  ))!.id as number;
  id.minhaCotacao = (await ok(outra, "/api/quotes", { lead_id: id.meuLead, operator_id: id.operator, monthly_value: "100,00" })).id;
  id.member = (await t.owner.one("select id from green.team_members where profile_id=$1", [dona.id]))!.id as number;
}

const MARCAS = ["Sentinela", "97777", "7331.13", "913.57", "913,57"];

interface Caso {
  rota: string;
  method: "GET" | "POST" | "DELETE";
  url: () => string;
  body?: () => unknown;
  /** Resposta para a dona. */
  dona?: number;
}

const caso = (rota: string, url: () => string, body?: () => unknown, extra: Partial<Caso> = {}): Caso => ({
  rota,
  method: rota.split(" ")[0] as Caso["method"],
  url,
  body,
  ...extra,
});

const venda = () => ({ client_id: id.client, operator_id: id.operator, sale_value: "7331,13", sale_date: "2026-02-10", lead_id: id.lead });

/** Na ordem em que a dona consegue executar todos; o que destrói fica no fim. */
const CASOS: Caso[] = [
  caso("GET /api/leads/:id", () => `/api/leads/${id.lead}`),
  caso("GET /api/leads/:id", () => `/api/leads/${id.lead}?historico=1`),
  caso("GET /api/leads/:id/form", () => `/api/leads/${id.lead}/form`),
  caso("GET /api/leads/:id/archive", () => `/api/leads/${id.lead}/archive`),
  caso("GET /api/leads/:id/transfer", () => `/api/leads/${id.lead}/transfer`),
  caso("GET /api/tasks/:id", () => `/api/tasks/${id.task}`),
  caso("GET /api/sales/:id", () => `/api/sales/${id.sale}`),
  caso("GET /api/sales/form", () => `/api/sales/form?id=${id.sale}`),
  caso("GET /api/sales/form", () => `/api/sales/form?lead_id=${id.lead}`),
  caso("GET /api/sales/:id/checklist", () => `/api/sales/${id.sale}/checklist`),
  caso("GET /api/sales/:id/cancel-impact", () => `/api/sales/${id.sale}/cancel-impact`),
  caso("GET /api/commissions/:id", () => `/api/commissions/${id.baixa}`),
  caso("GET /api/sales/:id/commissions", () => `/api/sales/${id.sale}/commissions`),
  caso("GET /api/passwords/:id", () => `/api/passwords/${id.vault}`),

  caso("POST /api/leads", () => "/api/leads", () => ({ id: id.lead, name: "Cliente Sentinela", notes: "Nota Sentinela" })),
  caso("POST /api/contacts", () => "/api/contacts", () => ({ client_id: id.client, name: "Novo Sentinela" })),
  caso("POST /api/contacts", () => "/api/contacts", () => ({ client_id: id.client, id: id.contact, name: "Contato Sentinela" })),
  caso("DELETE /api/contacts/:id", () => `/api/contacts/${id.contact}`),
  caso("POST /api/leads/:id/lives", () => `/api/leads/${id.lead}/lives`, () => ({ id: id.life, name: "Vida Sentinela" })),
  caso("POST /api/leads/:id/interactions", () => `/api/leads/${id.lead}/interactions`, () => ({ subject: "Contato Sentinela" })),
  caso("POST /api/leads/:id/followup", () => `/api/leads/${id.lead}/followup`, () => ({ subject: "Retorno Sentinela", next_followup_at: "2031-01-01T09:00" })),
  caso("POST /api/leads/:id/tasks", () => `/api/leads/${id.lead}/tasks`, () => ({ title: "Outra Sentinela" })),
  caso("POST /api/tasks", () => "/api/tasks", () => ({ lead_id: id.lead, title: "Geral Sentinela" })),
  caso("POST /api/tasks", () => "/api/tasks", () => ({ id: id.task, lead_id: id.lead, title: "Tarefa Sentinela" })),
  caso("POST /api/tasks/:id/status", () => `/api/tasks/${id.task}/status`, () => ({ status: "em_andamento" })),
  caso("POST /api/tasks/:id/complete", () => `/api/tasks/${id.task}/complete`),
  caso("DELETE /api/tasks/:id", () => `/api/tasks/${id.task}`),
  caso("POST /api/kanban/move", () => "/api/kanban/move", () => ({ lead_id: id.descarte, status_id: id.status })),
  caso("POST /api/renewals/followup", () => "/api/renewals/followup", () => ({ lead_id: id.lead, due_at: "2030-01-10" })),
  caso("POST /api/duplicates/:id", () => `/api/duplicates/${id.review}`, () => ({ decision: "outra_oportunidade" })),
  // A dona não gerencia equipe: o rodízio e a disponibilidade são de quem gerencia.
  caso("POST /api/distribution/rotate", () => "/api/distribution/rotate", undefined, { dona: 400 }),
  caso("POST /api/distribution/members/:id", () => `/api/distribution/members/${id.member}`, () => ({ available: 0 }), { dona: 404 }),

  caso("POST /api/quotes", () => "/api/quotes", () => ({ id: id.quote, lead_id: id.lead, notes: "Nota Sentinela" })),
  caso("POST /api/quote-options", () => "/api/quote-options", () => ({ quote_id: id.quote, option_id: id.option, operator_id: id.operator, plan_name: "Plano Sentinela", monthly_value: "7331,13" })),
  caso("POST /api/quote-options/:id/select", () => `/api/quote-options/${id.option}/select`),
  caso("POST /api/quotes/:id/send", () => `/api/quotes/${id.quote}/send`),
  caso("DELETE /api/quote-options/:id", () => `/api/quote-options/${id.extra}`),
  caso("POST /api/quotes/:id/accept", () => `/api/quotes/${id.quote}/accept`, () => ({ option_id: id.option })),
  caso("POST /api/quotes/:id/convert", () => `/api/quotes/${id.quote}/convert`),

  // A venda da dona não tem vencimento: para ela a regra recusa, já dentro do alcance.
  caso("POST /api/renewals/followup", () => "/api/renewals/followup", () => ({ sale_id: id.sale, due_at: "2030-01-10" }), { dona: 422 }),
  caso("POST /api/renewals/opportunity", () => "/api/renewals/opportunity", () => ({ sale_id: id.sale })),
  caso("POST /api/sales", () => "/api/sales", () => ({ id: id.sale, ...venda() })),
  caso("POST /api/checklist/:id", () => `/api/checklist/${id.item}`, () => ({ status: "concluido" })),
  // A venda da dona não está implantada: para ela a regra de negócio recusa, já dentro do alcance.
  caso("POST /api/sales/:id/reopen-implantation", () => `/api/sales/${id.sale}/reopen-implantation`, () => ({ reason: "Sentinela" }), { dona: 409 }),
  // Sem grade escolhida o recálculo para na regra de negócio, já dentro do alcance.
  caso("POST /api/sales/:id/recalculate", () => `/api/sales/${id.sale}/recalculate`, () => naAgenda(t.owner, id.sale!), { dona: 400 }),
  caso("POST /api/commissions/generate", () => "/api/commissions/generate", () => ({ sale_id: id.sale, schedule: [{ expected_amount: "913.57", due_month: 1, due_year: 2030 }, { expected_amount: "913.57", due_month: 1, due_year: 2030 }, { expected_amount: "913.57", due_month: 1, due_year: 2030 }] })),
  caso("POST /api/commissions/adjustment", () => "/api/commissions/adjustment", async () => ({ sale_id: id.sale, amount: "913,57", notes: "Ajuste Sentinela", ...(await naAgenda(t.owner, id.sale!)) })),
  caso("POST /api/commissions/:id/payment", () => `/api/commissions/${id.baixa}/payment`, async () => ({ received_amount: "913,57", paid_at: "2026-03-10", ...(await naParcela(t.owner, id.baixa!)) })),
  caso("POST /api/commissions/:id/cancel", () => `/api/commissions/${id.cancelar}/cancel`, () => naParcela(t.owner, id.cancelar!)),
  caso("POST /api/commissions/:id/reverse", () => `/api/commissions/${id.estornar}/reverse`, async () => ({ notes: "Estorno Sentinela", ...(await naParcela(t.owner, id.estornar!)) })),
  caso("POST /api/sales/:id/cancel", () => `/api/sales/${id.sale}/cancel`),

  caso("POST /api/passwords", () => "/api/passwords", () => ({ id: id.vault, title: "Cofre Sentinela" })),
  caso("POST /api/passwords/:id/reveal", () => `/api/passwords/${id.vault}/reveal`),
  caso("POST /api/passwords/:id/copy", () => `/api/passwords/${id.vault}/copy`),
  caso("DELETE /api/passwords/:id", () => `/api/passwords/${id.vault}`),
  caso("DELETE /api/leads/:id", () => `/api/leads/${id.descarte}?tarefas=cancelar`),
  caso("POST /api/leads/:id/transfer", () => `/api/leads/${id.lead}/transfer`, () => ({ owner_id: colega.id, reason: "Férias" })),
];

/** Ligar um registro alheio a um próprio, ou criar em nome de outra pessoa. */
const CRUZADOS: Caso[] = [
  caso("POST /api/leads", () => "/api/leads", () => ({ name: "Invasão", client_id: id.client })),
  caso("POST /api/quotes", () => "/api/quotes", () => ({ lead_id: id.lead })),
  caso("POST /api/quotes", () => "/api/quotes", () => ({ id: id.quote, lead_id: id.meuLead })),
  caso("POST /api/quote-options", () => "/api/quote-options", () => ({ quote_id: id.minhaCotacao, option_id: id.option, monthly_value: "1,00" })),
  caso("POST /api/sales", () => "/api/sales", venda),
  caso("POST /api/sales", () => "/api/sales", () => ({ ...venda(), lead_id: "", client_id: "", quick_client_name: "X", quote_id: id.quote })),
  caso("POST /api/sales", () => "/api/sales", () => ({ ...venda(), lead_id: id.meuLead, client_id: "", quick_client_name: "X", quote_id: id.quote, quote_option_id: id.option })),
  caso("POST /api/sales", () => "/api/sales", () => ({ ...venda(), lead_id: "", client_id: "", quick_client_name: "X", consultant_id: dona.id })),
  caso("POST /api/tasks", () => "/api/tasks", () => ({ title: "Para a dona", responsible_id: dona.id })),
];

/** Rotas sem registro de carteira: a permissão é o limite, coberta em reg-permissoes. */
const CATALOGO = [
  "GET /api/lookups",
  "GET /api/settings/statuses", "GET /api/settings/operators", "GET /api/settings/plans", "GET /api/settings/deadlines", "POST /api/settings/deadlines",
  "GET /api/settings/implantation", "POST /api/settings/implantation",
  "GET /api/settings/renewal-windows", "POST /api/settings/renewal-windows",
  "POST /api/settings/statuses", "POST /api/settings/operators", "POST /api/settings/plans",
  "GET /api/grades", "GET /api/grades/:id", "GET /api/grade-versions/:id", "GET /api/grade-rules/:id",
  "POST /api/grades", "POST /api/grades/:id/inactivate", "POST /api/grade-versions", "POST /api/grade-versions/:id/duplicate",
  "POST /api/grade-versions/:id/inactivate", "POST /api/grade-rules", "DELETE /api/grade-rules/:id", "POST /api/grade-rules/:id/inactivate",
  "POST /api/sales/preview-commission",
  "GET /api/ads/options", "GET /api/ads/:kind", "GET /api/ads/:kind/:id", "POST /api/ads/:kind", "DELETE /api/ads/:kind/:id",
  // Fila da Meta: quem tem a permissão opera a fila inteira; nome e contato seguem a regra de meta/leads.
  "POST /api/meta/sync", "POST /api/meta/reprocess",
];
const ADMINISTRACAO = Object.entries(ACCESS).filter(([, rule]) => rule.admin).map(([key]) => key);
const IMPORTACAO = ["POST /api/imports/preview", "POST /api/imports/preview/:previewId/confirm", "GET /api/imports/:id"];

/** Listas e agregados: respondem 200 à outra pessoa, mas sem nada da dona. */
const LISTAS: [rota: string, url: () => string, body?: () => unknown][] = [
  ["GET /api/leads", () => "/api/leads"],
  ["GET /api/leads", () => `/api/leads?search=Sentinela&owner_id=${dona.id}`],
  ["GET /api/leads/export", () => "/api/leads/export"],
  ["GET /api/leads/export", () => `/api/leads/export?ids=${id.lead},${id.meuLead}`],
  ["GET /api/my-day", () => "/api/my-day"],
  ["GET /api/my-day", () => "/api/my-day?visao=equipe&secao=atrasadas"],
  ["GET /api/tasks", () => `/api/tasks?lead_id=${id.lead}`],
  ["GET /api/tasks", () => "/api/tasks"],
  ["GET /api/tasks/options", () => "/api/tasks/options"],
  ["GET /api/kanban", () => "/api/kanban"],
  ["GET /api/quotes", () => "/api/quotes"],
  ["GET /api/quotes/:id", () => `/api/quotes/${id.quote}`],
  ["GET /api/quote-options/:id", () => `/api/quote-options/${id.option}`],
  ["GET /api/sales", () => "/api/sales"],
  ["GET /api/sales/search-leads", () => "/api/sales/search-leads?q=Sentinela"],
  ["POST /api/sales/search-leads", () => "/api/sales/search-leads", () => ({ q: "Sentinela" })],
  ["GET /api/sales/search-clients", () => "/api/sales/search-clients?q=Sentinela"],
  ["POST /api/sales/search-clients", () => "/api/sales/search-clients", () => ({ q: "97777" })],
  ["GET /api/commissions", () => `/api/commissions?sale_id=${id.sale}`],
  ["GET /api/commissions/summary", () => "/api/commissions/summary"],
  ["GET /api/commissions/pending-sales", () => "/api/commissions/pending-sales"],
  // G38: o fechamento lê as mesmas parcelas pelo mesmo alcance financeiro; a competência é a das parcelas sentinela.
  ["GET /api/closing", () => "/api/closing?due_month=1&due_year=2030"],
  ["GET /api/closing/sales", () => "/api/closing/sales?due_month=1&due_year=2030"],
  ["GET /api/closing/occurrences", () => "/api/closing/occurrences?due_month=1&due_year=2030"],
  ["GET /api/dashboard", () => "/api/dashboard"],
  ["GET /api/renewals", () => "/api/renewals"],
  ["POST /api/renewals/routine", () => "/api/renewals/routine"],
  ["GET /api/data-quality", () => "/api/data-quality"],
  ["GET /api/duplicates", () => "/api/duplicates"],
  ["GET /api/duplicates", () => "/api/duplicates?busca=Sentinela"],
  ["GET /api/distribution", () => "/api/distribution"],
  ["GET /api/distribution/queue", () => "/api/distribution/queue?busca=Sentinela"],
  ["GET /api/ads/roi", () => "/api/ads/roi"],
  ["GET /api/passwords", () => "/api/passwords"],
  ["GET /api/passwords/options", () => "/api/passwords/options"],
  ["GET /api/meta/overview", () => "/api/meta/overview"],
  ["GET /api/meta/leads", () => "/api/meta/leads"],
  ["GET /api/meta/leads/:id", () => "/api/meta/leads/999999"],
  ["GET /api/me", () => "/api/me"],
  // G39: a busca da tabela, a busca do funil e a coluna sozinha passam pelo mesmo recorte.
  ["GET /api/tasks", () => "/api/tasks?busca=Sentinela"],
  ["GET /api/tasks/options", () => "/api/tasks/options?q=Sentinela"],
  ["GET /api/kanban", () => "/api/kanban?search=Sentinela"],
  ["GET /api/kanban", () => `/api/kanban?status_id=${id.status}&limite=100`],
  ["GET /api/quotes", () => "/api/quotes?busca=Sentinela"],
  ["GET /api/sales", () => "/api/sales?busca=Sentinela"],
  ["GET /api/commissions", () => "/api/commissions?busca=Sentinela"],
  ["GET /api/closing/sales", () => "/api/closing/sales?due_month=1&due_year=2030&busca=Sentinela"],
  ["GET /api/closing/occurrences", () => "/api/closing/occurrences?due_month=1&due_year=2030&kind=vencida&busca=Sentinela"],
  ["GET /api/renewals", () => "/api/renewals?busca=Sentinela"],
  ["GET /api/data-quality", () => "/api/data-quality?busca=Sentinela"],
  ["GET /api/meta/leads", () => "/api/meta/leads?busca=Sentinela"],
];

const run = async (session: Session, c: Caso) =>
  c.method === "GET" ? session.get(c.url()) : c.method === "DELETE" ? session.del(c.url()) : session.post(c.url(), (await c.body?.()) ?? {});

const TABELAS = ["leads", "clients", "client_contacts", "lead_lives", "interactions", "tasks", "quotes", "quote_options", "sales", "sale_implantation_checklist", "commission_installments", "financial_operations", "password_vault", "lead_transfers", "duplicate_reviews", "team_members"];
const fotografia = async () => {
  const state: Record<string, string> = {};
  for (const table of TABELAS) state[table] = (await t.owner.one(`select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) as h from green.${table} x`))!.h as string;
  return state;
};

const semMarcas = (label: string, body: unknown) => {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  expect([label, MARCAS.filter((mark) => text.includes(mark))]).toEqual([label, []]);
};

describe("inventário", () => {
  const rows = (file: string) => readFileSync(new URL(`../../Green_Proxima_Fase/${file}`, import.meta.url), "utf8").replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean).slice(1).map((line) => line.split(";"));
  const unquote = (cell: string) => (cell.startsWith('"') ? cell.slice(1, -1).replaceAll('""', '"') : cell);

  it("ROTAS.csv lista exatamente as rotas e as regras de access.ts", () => {
    const source = readFileSync(new URL("../../apps/api/src/access.ts", import.meta.url), "utf8");
    const block = source.slice(source.indexOf("export const ACCESS"));
    const code = Object.fromEntries([...block.slice(0, block.indexOf("\n};")).matchAll(/^\s*"([A-Z]+ [^"]+)": (.+),\r?$/gm)].map((m) => [m[1], m[2]]));
    const sheet = Object.fromEntries(rows("ROTAS.csv").map((c) => [`${c[0]} ${c[1]}`, unquote(c[2]!)]));
    expect(Object.keys(code).sort()).toEqual(Object.keys(ACCESS).sort());
    expect(sheet).toEqual(code);
    expect(rows("ROTAS.csv")).toHaveLength(Object.keys(ACCESS).length);
  });

  it("fora de access.ts só existem as rotas públicas declaradas", () => {
    const protectedRoutes = new Set(Object.keys(ACCESS));
    const open = [...new Set(registered)].filter((route) => !protectedRoutes.has(route)).sort();
    expect(open).toEqual(rows("ROTAS_PUBLICAS.csv").map((c) => `${c[0]} ${c[1]}`).sort());
  });

  it("toda rota autenticada está classificada nesta matriz", () => {
    const covered = new Set([...CASOS.map((c) => c.rota), ...LISTAS.map(([rota]) => rota), ...CATALOGO, ...ADMINISTRACAO, ...IMPORTACAO]);
    expect(Object.keys(ACCESS).filter((key) => !covered.has(key))).toEqual([]);
    expect([...covered].filter((key) => !ACCESS[key])).toEqual([]);
  });
});

describe("alcance, rota por rota", () => {
  it("quem não é dona não lê nem grava nenhum registro, e o banco não muda", async () => {
    const before = await fotografia();
    for (const c of [...CASOS, ...CRUZADOS]) {
      const res = await run(outra, c);
      const label = `${c.method} ${c.url()} ${JSON.stringify(c.body?.() ?? "")}`;
      expect([label, [400, 403, 404, 409, 422].includes(res.status)]).toEqual([label, true]);
      semMarcas(label, res.body);
    }
    expect(await fotografia()).toEqual(before);
  });

  it("listas, buscas e somas não trazem nada da dona", async () => {
    for (const [rota, url, body] of LISTAS) {
      const res = rota.startsWith("POST") ? await outra.post(url(), body?.()) : await outra.get(url());
      expect([url(), res.status]).toEqual([url(), url().endsWith("999999") ? 404 : 200]);
      semMarcas(url(), res.body);
    }
  });

  it("os indicadores contam o mesmo recorte das listas, mesmo com filtro pelo nome de outra pessoa", async () => {
    const leads = (await outra.get("/api/leads")).body.total as number;
    expect((await outra.get("/api/dashboard")).body.data).toMatchObject({
      total_leads: leads, total_sales: 0, total_sale_value: "0.00", proposals_sent: 0, pending_implantations: 0, commission_expected: "0.00", commission_open: "0.00",
    });
    expect((await outra.get(`/api/dashboard?consultant_id=${dona.id}`)).body.data).toMatchObject({ total_leads: 0, total_sales: 0, commission_expected: "0.00" });
    // Para a dona os mesmos campos não são zero.
    const hers = (await dona.get("/api/dashboard")).body.data;
    expect([hers.total_leads, hers.total_sales > 0, hers.commission_expected !== "0.00"]).toEqual([2, true, true]);
  });

  it("importação mexe em todas as carteiras: alcance próprio não basta", async () => {
    for (const res of [await outra.post("/api/imports/preview"), await outra.post("/api/imports/preview/x/confirm"), await outra.get("/api/imports/1")]) {
      expect([res.status, res.body.message]).toEqual([403, "Esta ação atinge todas as carteiras: peça a quem tem acesso geral."]);
    }
  });

  it("rotas de administração recusam quem tem todas as permissões de negócio", async () => {
    for (const key of ADMINISTRACAO) {
      const [method, path] = key.split(" ") as [Caso["method"], string];
      const res = await run(outra, caso(key, () => path.replace(":id", "1")));
      expect([method, path, res.status]).toEqual([method, path, 403]);
    }
  });

  it("a dona consegue tudo o que a outra não conseguiu", async () => {
    for (const c of CASOS) {
      const res = await run(dona, c);
      const label = `${c.method} ${c.url()}`;
      expect([label, res.status, res.status === (c.dona ?? 200) ? "" : res.body?.message]).toEqual([label, c.dona ?? 200, ""]);
    }
  });
});
