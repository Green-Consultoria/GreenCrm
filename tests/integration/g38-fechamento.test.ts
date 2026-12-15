/**
 * G38 · fechamento mensal: diferenças por competência, venda, operadora e consultor; parcelas repetidas
 * (antigas, migradas) e cancelamentos pendentes em destaque; só leitura; cada perfil vê o seu alcance.
 *
 * Os números esperados foram calculados à mão, parcela a parcela (tabela no comentário de `seed`), e não pela
 * mesma consulta que o relatório usa.
 */
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedScenario, type Scenario } from "../support/cenario";
import { createTestApp, PASSWORD, type Session, type TestApp } from "../support/app";

let t: TestApp;
let s: Scenario;
const who: Record<string, Session> = {};
let own1: Session;
let own2: Session;
const ids: Record<string, number> = {};
const sales: Record<string, number> = {};
let amil: number;
let other: number;

const closing = (session: Session, month = 3, year = 2026, extra = "") => session.get(`/api/closing?due_month=${month}&due_year=${year}${extra}`);
const data = async (session: Session, month = 3, year = 2026, extra = "") => {
  const res = await closing(session, month, year, extra);
  expect(res.status).toBe(200);
  return res.body.data;
};
const kinds = (report: any) => Object.fromEntries(report.occurrences.map((o: any) => [o.kind, [o.count, o.amount, o.migrated]]));

