/**
 * G43 · desvio financeiro. Uma sequência fixa de operações (grade, venda, baixa, baixa parcial, excedente, ajuste, bônus,
 * cancelamento e estorno) roda pela API e todo centavo que sai, parcela a parcela e no fechamento de cada mês, é comparado com
 * o arquivo tests/ouro/financeiro.json. Qualquer mudança de valor, data, taxa ou situação aparece como diferença.
 *
 *  - Sempre: o resultado tem de ser igual ao arquivo. Os valores abaixo foram conferidos à mão (comentário em cada venda).
 *  - No CI (GREEN_BASE_REF): se o arquivo mudou em relação à versão publicada, é preciso um registro em
 *    tests/ouro/autorizacoes.json, com quem autorizou e por quê, para o conteúdo exato do arquivo (hash). Mudança de regra
 *    monetária é decisão de negócio, não de quem programa.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type Session, type TestApp } from "../support/app";
import { naAgenda, naParcela } from "../support/financeiro";
import { goldenGate, validAuthorization, type Authorization } from "../support/ouro";

const GOLDEN = "tests/ouro/financeiro.json";
const AUTH = "tests/ouro/autorizacoes.json";
const file = (path: string) => new URL(`../../${path}`, import.meta.url);

let t: TestApp;
let admin: Session;
let operator: number;
let other: number;
const sales: Record<string, number> = {};
let golden: Record<string, unknown>;

const pick = <T extends object>(row: T, keys: string[]) => Object.fromEntries(keys.filter((key) => key in row).map((key) => [key, (row as Record<string, unknown>)[key]]));
const sync = async <T>(work: () => Promise<{ status: number; body: T }>) => {
  const res = await work();
  if (res.status !== 200) throw new Error(`${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};

beforeAll(async () => {
  t = await createTestApp();
  admin = await t.admin();
  const operators = (await admin.get("/api/lookups")).body.operators as { id: number; name: string }[];
  operator = operators.find((o) => o.name === "AMIL")!.id;
  other = operators.find((o) => o.id !== operator)!.id;

  const grade = (await sync(() => admin.post("/api/grades", { name: "Ouro" }))).id as number;
  const version = (await sync(() => admin.post("/api/grade-versions", { grade_id: grade, version_name: "A", valid_from: "2026-01-01" }))).id as number;
  const rule = (op: number, rates: string[]) =>
    sync(() => admin.post("/api/grade-rules", { grade_version_id: version, operator_id: op, installments: rates.map((commission_rate, i) => ({ installment_no: i + 1, installment_label: `${i + 1}ª`, commission_rate, due_offset_months: i })) }));
  await rule(operator, ["1", "1", "0,5", "0,3333"]);
  await rule(other, ["0,8"]);
  const sell = async (key: string, name: string, value: string, date: string, op = operator) => {
    sales[key] = (await sync(() => admin.post("/api/sales", { quick_client_name: name, operator_id: op, sale_value: value, sale_date: date, commission_grade_id: grade }))).id as number;
  };
  // S1: R$ 1.000,00 → 1000,00 / 1000,00 / 500,00 / 333,30 (março a junho). S2: 100,01 → 100,01 / 100,01 / 50,01 / 33,33 (meio centavo para cima).
  // S3: R$ 12.345,67 numa operadora de uma parcela de 80% → 9.876,54 (9.876,536 arredondado). S4: 999,99 → 999,99 / 999,99 / 500,00 / 333,30.
  await sell("S1", "Venda Ouro 1", "1000,00", "2026-03-10");
  await sell("S2", "Venda Ouro 2", "100,01", "2026-03-10");
  await sell("S3", "Venda Ouro 3", "12.345,67", "2026-03-20", other);
  await sell("S4", "Venda Ouro 4", "999,99", "2026-04-15");

  const agenda = async (key: string) => (await admin.get(`/api/commissions?sale_id=${sales[key]}`)).body.data.sort((a: any, b: any) => a.installment_no - b.installment_no) as any[];
  const pay = async (id: number, body: Record<string, unknown>) => sync(() => naParcela(t.owner, id).then((keys) => admin.post(`/api/commissions/${id}/payment`, { ...body, ...keys })));
  const act = async (id: number, action: "cancel" | "reverse", body: Record<string, unknown>) => sync(() => naParcela(t.owner, id).then((keys) => admin.post(`/api/commissions/${id}/${action}`, { ...body, ...keys })));

  // S1: 1ª integral em 12/03; 2ª parcial (300) e depois o resto; 3ª recebida a mais (600 de 500); 4ª cancelada.
  const s1 = await agenda("S1");
  await pay(s1[0].id, { received_amount: "1000,00", paid_at: "2026-03-12T10:00", payment_method: "Pix" });
  await pay(s1[1].id, { received_amount: "300,00", paid_at: "2026-04-10T10:00" });
  await pay(s1[1].id, { received_amount: "700,00", paid_at: "2026-04-20T10:00" });
  await pay(s1[2].id, { received_amount: "600,00", paid_at: "2026-05-11T10:00" });
  await act(s1[3].id, "cancel", {});
  // S2: ajuste de -20,00 e bônus de 40,00 em maio (ajuste à mão), a 1ª recebida e depois estornada.
  const s2 = await agenda("S2");
  await pay(s2[0].id, { received_amount: "100,01", paid_at: "2026-03-15T10:00" });
  await act(s2[0].id, "reverse", { notes: "Cancelamento do cliente" });
  await sync(async () => admin.post("/api/commissions/adjustment", { sale_id: sales.S2, amount: "-20,00", notes: "Desconto combinado", due_month: "5", due_year: "2026", ...(await naAgenda(t.owner, sales.S2!)) }));
  await sync(async () => admin.post("/api/commissions/adjustment", { sale_id: sales.S2, amount: "40,00", notes: "Bônus de campanha", due_month: "5", due_year: "2026", ...(await naAgenda(t.owner, sales.S2!)) }));
  // S3: única parcela, recebida com um centavo a menos (dentro da tolerância) e depois a menos de verdade em S4.
  const s3 = await agenda("S3");
  await pay(s3[0].id, { received_amount: "9876,53", paid_at: "2026-03-25T10:00" });
  const s4 = await agenda("S4");
  await pay(s4[0].id, { received_amount: "500,00", paid_at: "2026-04-20T10:00" });

  const report: Record<string, unknown> = {};
  report.vendas = Object.fromEntries(
    await Promise.all(
      Object.keys(sales).map(async (key) => [
        key,
        (await agenda(key)).map((row) => pick(row, ["installment_no", "installment_label", "commission_type", "due_month", "due_year", "due_date", "commission_rate", "base_amount", "expected_amount", "received_amount", "difference_amount", "status", "paid_at"])),
      ]),
    ),
  );
  report.resumo_por_venda = Object.fromEntries(
    await Promise.all(
      Object.keys(sales).map(async (key) => [
        key,
        pick((await admin.get(`/api/commissions/summary?sale_id=${sales[key]}`)).body.data, ["expected_amount_total", "received_amount_total", "open_amount_total", "difference_amount_total", "installments_count"]),
      ]),
    ),
  );
  const months: Record<string, unknown> = {};
  for (const [year, month] of [[2026, 3], [2026, 4], [2026, 5], [2026, 6]] as const) {
    const closing = (await admin.get(`/api/closing?due_month=${month}&due_year=${year}`)).body.data;
    const summary = (await admin.get(`/api/commissions/summary?due_month=${month}&due_year=${year}`)).body.data;
    months[`${year}-${String(month).padStart(2, "0")}`] = {
      fechamento: pick(closing.totals, ["expected", "received", "applied", "surplus", "balance", "shortfall", "installments"]),
      conciliado: closing.reconciliation.matches,
      resumo: pick(summary, ["expected_amount_total", "received_amount_total", "difference_amount_total"]),
    };
  }
  report.competencias = months;
  golden = report;
});
afterAll(async () => t.close());

const text = () => `${JSON.stringify(golden, null, 2)}\n`;

describe("G43 · autorização de mudança de valor (regras)", () => {
  const before = { vendas: { S1: [{ expected_amount: "100.00" }] } };
  const after = { vendas: { S1: [{ expected_amount: "100.01" }] } };
  const hash = goldenGate(before, after, []).hash;
  const entry = { hash, autorizado_por: "Diretoria financeira", motivo: "Nova regra de arredondamento acordada com a operadora" };

  it("sem mudança, ou na primeira versão, nada é exigido", () => {
    expect(goldenGate(before, JSON.parse(JSON.stringify(before)), [])).toMatchObject({ changed: false, authorized: true });
    expect(goldenGate(undefined, after, [])).toMatchObject({ changed: false, authorized: true });
  });

  it("valor diferente sem autorização bloqueia, e a mensagem traz o hash a autorizar", () => {
    const result = goldenGate(before, after, []);
    expect(result).toMatchObject({ changed: true, authorized: false });
    expect(result.hash).toMatch(/^[0-9a-f]{16}$/);
  });

  it("só vale a autorização completa e para este conteúdo exato", () => {
    expect(goldenGate(before, after, [entry]).authorized).toBe(true);
    expect(goldenGate(before, after, [{ ...entry, hash: "0".repeat(16) }]).authorized).toBe(false);
    expect(goldenGate(before, after, [{ ...entry, autorizado_por: "" }]).authorized).toBe(false);
    expect(goldenGate(before, after, [{ ...entry, motivo: "ok" }]).authorized).toBe(false);
    // Outro valor novo exige nova autorização: a anterior não vale para ele.
    expect(goldenGate(before, { vendas: { S1: [{ expected_amount: "100.02" }] } }, [entry]).authorized).toBe(false);
  });
});

describe("G43 · valores fixos", () => {
  it("as contas conferidas à mão fecham, antes de comparar com o arquivo", () => {
    const rows = golden.vendas as Record<string, Record<string, string>[]>;
    expect(rows.S1!.map((r) => r.expected_amount)).toEqual(["1000.00", "1000.00", "500.00", "333.30"]);
    expect(rows.S2!.slice(0, 4).map((r) => r.expected_amount)).toEqual(["100.01", "100.01", "50.01", "33.33"]);
    expect(rows.S3!.map((r) => r.expected_amount)).toEqual(["9876.54"]);
    expect(rows.S4!.map((r) => r.expected_amount)).toEqual(["999.99", "999.99", "500.00", "333.30"]);
    expect(rows.S1!.map((r) => r.status)).toEqual(["Recebido", "Recebido", "Divergente", "Cancelado"]);
    expect(rows.S2![0]!.status).toBe("Estornado");
    expect(rows.S3![0]!.status).toBe("Recebido");
    expect(rows.S4![0]!.status).toBe("Parcial");
    expect(Object.values(golden.competencias as Record<string, { conciliado: boolean }>).every((month) => month.conciliado)).toBe(true);
  });

  it("é igual ao arquivo tests/ouro/financeiro.json; mudou de propósito: pnpm ouro:atualizar", () => {
    if (process.env.GREEN_OURO_ATUALIZAR) {
      writeFileSync(file(GOLDEN), text());
      return;
    }
    expect(golden).toEqual(JSON.parse(readFileSync(file(GOLDEN), "utf8")));
  });

  it("o arquivo de autorizações é uma lista de {hash, autorizado_por, motivo}", () => {
    const list = JSON.parse(readFileSync(file(AUTH), "utf8")) as Authorization[];
    expect(Array.isArray(list)).toBe(true);
    for (const entry of list) expect(validAuthorization(entry), JSON.stringify(entry)).toBe(true);
  });

  it.runIf(process.env.GREEN_BASE_REF)("a versão publicada (GREEN_BASE_REF) contra esta: valor diferente só com autorização de negócio para este conteúdo", () => {
    const ref = process.env.GREEN_BASE_REF!;
    try {
      execFileSync("git", ["rev-parse", "--verify", `${ref}^{commit}`], { stdio: "pipe" });
    } catch {
      throw new Error(`A referência ${ref} não existe neste clone: sem ela nada é comparado. No CI, busque o histórico (fetch-depth: 0).`);
    }
    let published: string;
    try {
      published = execFileSync("git", ["show", `${ref}:${GOLDEN}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    } catch {
      return; // a versão publicada ainda não tinha o arquivo: esta é a primeira
    }
    const result = goldenGate(JSON.parse(published), golden, JSON.parse(readFileSync(file(AUTH), "utf8")) as Authorization[]);
    expect(result.authorized, `os valores mudaram em relação a ${ref}: registre a autorização de negócio (hash, autorizado_por, motivo) para o hash ${result.hash} em ${AUTH}`).toBe(true);
  });
});
