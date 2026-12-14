/** G36 · painel por perfil: cada cartão abre a sua população, sem depender de página, e some sem permissão. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedScenario, type Scenario } from "../support/cenario";
import { createTestApp, PASSWORD, type Session, type TestApp } from "../support/app";

let t: TestApp;
let s: Scenario;
const who: Record<string, Session> = {};

beforeAll(async () => {
  t = await createTestApp();
  s = await seedScenario(t.owner, PASSWORD);
  for (const key of ["admin", "lia", "ana", "bia", "mara"]) who[key] = await t.signIn(`${key}@example.test`, s.id[key]);

  const at = async (sql: string) => (await t.owner.one(`select (${sql})::text as d`))!.d as string;
  // Vence à 0h de hoje (já atrasada) e no último segundo de hoje: as duas filas não se cruzam.
  const early = await at("date_trunc('day', now())");
  const late = await at("date_trunc('day', now()) + interval '1 day' - interval '1 second'");
  for (const [title, due, owner, lead] of [
    ["Vencida cedo hoje", early, s.id.ana, s.lead.souza], ["Para o fim de hoje", late, s.id.ana, s.lead.souza],
    ["Antiga", "2026-01-05 09:00", s.id.caio, s.lead.lima], ["Outra antiga", "2026-03-05 09:00", s.id.duda, s.lead.horizonte],
  ] as const) {
    await t.owner.insert("tasks", { title, status: "aberta", due_date: due, responsible_id: owner, lead_id: lead });
  }
  await t.owner.insert("quotes", { lead_id: s.lead.souza, status: "Enviada" });
  await t.owner.insert("quotes", { lead_id: s.lead.horizonte, status: "Aceita" });
  await t.owner.insert("quotes", { lead_id: s.lead.lima, status: "Rascunho" });
  await t.owner.exec("update green.leads set temperature='quente', first_contact_at=now(), last_interaction_at=now() where id=$1", [s.lead.souza]);
  await t.owner.exec("update green.leads set status_id=(select id from green.lead_statuses where title='Qualificado' limit 1) where id=$1", [s.lead.lima]);

  const sale = (await who.admin!.post("/api/sales", { quick_client_name: "Segunda Venda", operator_id: s.operator, sale_value: "1.000,00", sale_date: "2026-03-05", consultant_id: s.id.ana })).body.id;
  const part = (saleId: number, no: number, due: string, expected: string, received: string, status: string) =>
    t.owner.insert("commission_installments", {
      sale_id: saleId, installment_no: no, commission_type: "comissao", due_date: due, due_month: Number(due.slice(5, 7)), due_year: Number(due.slice(0, 4)),
      base_amount: "800.00", expected_amount: expected, received_amount: received, status,
    });
  await part(s.sale.direct, 1, "2026-02-10", "100.00", "100.00", "Recebido");
  await part(s.sale.direct, 2, "2026-03-10", "100.00", "40.00", "Parcial");
  await part(s.sale.direct, 3, "2036-04-10", "100.00", "0.00", "Previsto");
  await part(sale, 1, "2026-03-10", "200.00", "0.00", "Previsto");
  await part(sale, 2, "2026-04-10", "200.00", "50.00", "Cancelado");
  await part(sale, 3, "2026-05-10", "200.00", "0.00", "Estornado");
  await part(sale, 4, "2026-05-10", "200.00", "230.00", "Divergente");
});
afterAll(() => t.close());

const LISTS: Record<string, string> = {
  total_leads: "leads", leads_novos: "leads", leads_quentes: "leads", leads_sem_contato: "leads", leads_qualificados: "leads", conversion_rate: "leads",
  tasks_today: "tasks", overdue_tasks: "tasks", proposals_sent: "quotes", total_sales: "sales", total_sale_value: "sales", average_ticket: "sales",
  pending_implantations: "sales", upcoming_renewals: "renewals", meta_processed: "meta/leads", meta_errors: "meta/leads",
  commission_expected: "commissions", commission_received: "commissions", commission_open: "commissions", commission_overdue: "commissions", commission_difference: "commissions",
};

/** A lista que o cartão abre, pedida com uma linha por página. */
function listUrl(card: string, filters: Record<string, string | number>, size = 1) {
  const params = new URLSearchParams({ painel: card, [LISTS[card] === "leads" ? "limit" : "tamanho"]: String(size) });
  for (const [key, value] of Object.entries(filters)) params.set(`p_${key}`, String(value));
  return `/api/${LISTS[card]}?${params}`;
}
const cents = (v: unknown) => Math.round(Number(v) * 100);
const sum = (rows: any[], value: (r: any) => number) => rows.reduce((total, r) => total + value(r), 0);