beforeAll(async () => {
  t = await createTestApp();
  s = await seedScenario(t.owner, PASSWORD);
  for (const key of ["admin", "lia", "bruno", "ana", "bia", "mara"]) who[key] = await t.signIn(`${key}@example.test`, s.id[key]);
  const operators = (await who.admin!.get("/api/lookups")).body.operators as { id: number; name: string }[];
  amil = operators.find((o) => o.name === "AMIL")!.id;
  other = operators.find((o) => o.id !== amil)!.id;

  const own = { carteira: "own", vendas: "own", financeiro: "own" } as const;
  own1 = await t.login({ email: "propria1@example.test", permissions: ["green_crm_view", "green_crm_view_commissions"], scopes: own });
  own2 = await t.login({ email: "propria2@example.test", permissions: ["green_crm_view", "green_crm_view_commissions"], scopes: own });

  const sell = async (name: string, consultant: number, operator = amil) =>
    (await who.admin!.post("/api/sales", { quick_client_name: name, operator_id: operator, sale_value: "1.000,00", sale_date: "2026-03-05", consultant_id: consultant })).body.id as number;
  sales.A = await sell("Venda A", s.id.ana!);
  sales.B = await sell("Venda B", s.id.ana!, other);
  sales.C = await sell("Venda C", s.id.caio!);
  sales.D = await sell("Venda D", s.id.duda!);
  sales.E = await sell("Venda E", own1.id);
  sales.F = await sell("Venda F", own2.id);
  await t.owner.exec("update green.sales set status='Cancelada' where id=$1", [sales.C]);
  // A carga do legado grava quando terminou: parcelas criadas antes disso são "migradas".
  await t.owner.exec("insert into green.settings (setting_name, setting_value) values ('green_legacy_imported_at', '2026-06-01T00:00:00.000Z')");

  /**
   * Competência 03/2026. previsto / recebido / aplicado / excedente / saldo / encerrada a menos:
   *   A1 100/100/100/0/0/0    Recebido, baixa em março
   *   A2 100/40/40/0/60/0     Parcial (baixa em abril)
   *   A3 100/0/0/0/100/0      Previsto vencida
   *   A4 100/130/100/30/0/0   Divergente (a mais)
   *   A5 100/90/90/0/0/10     Recebido com menos que o previsto (legado)
   *   A6 -50                  ajuste à mão em aberto
   *   A7 40                   bônus em aberto
   *   A8 (02/2026) 60/60      baixa em março, fora da competência
   *   B1 200 + B2 200         mesma parcela 1 repetida (migrada), B5 cancelada sem valor não conta
   *   B3 200 + B4 200/200     parcela 2: a recebida fica, a aberta é a repetida (migrada)
   *   B6 200 + B7 200         parcela 3 repetida, criada depois da carga
   *   C1 100 aberta e C2 80/80 em venda cancelada; C3 estornada; C5 estorno -30 aberto; C4 (03/2036) a vencer
   *   D1 100, E1 50, F1 70    abertas e vencidas
   */
  const part = (sale: number, key: string, no: number, type: string, [year, month]: [number, number], expected: string, received: string, status: string, extra: Record<string, unknown> = {}) =>
    t.owner.insert("commission_installments", {
      sale_id: sale, installment_no: no, commission_type: type, due_month: month, due_year: year, due_date: `${year}-${String(month).padStart(2, "0")}-10`,
      base_amount: "1000.00", expected_amount: expected, received_amount: received, status, ...extra,
    }).then((id) => { ids[key] = id; });
  const march: [number, number] = [2026, 3];
  await part(sales.A!, "A1", 1, "comissao", march, "100.00", "100.00", "Recebido", { paid_at: "2026-03-20 10:00" });
  await part(sales.A!, "A2", 2, "comissao", march, "100.00", "40.00", "Parcial", { paid_at: "2026-04-12 10:00" });
  await part(sales.A!, "A3", 3, "comissao", march, "100.00", "0.00", "Previsto");
  await part(sales.A!, "A4", 4, "comissao", march, "100.00", "130.00", "Divergente", { paid_at: "2026-03-25 10:00" });
  await part(sales.A!, "A5", 5, "comissao", march, "100.00", "90.00", "Recebido", { paid_at: "2026-03-26 10:00" });
  await part(sales.A!, "A6", 6, "ajuste", march, "-50.00", "0.00", "Previsto", { installment_label: "Ajuste manual" });
  await part(sales.A!, "A7", 7, "bonus", march, "40.00", "0.00", "Previsto");
  await part(sales.A!, "A8", 8, "comissao", [2026, 2], "60.00", "60.00", "Recebido", { paid_at: "2026-03-05 10:00" });
  await part(sales.B!, "B1", 1, "comissao", march, "200.00", "0.00", "Previsto", { created_at: "2025-01-01" });
  await part(sales.B!, "B2", 1, "comissao", march, "200.00", "0.00", "Previsto", { created_at: "2025-01-02" });
  await part(sales.B!, "B3", 2, "comissao", march, "200.00", "0.00", "Previsto", { created_at: "2025-01-03" });
  await part(sales.B!, "B4", 2, "comissao", march, "200.00", "200.00", "Recebido", { created_at: "2025-01-04", paid_at: "2026-03-15 10:00" });
  await part(sales.B!, "B5", 1, "comissao", march, "200.00", "0.00", "Cancelado", { created_at: "2025-01-05" });
  await part(sales.B!, "B6", 3, "comissao", march, "200.00", "0.00", "Previsto");
  await part(sales.B!, "B7", 3, "comissao", march, "200.00", "0.00", "Previsto");
  await part(sales.C!, "C1", 1, "comissao", march, "100.00", "0.00", "Previsto");
  await part(sales.C!, "C2", 2, "comissao", march, "80.00", "80.00", "Recebido", { paid_at: "2026-04-02 10:00" });
  await part(sales.C!, "C3", 3, "comissao", march, "100.00", "100.00", "Estornado");
  await part(sales.C!, "C4", 4, "comissao", [2036, 3], "100.00", "0.00", "Previsto");
  await part(sales.C!, "C5", 5, "estorno", march, "-30.00", "0.00", "Previsto");
  await part(sales.D!, "D1", 1, "comissao", march, "100.00", "0.00", "Previsto");
  await part(sales.E!, "E1", 1, "comissao", march, "50.00", "0.00", "Previsto");
  await part(sales.F!, "F1", 1, "comissao", march, "70.00", "0.00", "Previsto");
});
afterAll(() => t.close());

