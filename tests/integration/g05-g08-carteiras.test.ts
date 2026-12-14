import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, PASSWORD, type Session, type TestApp } from "../support/app";
import { seedScenario, type Scenario } from "../support/cenario";

let t: TestApp;
let s: Scenario;
const who: Record<string, Session> = {};

beforeAll(async () => {
  t = await createTestApp();
  s = await seedScenario(t.owner, PASSWORD);
  for (const key of ["admin", "lia", "ana", "caio", "bruno", "duda", "edu", "bia", "mara", "igor", "semalcance"]) {
    who[key] = await t.signIn(`${key}@example.test`);
  }
});
afterAll(async () => t.close());

const ids = (rows: { id: number }[]) => rows.map((r) => r.id).sort((a, b) => a - b);
const sorted = (...list: number[]) => list.sort((a, b) => a - b);
const list = async (key: string, query = "") => (await who[key]!.get(`/api/leads${query}`)).body;

describe("G05–G08 · lista, total e navegação por alcance", () => {
  const expected = () => ({
    admin: sorted(s.lead.souza, s.lead.lima, s.lead.horizonte, s.lead.auroraAna, s.lead.auroraCaio, s.lead.meta),
    ana: sorted(s.lead.souza, s.lead.auroraAna),
    caio: sorted(s.lead.lima, s.lead.auroraCaio),
    // Gerente com transferência: a própria equipe e a fila sem responsável.
    lia: sorted(s.lead.souza, s.lead.lima, s.lead.auroraAna, s.lead.auroraCaio, s.lead.meta),
    bruno: sorted(s.lead.horizonte, s.lead.meta),
    duda: [s.lead.horizonte],
    edu: [],
    bia: [],
    mara: [],
    igor: [],
    semalcance: [],
  });

  it("cada perfil vê exatamente a sua carteira, com o total do mesmo recorte", async () => {
    for (const [key, leads] of Object.entries(expected())) {
      const body = await list(key);
      expect(ids(body.data), key).toEqual(leads);
      expect(body.total, key).toBe(leads.length);
    }
  });

  it("paginar e ordenar nunca atravessa o recorte", async () => {
    for (const [sort, dir] of [["client_name", "asc"], ["proposed_value", "desc"], ["next_followup_at", "asc"], ["id", "desc"]]) {
      const seen: number[] = [];
      let cursor = "";
      do {
        const body = await list("lia", `?sort=${sort}&dir=${dir}&limit=2${cursor ? `&cursor=${cursor}` : ""}`);
        expect(body.total).toBe(5);
        expect(body.data.length).toBeLessThanOrEqual(2);
        seen.push(...body.data.map((l: any) => l.id));
        cursor = body.next_cursor ?? "";
      } while (cursor);
      expect(sorted(...seen), `${sort} ${dir}`).toEqual(expected().lia);
      expect(new Set(seen).size).toBe(seen.length);
    }
    expect((await who.ana!.get("/api/leads?cursor=lixo")).status).toBe(400);
  });

  it("filtro e busca pelos dados de outro não revelam que o registro existe", async () => {
    for (const query of ["?search=Oficina", "?search=11980000002", "?client_name=Oficina", "?email=oficina", "?phone=11980000002", `?id=${s.lead.lima}`, `?owner_id=${s.id.caio}`, "?unassigned=1"]) {
      expect(await list("ana", query), query).toMatchObject({ total: 0, data: [] });
    }
    expect((await list("caio", "?search=Oficina")).total).toBe(1);
  });

  it("acesso direto ao que é de outro responde como inexistente, em leitura e escrita", async () => {
    const ana = who.ana!;
    const missing = (await ana.get("/api/leads/999999")).body.message;
    for (const url of [`/api/leads/${s.lead.lima}`, `/api/leads/${s.lead.lima}/form`]) {
      expect(await ana.get(url), url).toMatchObject({ status: 404, body: { message: missing } });
    }
    const before = (await t.owner.one("select row_to_json(l)::text as j from green.leads l where id=$1", [s.lead.lima]))!.j;
    const clientId = (await t.owner.one("select client_id from green.leads where id=$1", [s.lead.lima]))!.client_id;
    const attempts: [string, unknown][] = [
      ["/api/leads", { id: s.lead.lima, name: "Invadido" }],
      [`/api/leads/${s.lead.lima}/lives`, { name: "Vida" }],
      [`/api/leads/${s.lead.lima}/interactions`, { subject: "Contato" }],
      [`/api/leads/${s.lead.lima}/tasks`, { title: "Tarefa" }],
      ["/api/contacts", { client_id: clientId, name: "Outro", phone: "11 90000-0000" }],
      ["/api/kanban/move", { lead_id: s.lead.lima, status_id: 3 }],
      ["/api/quotes", { lead_id: s.lead.lima }],
      ["/api/tasks", { title: "Tarefa", lead_id: s.lead.lima }],
    ];
    for (const [url, body] of attempts) expect((await ana.post(url, body)).status, url).toBeGreaterThanOrEqual(400);
    expect((await ana.del(`/api/leads/${s.lead.lima}`)).status).toBe(404);
    expect((await t.owner.one("select row_to_json(l)::text as j from green.leads l where id=$1", [s.lead.lima]))!.j).toBe(before);
    for (const table of ["lead_lives", "interactions", "tasks", "quotes"]) {
      expect((await t.owner.query(`select 1 from green.${table} where lead_id=$1 and created_by=$2`, [s.lead.lima, s.id.ana])).length, table).toBe(0);
    }
  });

  it("os outros caminhos de consulta respeitam a mesma carteira", async () => {
    const ana = who.ana!;
    const kanban = (await ana.get("/api/kanban")).body.columns.flatMap((c: any) => c.leads);
    expect(ids(kanban)).toEqual(expected().ana);
    expect(ids((await ana.get("/api/tasks/options")).body.leads)).toEqual(expected().ana);
    expect(ids((await ana.get("/api/sales/search-leads")).body)).toEqual(expected().ana);
    const clients = (await ana.get("/api/sales/search-clients")).body.map((c: any) => c.text).join(" ");
    expect(clients).toContain("Família Souza");
    expect(clients).not.toMatch(/Oficina|Horizonte|Padaria|Marina/);
    expect((await ana.get("/api/sales")).body.data).toEqual([]);
    expect((await ana.get(`/api/sales/${s.sale.direct}`)).status).toBe(404);
    expect((await ana.get(`/api/sales/${s.sale.direct}/checklist`)).status).toBe(404);
    expect((await ana.post(`/api/sales/${s.sale.direct}/cancel`)).status).toBe(404);
    for (const url of ["/api/data-quality", "/api/renewals", "/api/dashboard", "/api/quotes", "/api/tasks"]) {
      const response = await ana.get(url);
      expect(response.status, url).toBe(200);
      expect(JSON.stringify(response.body), url).not.toMatch(/Oficina|Horizonte|Padaria|Marina/);
    }
    expect((await ana.get("/api/dashboard")).body.data).toMatchObject({ total_leads: 2, total_sales: 0 });
  });

  it("o painel soma só o alcance de cada um", async () => {
    const totals = async (key: string) => (await who[key]!.get("/api/dashboard")).body.data;
    expect(await totals("admin")).toMatchObject({ total_leads: 6, total_sales: 1, total_sale_value: "800.00" });
    expect(await totals("lia")).toMatchObject({ total_leads: 5, total_sales: 1 });
    expect(await totals("caio")).toMatchObject({ total_leads: 2, total_sales: 1 });
    expect(await totals("bruno")).toMatchObject({ total_leads: 2, total_sales: 0 });
    // G36: sem alcance o indicador nem vai na resposta, em vez de vir zerado.
    for (const key of ["total_leads", "total_sales", "total_sale_value"]) expect(await totals("semalcance")).not.toHaveProperty(key);
  });
});

