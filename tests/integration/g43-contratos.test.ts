/**
 * G43 · contrato da API, versão publicada contra esta. Base sintética; o arquivo tests/contratos/api.json guarda a forma
 * das respostas e a regra de acesso de cada rota, sem nenhum dado.
 *
 *  - Sempre: o contrato desta versão tem de ser igual ao guardado. Mudou de propósito? `pnpm contrato:atualizar` e revise o diff.
 *  - No CI (GREEN_BASE_REF): o contrato guardado na versão publicada é comparado com o desta. Quebra sem aprovação escrita
 *    (tests/contratos/aprovacoes.json, com motivo) bloqueia; rota ou campo novo passa.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ACCESS } from "../../apps/api/src/access";
import { createTestApp, PASSWORD, type Session, type TestApp } from "../support/app";
import { seedScenario, type Scenario } from "../support/cenario";
import { compareContracts, differenceId, fieldsOf, gate, publishedContract, type Approval, type Contract } from "../support/contrato";

const SNAPSHOT = "tests/contratos/api.json";
const APPROVALS = "tests/contratos/aprovacoes.json";
const file = (path: string) => new URL(`../../${path}`, import.meta.url);

const route = (acesso: string, campos?: Record<string, string>, status = 200) => ({ acesso, ...(campos ? { status, campos } : {}) });
const contract = (rotas: Contract["rotas"]): Contract => ({ versao: 1, rotas });

describe("G43 · comparação de contratos (regras)", () => {
  it("lê tipos, listas, objetos aninhados, nulos e chaves que nem sempre vêm", () => {
    expect(fieldsOf({ ok: true, total: 3, items: [{ id: 1, nome: "a", dono: { id: 2 }, nota: null }, { id: 2, nome: "b", dono: null, extra: "x" }], vazio: [] })).toEqual({
      ok: "boolean",
      total: "number",
      items: "array",
      "items[]": "object",
      "items[].id": "number",
      "items[].nome": "string",
      "items[].dono": "null|object",
      "items[].dono.id": "number",
      "items[].nota?": "null",
      "items[].extra?": "string",
      vazio: "array",
    });
  });

  const before = contract({
    "GET /api/a": route("green_crm_view", { id: "number", nome: "string", "dono.id": "number", "obs?": "string" }),
    "POST /api/b": route("green_crm_view+green_crm_manage_sales", { id: "number" }),
    "GET /api/c": route("admin"),
    "GET /health": route("pública", { status: "string" }),
  });
  const clone = (): Contract => JSON.parse(JSON.stringify(before));

  it("o mesmo contrato não tem diferença, e o que é só acréscimo passa sem aprovação", () => {
    expect(compareContracts(before, clone())).toEqual([]);
    const more = clone();
    more.rotas["GET /api/a"]!.campos!.novo = "string";
    more.rotas["GET /api/d"] = route("green_crm_view", { id: "number" });
    const result = gate(before, more, []);
    expect(result.differences.map((d) => [d.kind, d.breaking])).toEqual([["campo_novo", false], ["rota_nova", false]]);
    expect(result.blocking).toEqual([]);
  });

  it.each([
    ["rota removida", (c: Contract) => delete c.rotas["GET /api/a"], "rota_removida GET /api/a"],
    ["campo removido", (c: Contract) => delete c.rotas["GET /api/a"]!.campos!.nome, "campo_removido GET /api/a nome"],
    ["tipo mudou", (c: Contract) => (c.rotas["GET /api/a"]!.campos!.id = "string"), "tipo_mudou GET /api/a id"],
    ["campo passou a faltar", (c: Contract) => { delete c.rotas["GET /api/a"]!.campos!.nome; c.rotas["GET /api/a"]!.campos!["nome?"] = "string"; }, "campo_opcional GET /api/a nome"],
    ["situação mudou", (c: Contract) => (c.rotas["GET /api/a"]!.status = 404), "situacao_mudou GET /api/a"],
    ["permissão afrouxada (some uma exigência)", (c: Contract) => (c.rotas["POST /api/b"]!.acesso = "green_crm_view"), "acesso_afrouxado POST /api/b"],
    ["permissão afrouxada (administrador vira permissão)", (c: Contract) => (c.rotas["GET /api/c"]!.acesso = "green_crm_view"), "acesso_afrouxado GET /api/c"],
    ["permissão afrouxada (vira pública)", (c: Contract) => (c.rotas["GET /api/a"]!.acesso = "pública"), "acesso_afrouxado GET /api/a"],
    ["permissão apertada", (c: Contract) => (c.rotas["GET /api/a"]!.acesso = "green_crm_view+green_crm_manage_leads"), "acesso_apertado GET /api/a"],
    ["permissão trocada por outra", (c: Contract) => (c.rotas["GET /api/a"]!.acesso = "green_meta_leads_view"), "acesso_mudou GET /api/a"],
    ["rota pública nova", (c: Contract) => (c.rotas["GET /api/d"] = route("pública", { x: "string" })), "rota_publica_nova GET /api/d"],
  ])("%s bloqueia a versão até ter aprovação com motivo", (_name, mutate, id) => {
    const now = clone();
    mutate(now);
    expect(gate(before, now, []).blocking.map(differenceId)).toEqual([id]);
    expect(gate(before, now, [{ id, motivo: "curto" }]).blocking.map(differenceId)).toEqual([id]);
    const approved = gate(before, now, [{ id, motivo: "Tela antiga já substituída no mesmo release" }]);
    expect(approved.blocking).toEqual([]);
    expect(approved.stale).toEqual([]);
  });

  it("campo que já era opcional pode sumir; ficar nulo é aviso, não quebra; aprovação sem diferença é listada", () => {
    const now = clone();
    delete now.rotas["GET /api/a"]!.campos!["obs?"];
    now.rotas["GET /api/a"]!.campos!.nome = "null|string";
    const result = gate(before, now, [{ id: "campo_removido GET /api/z x", motivo: "aprovação que não casa com nada" }]);
    expect(result.differences.map((d) => [d.kind, d.breaking])).toEqual([["campo_nulo", false], ["campo_removido", false]]);
    expect(result.blocking).toEqual([]);
    expect(result.stale).toEqual(["campo_removido GET /api/z x"]);
  });
});

describe("G43 · contrato desta versão", () => {
  let t: TestApp;
  let s: Scenario;
  let admin: Session;
  const registered: string[] = [];
  const id: Record<string, number> = {};
  const writes: Record<string, Record<string, string>> = {};
  let current: Contract;

  beforeAll(async () => {
    t = await createTestApp({}, { onRoute: (method, url) => method !== "HEAD" && method !== "OPTIONS" && registered.push(`${method} ${url}`) });
    s = await seedScenario(t.owner, PASSWORD);
    admin = await t.signIn("admin@example.test", s.id.admin);
    const ana = await t.signIn("ana@example.test", s.id.ana);
    const ok = async (session: Session, template: string, url: string, data: unknown) => {
      const res = await session.post(url, data);
      if (res.status >= 300) throw new Error(`${url}: ${res.status} ${JSON.stringify(res.body)}`);
      writes[`POST ${template}`] = fieldsOf(res.body);
      return res.body;
    };
    id.lead = (await ok(ana, "/api/leads", "/api/leads", { name: "Contrato Familia", phone: "11 97777-0042", email: "contrato@example.test", lives_qty: 3, current_operator_id: s.operator })).id;
    id.client = (await ana.get(`/api/leads/${id.lead}`)).body.lead.client_id;
    await ok(ana, "/api/leads/:id/lives", `/api/leads/${id.lead}/lives`, { name: "Vida Contrato", age: 47, relationship: "titular" });
    await ok(ana, "/api/leads/:id/interactions", `/api/leads/${id.lead}/interactions`, { subject: "Contato", description: "Primeiro contato" });
    id.task = (await ok(ana, "/api/leads/:id/tasks", `/api/leads/${id.lead}/tasks`, { title: "Retornar" })).id;
    id.quote = (await ok(ana, "/api/quotes", "/api/quotes", { lead_id: id.lead, operator_id: s.operator, plan_name: "Plano contrato", monthly_value: "7331,13" })).id;
    id.option = (await ana.get(`/api/quotes/${id.quote}`)).body.options[0].id;
    await ok(ana, "/api/quotes/:id/accept", `/api/quotes/${id.quote}/accept`, {});
    id.sale = (await ok(ana, "/api/quotes/:id/convert", `/api/quotes/${id.quote}/convert`, {})).id;
    id.item = (await ana.get(`/api/sales/${id.sale}/checklist`)).body.items[0].id;
    await ok(ana, "/api/checklist/:id", `/api/checklist/${id.item}`, { status: "concluido" });
    id.vault = (await ok(admin, "/api/passwords", "/api/passwords", { title: "Cofre contrato", visibility_scope: "team", password: "segredo-contrato" })).id;
    const parcela = { expected_amount: "913.57", due_month: 1, due_year: 2030 };
    await ok(admin, "/api/commissions/generate", "/api/commissions/generate", { sale_id: id.sale, schedule: [parcela, parcela] });
    id.installment = (await t.owner.one("select id from green.commission_installments where sale_id=$1 and not deleted order by installment_no limit 1", [id.sale]))!.id as number;

    const leituras: [string, string][] = [
      ["/api/me", "/api/me"], ["/api/lookups", "/api/lookups"], ["/api/leads", "/api/leads"], ["/api/leads/:id", `/api/leads/${id.lead}`], ["/api/leads/:id/form", `/api/leads/${id.lead}/form`],
      ["/api/leads/:id/archive", `/api/leads/${id.lead}/archive`], ["/api/kanban", "/api/kanban"], ["/api/my-day", "/api/my-day"],
      ["/api/tasks", "/api/tasks"], ["/api/tasks/:id", `/api/tasks/${id.task}`], ["/api/tasks/options", "/api/tasks/options"],
      ["/api/quotes", "/api/quotes"], ["/api/quotes/:id", `/api/quotes/${id.quote}`], ["/api/quote-options/:id", `/api/quote-options/${id.option}`],
      ["/api/sales", "/api/sales"], ["/api/sales/:id", `/api/sales/${id.sale}`], ["/api/sales/form", `/api/sales/form?id=${id.sale}`],
      ["/api/sales/:id/checklist", `/api/sales/${id.sale}/checklist`], ["/api/sales/:id/cancel-impact", `/api/sales/${id.sale}/cancel-impact`], ["/api/sales/:id/commissions", `/api/sales/${id.sale}/commissions`],
      ["/api/commissions", "/api/commissions"], ["/api/commissions/:id", `/api/commissions/${id.installment}`], ["/api/commissions/pending-sales", "/api/commissions/pending-sales"], ["/api/commissions/summary", "/api/commissions/summary"],
      ["/api/closing", "/api/closing?due_month=1&due_year=2030"], ["/api/closing/sales", "/api/closing/sales?due_month=1&due_year=2030"], ["/api/closing/occurrences", "/api/closing/occurrences?due_month=1&due_year=2030"],
      ["/api/dashboard", "/api/dashboard"], ["/api/renewals", "/api/renewals"], ["/api/data-quality", "/api/data-quality"], ["/api/duplicates", "/api/duplicates"],
      ["/api/distribution", "/api/distribution"], ["/api/distribution/queue", "/api/distribution/queue"], ["/api/ads/roi", "/api/ads/roi"],
      ["/api/passwords", "/api/passwords"], ["/api/passwords/:id", `/api/passwords/${id.vault}`], ["/api/meta/overview", "/api/meta/overview"], ["/api/meta/leads", "/api/meta/leads"],
      ["/api/grades", "/api/grades"], ["/api/roles", "/api/roles"], ["/api/ads/options", "/api/ads/options"], ["/api/meta/settings", "/api/meta/settings"], ["/api/passwords/options", "/api/passwords/options"],
      ["/api/settings/deadlines", "/api/settings/deadlines"], ["/api/settings/implantation", "/api/settings/implantation"], ["/api/settings/operators", "/api/settings/operators"],
      ["/api/settings/plans", "/api/settings/plans"], ["/api/settings/renewal-windows", "/api/settings/renewal-windows"], ["/api/settings/statuses", "/api/settings/statuses"],
      ["/api/sales/search-clients", "/api/sales/search-clients?q=Contrato"], ["/api/sales/search-leads", "/api/sales/search-leads?q=Contrato"], ["/api/leads/:id/transfer", `/api/leads/${id.lead}/transfer`],
      ["/api/users/:id/access", `/api/users/${s.id.ana}/access`],
      ["/api/access/history", "/api/access/history"], ["/api/access/report", "/api/access/report"], ["/api/users", "/api/users"], ["/api/teams", "/api/teams"],
    ];
    const rotas: Contract["rotas"] = {};
    const access = (rule: (typeof ACCESS)[string]) => (rule.admin ? "admin" : [...rule.needs, ...(rule.allScopes ? ["alcance_total"] : [])].join("+") || "sessão");
    for (const [key, rule] of Object.entries(ACCESS)) rotas[key] = { acesso: access(rule) };
    for (const key of new Set(registered)) if (!ACCESS[key]) rotas[key] = { acesso: "pública" };
    for (const [template, url] of leituras) {
      const res = await admin.get(url);
      rotas[`GET ${template}`] = { ...rotas[`GET ${template}`]!, status: res.status, campos: fieldsOf(res.body) };
    }
    for (const [template, url] of [["/health", "/health"], ["/health/worker", "/health/worker"], ["/api/config", "/api/config"]] as const) {
      const res = await t.app.inject({ method: "GET", url });
      rotas[`GET ${template}`] = { acesso: "pública", status: res.statusCode, campos: fieldsOf(res.json()) };
    }
    for (const [key, campos] of Object.entries(writes)) rotas[key] = { ...rotas[key]!, status: 200, campos };
    current = contract(Object.fromEntries(Object.entries(rotas).sort(([a], [b]) => a.localeCompare(b))));
  });
  afterAll(async () => t.close());

  const stored = () => JSON.parse(readFileSync(file(SNAPSHOT), "utf8")) as Contract;
  const approvals = () => JSON.parse(readFileSync(file(APPROVALS), "utf8")) as Approval[];

  it("cada rota autenticada e pública está no contrato, e as leituras exercitadas devolveram 200", () => {
    expect(Object.keys(current.rotas).filter((key) => !ACCESS[key] && !registered.includes(key))).toEqual([]);
    expect(Object.keys(current.rotas)).toHaveLength(new Set([...Object.keys(ACCESS), ...registered]).size);
    const read = Object.entries(current.rotas).filter(([, r]) => r.campos);
    expect(read.length).toBeGreaterThanOrEqual(65);
    expect(read.filter(([, r]) => r.status !== 200).map(([key]) => key)).toEqual(["GET /health/worker"].filter((key) => current.rotas[key]!.status !== 200));
  });

  it("o contrato não traz dado de pessoa nem de cadastro: só nomes de campo e tipos", () => {
    const text = JSON.stringify(current);
    for (const mark of ["Contrato Familia", "contrato@example.test", "97777", "segredo-contrato", "Vida Contrato", "Plano contrato"]) expect(text).not.toContain(mark);
  });

  it("é igual ao contrato guardado (tests/contratos/api.json); mudou de propósito: pnpm contrato:atualizar", () => {
    if (process.env.GREEN_CONTRATO_ATUALIZAR) {
      writeFileSync(file(SNAPSHOT), `${JSON.stringify(current, null, 2)}\n`);
      return;
    }
    const diffs = compareContracts(stored(), current).map((d) => `${d.breaking ? "QUEBRA" : "novo/aviso"} ${differenceId(d)}${d.detail ? ` (${d.detail})` : ""}`);
    expect(diffs).toEqual([]);
    expect(current).toEqual(stored());
  });

  it("o arquivo de aprovações é uma lista de {id, motivo} com motivo escrito", () => {
    const list = approvals();
    expect(Array.isArray(list)).toBe(true);
    for (const approval of list) {
      expect(approval.id).toMatch(/^[a-z_]+ (GET|POST|DELETE|PUT|PATCH) \//);
      expect(approval.motivo.trim().length, approval.id).toBeGreaterThanOrEqual(10);
    }
  });

  it.runIf(process.env.GREEN_BASE_REF)("a versão publicada (GREEN_BASE_REF) contra esta: nenhuma quebra sem aprovação", () => {
    const published = publishedContract(process.env.GREEN_BASE_REF!, SNAPSHOT);
    if (!published) return; // a versão publicada ainda não tinha contrato: esta é a primeira
    const result = gate(published, current, approvals());
    expect(result.blocking.map((d) => `${differenceId(d)} (${d.detail})`)).toEqual([]);
  });
});