describe("G38 · totais da competência", () => {
  it("fecha por parcela: previsto = aplicado + saldo + encerrada a menos, e recebido = aplicado + excedente", async () => {
    const report = await data(who.admin!);
    expect(report.competence).toEqual({ month: 3, year: 2026 });
    expect(report.totals).toMatchObject({ expected: "2060.00", received: "640.00", applied: "610.00", surplus: "30.00", balance: "1440.00", shortfall: "10.00", installments: 21, occurrences: 17 });
    expect(report.empty).toBe(false);
    expect(report.reconciliation.matches).toBe(true);
    expect(report.reconciliation.checks).toHaveLength(4);
  });

  it("concilia com a tela de Comissões para o mesmo recorte", async () => {
    const summary = (await who.admin!.get("/api/commissions/summary?due_month=3&due_year=2026")).body.data;
    const report = await data(who.admin!);
    expect(report.totals.expected).toBe(summary.expected_amount_total);
    expect(report.totals.received).toBe(summary.received_amount_total);
    const filtered = await data(who.admin!, 3, 2026, `&operator_id=${other}`);
    const reference = (await who.admin!.get(`/api/commissions/summary?due_month=3&due_year=2026&operator_id=${other}`)).body.data;
    expect(filtered.totals.expected).toBe(reference.expected_amount_total);
    expect(filtered.totals.expected).toBe("1200.00");
  });

  it("abre por tipo de lançamento e a soma dos tipos é o total", async () => {
    const report = await data(who.admin!);
    const by = Object.fromEntries(report.by_type.map((r: any) => [r.commission_type, r.expected]));
    expect(by).toEqual({ ajuste: "-50.00", bonus: "40.00", comissao: "2100.00", estorno: "-30.00" });
    // Previsto negativo (ajuste, estorno) não tem proporção: indisponível, e não 0%.
    expect(Object.fromEntries(report.by_type.map((r: any) => [r.commission_type, r.applied_rate]))).toEqual({ ajuste: null, bonus: "0.0", comissao: "29.0", estorno: null });
  });

  it("separa operadora e consultor, e cada grupo soma o total", async () => {
    const report = await data(who.admin!);
    const byOperator = Object.fromEntries(report.by_operator.map((r: any) => [r.operator_id, r.expected]));
    expect(byOperator).toEqual({ [amil]: "860.00", [other]: "1200.00" });
    const byConsultant = Object.fromEntries(report.by_consultant.map((r: any) => [r.consultant_id, r.expected]));
    expect(byConsultant).toEqual({ [s.id.ana!]: "1690.00", [s.id.caio!]: "150.00", [s.id.duda!]: "100.00", [own1.id]: "50.00", [own2.id]: "70.00" });
    const sum = (rows: any[]) => rows.reduce((total, r) => total + Number(r.expected), 0);
    expect(sum(report.by_operator)).toBe(2060);
    expect(sum(report.by_consultant)).toBe(2060);
  });

  it("mostra a competência e as cinco anteriores sem misturar meses", async () => {
    const report = await data(who.admin!);
    expect(report.by_competence.map((r: any) => `${r.due_month}/${r.due_year}`)).toEqual(["2/2026", "3/2026"]);
    expect(report.by_competence.find((r: any) => r.current)).toMatchObject({ due_month: 3, expected: "2060.00" });
    expect(report.by_competence.find((r: any) => r.due_month === 2)).toMatchObject({ expected: "60.00", received: "60.00", balance: "0.00" });
  });

  it("competência sem parcelas é indisponível, e não zero; mês e ano são obrigatórios", async () => {
    const empty = await data(who.admin!, 7, 2031);
    expect(empty.empty).toBe(true);
    expect(empty.totals).toMatchObject({ installments: 0, expected: "0.00", applied_rate: null });
    expect(await who.admin!.get("/api/closing")).toMatchObject({ status: 422 });
    expect(await who.admin!.get("/api/closing?due_month=13&due_year=2026")).toMatchObject({ status: 422 });
    expect(await who.admin!.get("/api/closing?due_month=3")).toMatchObject({ status: 422 });
    expect((await data(who.admin!)).totals.applied_rate).toBe("29.6");
  });
});