describe("cadastro compartilhado e repetido", () => {
  it("a oportunidade de um não abre a do outro no mesmo CNPJ", async () => {
    const record = (await who.ana!.get(`/api/leads/${s.lead.auroraAna}`)).body;
    expect(record.lead.current_plan_name).toBe("Plano da Ana");
    expect(JSON.stringify(record)).not.toContain("Plano do Caio");
    expect((await who.ana!.get(`/api/leads/${s.lead.auroraCaio}`)).status).toBe(404);
  });

  it("nome, documento e contatos de um cadastro compartilhado ficam protegidos", async () => {
    const { lead, client, contacts } = (await who.ana!.get(`/api/leads/${s.lead.auroraAna}`)).body;
    const form = { id: lead.id, client_id: client.id, name: client.name, client_type: client.client_type, document_number: client.document_number, phone: "11 98000-0003" };
    expect((await who.ana!.post("/api/leads", { ...form, region: "Centro" })).status).toBe(200);
    expect((await who.ana!.post("/api/leads", { ...form, name: "Outro Nome" })).status).toBe(403);
    expect((await who.ana!.post("/api/contacts", { id: contacts[0].id, client_id: client.id, phone: "11 90000-0000" })).status).toBe(403);
    expect((await who.ana!.del(`/api/contacts/${contacts[0].id}`)).status).toBe(403);
    expect((await who.ana!.post("/api/contacts", { client_id: client.id, name: "Recepção", phone: "11 90000-0001" })).status).toBe(200);
    // Quem tem alcance total altera, e a mudança fica na auditoria do cadastro.
    expect((await who.admin!.post("/api/leads", { ...form, name: "Clínica Aurora Ltda" })).status).toBe(200);
    const audit = await t.owner.query("select action, user_id from green.audit_logs where entity_type='client' and entity_id=$1", [client.id]);
    expect(audit).toContainEqual({ action: "client_updated", user_id: s.id.admin });
  });

  it("repetir o telefone de um cliente de fora cria cadastro próprio, sem revelar o outro", async () => {
    const created = await who.ana!.post("/api/leads", { name: "Contato Repetido", phone: "11 98000-0002" });
    expect(created.status).toBe(200);
    const record = (await who.ana!.get(`/api/leads/${created.body.id}`)).body;
    expect(record.client.name).toBe("Contato Repetido");
    expect(JSON.stringify(record)).not.toMatch(/Oficina|oficina@/);
    expect((await t.owner.one("select name from green.clients where id=(select client_id from green.leads where id=$1)", [s.lead.lima]))!.name).toBe("Oficina Lima");
    await who.ana!.del(`/api/leads/${created.body.id}`);
  });
});