async function reconcile(user: Session, filters: Record<string, string | number>) {
  const board = (await user.get(`/api/dashboard?${new URLSearchParams(filters as Record<string, string>)}`)).body;
  const data = board.data as Record<string, any>;
  const checked: string[] = [];
  for (const card of Object.keys(LISTS)) {
    if (!(card in data)) continue;
    const res = await user.get(listUrl(card, filters));
    // Quem não abre a tela de destino também não tem o indicador: a exceção é o perfil sem a permissão da lista.
    expect([card, res.status]).toEqual([card, 200]);
    checked.push(card);
    if (card.startsWith("commission_")) {
      const all = (await user.get(listUrl(card, filters, 100))).body.data as any[];
      const value = {
        commission_expected: (r: any) => (r.status === "Estornado" ? 0 : cents(r.status === "Cancelado" ? r.received_amount : r.expected_amount)),
        commission_received: (r: any) => (r.status === "Estornado" ? 0 : cents(r.received_amount)),
        commission_open: (r: any) => cents(r.open_amount),
        commission_overdue: (r: any) => cents(r.open_amount),
        commission_difference: (r: any) => cents(r.difference_amount),
      }[card]!;
      expect([card, sum(all, value)]).toEqual([card, cents(data[card])]);
      // Os cartões da tela de comissões, com o mesmo recorte, mostram o mesmo número.
      const summary = (await user.get(`/api/commissions/summary?painel=${card}&${new URLSearchParams(Object.fromEntries(Object.entries(filters).map(([k, v]) => [`p_${k}`, String(v)])))}`)).body.data;
      const key = card === "commission_difference" ? "difference_amount_total" : `${card.replace("commission_", "")}_amount_total`;
      expect([card, summary[key]]).toEqual([card, data[card]]);
    } else if (card === "total_sale_value" || card === "average_ticket") {
      const all = (await user.get(listUrl(card, filters, 100))).body.data as any[];
      const total = sum(all, (r) => cents(r.sale_value));
      expect([card, data[card] === null ? 0 : cents(data[card])]).toEqual([card, card === "total_sale_value" ? total : all.length ? Math.round(total / all.length) : 0]);
    } else {
      expect([card, res.body.total]).toEqual([card, card === "conversion_rate" ? data.converted_leads : data[card]]);
    }
  }
  return { data, checked, board };
}

describe("G36 · cada cartão abre a sua população", () => {
  it("o administrador confere todos, sem filtro", async () => {
    const { data, checked } = await reconcile(who.admin!, {});
    expect(checked.sort()).toEqual(Object.keys(LISTS).sort());
    // O cenário tem o bastante para a comparação não ser de zeros.
    for (const card of ["total_leads", "leads_quentes", "leads_sem_contato", "leads_qualificados", "overdue_tasks", "tasks_today", "proposals_sent", "total_sales", "upcoming_renewals", "meta_processed"]) {
      expect([card, data[card] > 0]).toEqual([card, true]);
    }
    expect(data).toMatchObject({ commission_expected: "750.00", commission_received: "420.00", commission_open: "360.00", commission_overdue: "260.00" });
  });

  it("com período, consultor e operadora os números continuam batendo", async () => {
    await reconcile(who.admin!, { date_from: "2026-03-01", date_to: "2026-03-31" });
    await reconcile(who.admin!, { consultant_id: s.id.ana! });
    await reconcile(who.admin!, { operator_id: s.operator, temperature: "quente" });
  });

  it("gerente, consultora e financeiro abrem só o que o alcance deles contou", async () => {
    expect((await reconcile(who.lia!, {})).data.total_leads).toBeLessThan((await reconcile(who.admin!, {})).data.total_leads);
    await reconcile(who.ana!, {});
    await reconcile(who.bia!, {});
  });

  it("recorte de outra lista é recusado", async () => {
    const res = await who.admin!.get("/api/leads?painel=overdue_tasks");
    expect([res.status, res.body.message]).toEqual([422, "Esse recorte do painel não vale para esta lista."]);
    expect((await who.admin!.get("/api/renewals?painel=total_sales")).status).toBe(422);
  });
});