describe("G38 · ocorrências", () => {
  it("conta cada tipo com o valor em questão e separa as repetidas migradas", async () => {
    const report = await data(who.admin!);
    expect(kinds(report)).toEqual({
      duplicada: [3, "600.00", 2],
      cancelamento_pendente: [1, "100.00", 0],
      recebido_em_cancelada: [1, "80.00", 0],
      recebido_a_mais: [1, "30.00", 0],
      recebido_a_menos: [1, "10.00", 0],
      parcial: [1, "60.00", 0],
      // B1 é a parcela mantida da repetição e também vencida; foi criada antes da carga.
      vencida: [9, "680.00", 1],
    });
  });

  it("a parcela repetida aponta qual foi mantida: a recebida fica, a aberta é a cópia; cancelada sem valor não é cópia", async () => {
    const res = await who.admin!.get("/api/closing/occurrences?due_month=3&due_year=2026&kind=duplicada&ordem=sale_code");
    const rows = res.body.data as any[];
    expect(rows.map((r) => [r.id, r.kept_id, r.origin]).sort()).toEqual([
      [ids.B2, ids.B1, "migrada"], [ids.B3, ids.B4, "migrada"], [ids.B7, ids.B6, "green"],
    ].sort());
    expect(rows.every((r) => r.at_stake === "200.00")).toBe(true);
    // B5 (cancelada, sem valor) divide a parcela 1 com B1 e B2 e nunca é apontada.
    expect(rows.some((r) => r.id === ids.B5)).toBe(false);
    expect((await who.admin!.get("/api/closing/occurrences?due_month=3&due_year=2026&kind=duplicada&origin=migrada")).body.total).toBe(2);
  });

  it("sem a carga do legado nada é migrado", async () => {
    await t.owner.exec("delete from green.settings where setting_name='green_legacy_imported_at'");
    try {
      expect(kinds(await data(who.admin!)).duplicada).toEqual([3, "600.00", 0]);
    } finally {
      await t.owner.exec("insert into green.settings (setting_name, setting_value) values ('green_legacy_imported_at', '2026-06-01T00:00:00.000Z')");
    }
  });

  it("cancelamento pendente: o vencido e o que ainda vai vencer ficam à vista, e o estorno aberto não é cancelamento", async () => {
    const overdue = (await who.admin!.get("/api/closing/occurrences?due_month=3&due_year=2026&kind=cancelamento_pendente")).body.data as any[];
    expect(overdue.map((r) => [r.id, r.overdue, r.at_stake])).toEqual([[ids.C1, true, "100.00"]]);
    const future = await data(who.admin!, 3, 2036);
    expect(kinds(future)).toEqual({ cancelamento_pendente: [1, "100.00", 0] });
    const rows = (await who.admin!.get("/api/closing/occurrences?due_month=3&due_year=2036&kind=cancelamento_pendente")).body.data as any[];
    expect(rows.map((r) => [r.id, r.overdue])).toEqual([[ids.C4, false]]);
    const vencida = (await who.admin!.get("/api/closing/occurrences?due_month=3&due_year=2026&kind=vencida&sale_id=" + sales.C)).body.data as any[];
    expect(vencida.map((r) => r.id)).toEqual([ids.C5]);
  });

  it("cada parcela cai em um só tipo e o que fechou certo não aparece", async () => {
    const rows = (await who.admin!.get("/api/closing/occurrences?due_month=3&due_year=2026&tamanho=100")).body.data as any[];
    expect(rows).toHaveLength(17);
    expect(new Set(rows.map((r) => r.id)).size).toBe(17);
    for (const clean of ["A1", "A8", "B4", "B5", "C3", "C4"]) expect(rows.some((r) => r.id === ids[clean]), clean).toBe(false);
  });
});