describe("perfis sem carteira", () => {
  it("financeiro vê vendas e comissões, sem leads, vidas nem observações comerciais", async () => {
    const sale = (await who.bia!.get(`/api/sales/${s.sale.direct}`)).body;
    expect(sale.sale).toMatchObject({ client_name: "Padaria Central", commission_status: "comissao_nao_configurada", notes: null });
    expect(sale.lead).toBeNull();
    expect((await who.bia!.get(`/api/leads/${s.lead.souza}`)).status).toBe(404);
    expect((await who.bia!.get("/api/commissions")).status).toBe(200);
    expect((await who.bia!.get("/api/passwords")).status).toBe(403);
  });

  it("marketing vê campanhas e a fila da Meta sem nome nem contato", async () => {
    const rows = (await who.mara!.get("/api/meta/leads")).body.data;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ campaign_name: "Campanha Sintética", full_name: null, email: null, phone_normalized: null, green_lead_id: null, has_lead: true });
    expect((await who.mara!.get("/api/meta/leads?search=Marina")).body.data).toEqual([]);
    expect((await who.mara!.get(`/api/meta/leads/${rows[0].id}`)).body.data).toMatchObject({ full_name: null, lead_code: null });
    expect((await who.mara!.get("/api/ads/campaign")).status).toBe(200);
    expect((await who.mara!.get("/api/ads/roi")).body.data).toEqual([]);
    expect((await who.mara!.get("/api/dashboard")).body.data).not.toHaveProperty("total_leads");
  });

  it("sem permissão de comissão, o consultor não recebe valores nem pela venda nem pela ficha", async () => {
    const caio = who.caio!;
    expect((await caio.get("/api/commissions")).status).toBe(403);
    expect((await caio.get(`/api/sales/${s.sale.direct}/commissions`)).status).toBe(403);
    expect((await caio.get("/api/grades")).status).toBe(403);
    const sale = (await caio.get(`/api/sales/${s.sale.direct}`)).body;
    expect(sale.commissions).toEqual([]);
    for (const field of ["commission_status", "total_commission_multiplier", "bonus_amount", "commission_grade_id"]) expect(sale.sale, field).not.toHaveProperty(field);
    expect(sale.sale.notes).toContain("Negociação direta");
    expect((await caio.get("/api/dashboard")).body.data).not.toHaveProperty("commission_expected");
    expect((await caio.get("/api/lookups")).body.grades).toEqual([]);
  });

  it("ações que atingem todas as carteiras pedem alcance total", async () => {
    expect((await who.lia!.get("/api/imports/1")).status).toBe(403);
    expect((await who.admin!.get("/api/imports/999")).status).toBe(404);
  });

  it("conta desativada não entra", async () => {
    const response = await t.app.inject({ method: "POST", url: "/api/auth/local-login", payload: { email: "dani@example.test", password: PASSWORD } });
    expect(response.statusCode).toBeGreaterThanOrEqual(400);
    expect(response.json().token).toBeUndefined();
  });
});