describe("G36 · sem permissão o indicador e o valor saem da resposta", () => {
  it("consultora não recebe comissões nem Meta, nem pelo endereço da lista", async () => {
    const { board } = await reconcile(who.ana!, {});
    expect(Object.keys(board.data).filter((k) => k.startsWith("commission_") || k.startsWith("meta_"))).toEqual([]);
    expect(Object.keys(board.blocks).filter((k) => k.startsWith("commission_"))).toEqual([]);
    expect(board.access).toEqual({ leads: true, sales: true, commissions: false, meta: false });
    expect((await who.ana!.get(listUrl("commission_open", {}))).status).toBe(403);
    expect((await who.ana!.get(listUrl("meta_errors", {}))).status).toBe(403);
  });

  it("financeiro sem carteira não recebe indicador de lead; marketing não recebe venda nem comissão", async () => {
    const bia = (await who.bia!.get("/api/dashboard")).body;
    expect(Object.keys(bia.data).filter((k) => /^(leads_|total_leads|conversion_rate|converted_leads|proposals_sent)/.test(k))).toEqual([]);
    expect(Object.keys(bia.blocks)).not.toContain("funnel_by_status");
    expect(bia.data).toHaveProperty("commission_open");

    const mara = (await who.mara!.get("/api/dashboard")).body;
    expect(Object.keys(mara.data).sort()).toEqual(["meta_errors", "meta_processed", "overdue_tasks", "tasks_today", "upcoming_renewals"]);
    expect(Object.keys(mara.blocks).sort()).toEqual(["overdue_tasks", "upcoming_renewals"]);
  });

  it("retirar a permissão tira o valor na chamada seguinte", async () => {
    expect((await who.lia!.get("/api/dashboard")).body.data).toHaveProperty("commission_expected");
    const denied = await who.admin!.post(`/api/users/${s.id.lia}/exceptions`, { kind: "permission", key: "green_crm_view_commissions", value: "", reason: "Teste de retirada" });
    expect(denied.status).toBe(200);
    const after = (await who.lia!.get("/api/dashboard")).body;
    expect(Object.keys(after.data).filter((k) => k.startsWith("commission_"))).toEqual([]);
    expect(JSON.stringify(after)).not.toContain("expected_amount");
  });
});

describe("G36 · filas disjuntas e coorte", () => {
  it("o que venceu cedo hoje está só em atrasadas, na agenda e no painel (F18)", async () => {
    const titles = async (query: string) => (await who.ana!.get(`/api/tasks?tamanho=100&${query}`)).body.data.map((r: any) => r.title).sort();
    expect(await titles("painel=overdue_tasks")).toEqual(["Vencida cedo hoje"]);
    expect(await titles("painel=tasks_today")).toEqual(["Para o fim de hoje"]);
    expect(await titles("view=atrasadas")).toEqual(["Vencida cedo hoje"]);
    expect(await titles("view=hoje")).toEqual(["Para o fim de hoje"]);
    expect((await who.ana!.get("/api/dashboard")).body.data).toMatchObject({ overdue_tasks: 1, tasks_today: 1 });
    // O mesmo recorte do Meu dia.
    const day = (await who.ana!.get("/api/my-day")).body;
    expect([day.totals.atrasadas, day.totals.hoje]).toEqual([1, 1]);
  });

  it("10 oportunidades, 2 ganhas e 1 venda direta: conversão de 20% com 3 vendas", async () => {
    const owner = await t.login({ email: "coorte@example.test", permissions: ["green_crm_view", "green_crm_manage_leads", "green_crm_manage_sales"] });
    const leadIds: number[] = [];
    for (let i = 0; i < 10; i++) leadIds.push((await who.admin!.post("/api/leads", { name: `Coorte ${i}` })).body.id);
    await t.owner.exec("update green.leads set owner_id=$2 where id=any($1::int[])", [leadIds, owner.id]);
    for (const lead of leadIds.slice(0, 2)) {
      const client = (await who.admin!.get(`/api/leads/${lead}`)).body.lead.client_id;
      await who.admin!.post("/api/sales", { lead_id: lead, client_id: client, sale_value: "500,00", sale_date: "2026-02-01", operator_id: s.operator, consultant_id: owner.id });
    }
    await who.admin!.post("/api/sales", { quick_client_name: "Venda Direta Coorte", sale_value: "300,00", sale_date: "2026-02-01", operator_id: s.operator, consultant_id: owner.id });

    const data = (await who.admin!.get(`/api/dashboard?consultant_id=${owner.id}`)).body.data;
    expect(data).toMatchObject({ total_leads: 10, converted_leads: 2, conversion_rate: 20, total_sales: 3, direct_sales: 1, total_sale_value: "1300.00", average_ticket: "433.33" });
  });

  it("sem base de cálculo o indicador é indisponível, não zero", async () => {
    const board = (await who.admin!.get("/api/dashboard?date_from=2001-01-01&date_to=2001-01-31")).body;
    expect(board.data).toMatchObject({ total_leads: 0, conversion_rate: null, total_sales: 0, total_sale_value: "0.00", average_ticket: null });
    expect(board.filters).toMatchObject({ date_from: "2001-01-01", date_to: "2001-01-31" });
    expect(board.updated_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
  });
});