describe("G38 · por venda", () => {
  it("uma linha por venda com as mesmas colunas e os tipos que ela tem", async () => {
    const res = await who.admin!.get("/api/closing/sales?due_month=3&due_year=2026&tamanho=100");
    expect(res.body.total).toBe(6);
    const bySale = Object.fromEntries((res.body.data as any[]).map((r) => [r.sale_id, r]));
    expect(bySale[sales.A!]).toMatchObject({ expected: "490.00", received: "360.00", applied: "330.00", surplus: "30.00", balance: "150.00", shortfall: "10.00", occurrences: 6 });
    expect(bySale[sales.A!].kinds.split(",").sort()).toEqual(["parcial", "recebido_a_mais", "recebido_a_menos", "vencida"]);
    expect(bySale[sales.B!]).toMatchObject({ expected: "1200.00", received: "200.00", balance: "1000.00", occurrences: 5 });
    expect(bySale[sales.C!]).toMatchObject({ expected: "150.00", received: "80.00", balance: "70.00", sale_status: "Cancelada" });
    expect(bySale[sales.C!].kinds.split(",").sort()).toEqual(["cancelamento_pendente", "recebido_em_cancelada", "vencida"]);
  });

  it("filtra por tipo, busca e ordena", async () => {
    const duplicated = (await who.admin!.get("/api/closing/sales?due_month=3&due_year=2026&kind=duplicada")).body.data as any[];
    expect(duplicated.map((r) => r.sale_id)).toEqual([sales.B]);
    const searched = (await who.admin!.get("/api/closing/sales?due_month=3&due_year=2026&busca=Venda%20D")).body.data as any[];
    expect(searched.map((r) => r.sale_id)).toEqual([sales.D]);
    const sorted = (await who.admin!.get("/api/closing/sales?due_month=3&due_year=2026&ordem=balance&dir=desc")).body.data as any[];
    expect(sorted[0].sale_id).toBe(sales.B);
    const largest = (await who.admin!.get("/api/closing/occurrences?due_month=3&due_year=2026&ordem=at_stake&dir=desc&tamanho=3")).body.data as any[];
    expect(largest.map((r) => r.at_stake)).toEqual(["200.00", "200.00", "200.00"]);
  });

  it("exporta o mesmo recorte só para quem pode exportar, e deixa registro", async () => {
    expect(await who.bia!.get("/api/closing/sales?due_month=3&due_year=2026&exportar=1")).toMatchObject({ status: 403 });
    const res = await who.lia!.get("/api/closing/occurrences?due_month=3&due_year=2026&kind=duplicada&exportar=1");
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(3);
    const log = await t.owner.one("select count(*)::int as n from green.audit_logs where action='list_exported' and entity_type='closing_occurrence'");
    expect(log!.n).toBe(1);
  });
});