describe("transferência e mudança de vínculo", () => {
  it("gerente só entrega dentro do que gerencia; o motivo é obrigatório", async () => {
    const url = `/api/leads/${s.lead.lima}/transfer`;
    expect((await who.lia!.post(url, { owner_id: s.id.duda, reason: "x" })).body.message).toBe("Responsável inválido.");
    expect((await who.lia!.post(url, { owner_id: s.id.ana })).body.message).toBe("Informe o motivo da transferência.");
    expect((await who.caio!.post(url, { owner_id: s.id.ana, reason: "x" })).status).toBe(403);
    expect((await who.bruno!.post(url, { owner_id: s.id.duda, reason: "x" })).status).toBe(404);
  });

  it("quem perde a oportunidade deixa de vê-la na consulta seguinte, e as tarefas abertas seguem", async () => {
    await who.caio!.post(`/api/leads/${s.lead.lima}/tasks`, { title: "Ligar de volta", due_date: "2030-01-10" });
    const preview = (await who.lia!.get(`/api/leads/${s.lead.lima}/transfer`)).body;
    expect(preview.impact).toEqual({ open_tasks: 1, quotes: 0, sales: 0 });
    expect(preview.members.map((m: any) => m.id)).not.toContain(s.id.duda);

    const [a, b] = await Promise.all(
      [s.id.ana, s.id.lia].map((owner_id) => who.lia!.post(`/api/leads/${s.lead.lima}/transfer`, { owner_id, reason: "Redistribuição", version: preview.version })),
    );
    expect([a!.status, b!.status].sort()).toEqual([200, 409]);
    const owner = (await t.owner.one("select owner_id from green.leads where id=$1", [s.lead.lima]))!.owner_id;
    expect((await who.caio!.get(`/api/leads/${s.lead.lima}`)).status).toBe(404);
    expect((await list("caio", "?search=Oficina")).total).toBe(0);
    expect((await t.owner.one("select responsible_id from green.tasks where lead_id=$1", [s.lead.lima]))!.responsible_id).toBe(owner);
    expect((await t.owner.query("select from_user_id, to_user_id, reason from green.lead_transfers where lead_id=$1", [s.lead.lima])))
      .toEqual([{ from_user_id: s.id.caio, to_user_id: owner, reason: "Redistribuição" }]);
    // Devolve para Caio, para os casos seguintes.
    expect((await who.lia!.post(`/api/leads/${s.lead.lima}/transfer`, { owner_id: s.id.caio, reason: "Volta" })).status).toBe(200);
  });

  it("exceção com validade amplia só enquanto vigente", async () => {
    const admin = who.admin!;
    const url = `/api/users/${s.id.duda}/exceptions`;
    expect((await admin.post(url, { kind: "scope", key: "carteira", value: "all" })).body.message).toBe("Informe o motivo da exceção.");
    expect((await admin.post(url, { kind: "scope", key: "carteira", value: "all", reason: "Cobertura", valid_until: "2000-01-01" })).status).toBe(400);
    const granted = await admin.post(url, { kind: "scope", key: "carteira", value: "all", reason: "Cobertura de férias", valid_until: "2999-01-01" });
    expect((await list("duda")).total).toBe(6);
    const access = (await admin.get(`/api/users/${s.id.duda}/access`)).body;
    expect(access.scopes.carteira).toEqual({ level: "all", origin: "exceção" });
    await t.owner.query("update green.access_exceptions set valid_until=now() - interval '1 minute' where id=$1", [granted.body.id]);
    expect((await list("duda")).total).toBe(1);
  });

  it("administrador não amplia o próprio acesso nem remove o próprio papel", async () => {
    const admin = who.admin!;
    expect((await admin.post(`/api/users/${s.id.admin}/exceptions`, { kind: "scope", key: "carteira", value: "all", reason: "x" })).status).toBe(403);
    const self = { id: s.id.admin, first_name: "Admin", email: "admin@example.test", is_admin: 1 };
    expect((await admin.post("/api/users", { ...self, scopes: { carteira: "none" } })).status).toBe(403);
    expect((await admin.post("/api/users", { ...self, is_admin: 0 })).status).toBe(400);
  });

  it("administrador técnico, com alcance explícito nenhum, não enxerga a carteira", async () => {
    await t.owner.query(`update green.profiles set scopes='{"carteira":"none","vendas":"none","financeiro":"none"}' where id=$1`, [s.id.admin]);
    expect((await list("admin")).total).toBe(0);
    expect((await who.admin!.get("/api/users")).status).toBe(200);
    await t.owner.query("update green.profiles set scopes='{}' where id=$1", [s.id.admin]);
    expect((await list("admin")).total).toBe(6);
  });

  it("sair da gerência tira o alcance da equipe na consulta seguinte; a venda antiga continua com a equipe", async () => {
    const teams = (await who.admin!.get("/api/teams")).body.data;
    const north = teams.find((team: any) => team.id === s.team.Norte);
    const lia = north.members.find((m: any) => m.profile_id === s.id.lia);
    expect((await who.admin!.post(`/api/team-members/${lia.id}/end`)).status).toBe(200);
    expect((await list("lia")).total).toBe(0);
    expect((await who.lia!.get(`/api/sales/${s.sale.direct}`)).status).toBe(404);
    expect((await t.owner.one("select team_id from green.sales where id=$1", [s.sale.direct]))!.team_id).toBe(s.team.Norte);
    const after = (await who.admin!.get("/api/teams")).body.data.find((team: any) => team.id === s.team.Norte);
    expect(after.without_manager).toBe(true);
    expect(after.history.map((m: any) => m.profile_id)).toContain(s.id.lia);
  });

  it("o relatório de acesso aponta o que revisar e a simulação não grava", async () => {
    const report = (await who.admin!.get("/api/access/report")).body;
    const flagged = report.people.find((p: any) => p.profile.id === s.id.semalcance);
    expect(flagged.warnings).toContain("acessa o CRM mas não enxerga nenhum registro");
    expect(report.admins).toBe(1);
    const change = { id: s.id.edu, first_name: "Edu", email: "edu@example.test", scopes: { carteira: "all" } };
    const simulated = (await who.admin!.post("/api/users/simulate", change)).body;
    expect(simulated.gains.join(" ")).toContain("carteira");
    expect(simulated.losses.join(" ")).toContain("vendas");
    expect((await list("edu")).total).toBe(0);
  });
});