describe("G38 · alcance de cada perfil", () => {
  it("o gerente de cada equipe só vê a sua; financeiro e administração veem tudo", async () => {
    const lia = await data(who.lia!);
    expect(lia.totals).toMatchObject({ expected: "1840.00", installments: 18 });
    expect(Object.keys(Object.fromEntries(lia.by_consultant.map((r: any) => [r.consultant_id, 1]))).sort()).toEqual([String(s.id.ana), String(s.id.caio)].sort());
    const bruno = await data(who.bruno!);
    expect(bruno.totals).toMatchObject({ expected: "100.00", installments: 1 });
    expect((await data(who.bia!)).totals.expected).toBe("2060.00");
    expect((await data(who.admin!)).totals.expected).toBe("2060.00");
  });

  it("cada consultora com acesso próprio só enxerga as suas vendas, nas três consultas", async () => {
    for (const [session, sale, expected] of [[own1, sales.E!, "50.00"], [own2, sales.F!, "70.00"]] as const) {
      const report = await data(session);
      expect(report.totals).toMatchObject({ expected, installments: 1 });
      expect(report.by_consultant.map((r: any) => r.consultant_id)).toEqual([session.id]);
      expect((await session.get("/api/closing/sales?due_month=3&due_year=2026")).body.data.map((r: any) => r.sale_id)).toEqual([sale]);
      expect((await session.get("/api/closing/occurrences?due_month=3&due_year=2026")).body.total).toBe(1);
      // Pedir a venda de outra pessoa pelo filtro não abre nada.
      const foreign = sale === sales.E ? sales.F : sales.E;
      expect((await session.get(`/api/closing/occurrences?due_month=3&due_year=2026&sale_id=${foreign}`)).body.total).toBe(0);
      expect((await session.get(`/api/closing/sales?due_month=3&due_year=2026&busca=Venda%20A`)).body.total).toBe(0);
    }
  });

  it("sem permissão de comissões não há fechamento: consultores e marketing recebem recusa nas três rotas", async () => {
    for (const key of ["ana", "mara"]) {
      for (const url of ["/api/closing?due_month=3&due_year=2026", "/api/closing/sales?due_month=3&due_year=2026", "/api/closing/occurrences?due_month=3&due_year=2026"]) {
        expect(await who[key]!.get(url), `${key} ${url}`).toMatchObject({ status: 403 });
      }
    }
  });

  it("o gerente não lê o que está fora da equipe nem pelo filtro de consultor, operadora ou venda", async () => {
    const outside = await data(who.lia!, 3, 2026, `&consultant_id=${s.id.duda}`);
    expect(outside.empty).toBe(true);
    expect((await who.lia!.get(`/api/closing/occurrences?due_month=3&due_year=2026&sale_id=${sales.D}`)).body.total).toBe(0);
  });
});

describe("G38 · caixa e só leitura", () => {
  it("o caixa do mês é um bloco à parte, pela data da baixa, e não entra no previsto nem no recebido da competência", async () => {
    const march = (await data(who.admin!)).cash;
    expect(march).toMatchObject({ total: "580.00", this_competence: "520.00", earlier_competences: "60.00", later_competences: "0.00", installments: 5 });
    const april = await data(who.admin!, 4, 2026);
    expect(april.cash).toMatchObject({ total: "120.00", this_competence: "0.00", earlier_competences: "120.00" });
    expect(april.empty).toBe(true);
    expect(april.totals.received).toBe("0.00");
  });

  it("gerar o relatório, as listas e a exportação não muda nenhum registro financeiro", async () => {
    const fingerprint = async () => {
      const hash = createHash("sha256");
      for (const table of ["commission_installments", "sales", "financial_operations", "settings"]) {
        hash.update(JSON.stringify(await t.owner.query(`select x::text as r from green.${table} x order by x::text`)));
      }
      return hash.digest("hex");
    };
    const before = await fingerprint();
    for (const session of [who.admin!, who.lia!, who.bia!]) {
      await closing(session);
      await session.get("/api/closing/sales?due_month=3&due_year=2026");
      await session.get("/api/closing/occurrences?due_month=3&due_year=2026&kind=duplicada");
    }
    expect(await fingerprint()).toBe(before);
  });

  it("quando alguém corrige pelas operações de sempre, o relatório acompanha", async () => {
    const before = kinds(await data(who.admin!)).duplicada;
    expect(before[0]).toBe(3);
    const version = (await t.owner.one("select version from green.commission_installments where id=$1", [ids.B7]))!.version;
    const res = await who.admin!.post(`/api/commissions/${ids.B7}/cancel`, { operation_key: "g38-cancelar-copia", version });
    expect(res.status).toBe(200);
    const after = await data(who.admin!);
    expect(kinds(after).duplicada).toEqual([2, "400.00", 2]);
    expect(after.reconciliation.matches).toBe(true);
    expect(after.totals.expected).toBe("1860.00");
  });
});