describe("G17 · exportação da carteira", () => {
  it("pede permissão própria, respeita o recorte e deixa registro sem dado pessoal", async () => {
    expect((await who.ana!.get("/api/leads/export")).status).toBe(403);
    await who.admin!.post(`/api/users/${s.id.ana}/exceptions`, { kind: "permission", key: "green_crm_export", value: "1", reason: "conferência mensal" });
    const exported = (await who.ana!.get("/api/leads/export?search=Souza")).body.data;
    expect(ids(exported)).toEqual([s.lead.souza]);
    expect((await who.ana!.get("/api/leads/export?search=Oficina")).body.data).toEqual([]);
    const trail = await t.owner.one("select new_data, user_id from green.audit_logs where action='leads_exported' order by id desc limit 1");
    expect(trail!.user_id).toBe(s.id.ana);
    expect(JSON.parse(trail!.new_data as string)).toEqual({ total: 0, filtros: ["search"] });
  });
});

describe("G11 · transferências simultâneas", () => {
  it("duas confirmações sobre a mesma versão: uma vale, a outra é recusada", async () => {
    const lead = s.lead.souza;
    const { version, lead: before } = (await who.admin!.get(`/api/leads/${lead}/transfer`)).body;
    const targets = [s.id.caio!, s.id.duda!].filter((id) => id !== before.owner_id);
    const results = await Promise.all(targets.map((owner) => who.admin!.post(`/api/leads/${lead}/transfer`, { owner_id: owner, reason: "Disputa", version })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const moved = await t.owner.query("select to_user_id from green.lead_transfers where lead_id=$1 and reason='Disputa'", [lead]);
    expect(moved).toHaveLength(1);
    expect((await t.owner.one("select owner_id from green.leads where id=$1", [lead]))!.owner_id).toBe(moved[0]!.to_user_id);
  });
});
