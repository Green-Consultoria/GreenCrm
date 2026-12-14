/** G30 (F09): conclusão pelos itens obrigatórios, reabertura justificada, responsável e prazo, sem parcelas para quem não vê. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, PASSWORD, type Session, type TestApp } from "../support/app";
import { seedScenario, type Scenario } from "../support/cenario";

let t: TestApp;
let s: Scenario;
const who: Record<string, Session> = {};

beforeAll(async () => {
  t = await createTestApp();
  s = await seedScenario(t.owner, PASSWORD);
  for (const key of ["admin", "ana", "duda"]) who[key] = await t.signIn(`${key}@example.test`);
});
afterAll(async () => {
  await t.close();
});

const MANDATORY = ["documentos_recebidos", "proposta_preenchida", "proposta_assinada", "boleto_enviado", "pagamento_confirmado", "protocolo_operadora", "implantacao_solicitada", "implantacao_concluida"];

/** Venda direta da Ana, com as parcelas lançadas pelo administrador. */
async function sale(name: string) {
  const made = await who.admin!.post("/api/sales", { quick_client_name: name, sale_date: "2026-03-02", sale_value: "800,00", operator_id: s.operator, consultant_id: s.id.ana });
  expect(made.status).toBe(200);
  const id = made.body.id as number;
  const items = (await who.admin!.get(`/api/sales/${id}/checklist`)).body.items as { id: number; item_key: string }[];
  const item = (key: string) => items.find((i) => i.item_key === key)!.id;
  const mark = (key: string, status = "concluido", extra: Record<string, unknown> = {}, session = who.admin!) => session.post(`/api/checklist/${item(key)}`, { status, ...extra });
  const now = async () => (await who.admin!.get(`/api/sales/${id}`)).body.sale;
  return { id, item, mark, now };
}

describe("G30 · conclusão", () => {
  it("marcar só o último item não basta; concluir o último obrigatório aberto implanta", async () => {
    const v = await sale("Implanta Ordem");
    const alone = await v.mark("implantacao_concluida");
    expect(alone.body.message).toContain("Para concluir a implantação faltam");
    expect(await v.now()).toMatchObject({ status: "Vendida", implantation_status: "em_andamento", implantation_date: null });
    expect(alone.body.missing).toHaveLength(7);

    for (const key of MANDATORY.slice(0, 6)) await v.mark(key);
    expect(await v.now()).toMatchObject({ implantation_status: "em_andamento" });
    const last = await v.mark("implantacao_solicitada");
    expect(last.body.message).toContain("Implantação concluída.");
    // A carteirinha vem depois: aberta, não segura a conclusão.
    expect(await v.now()).toMatchObject({ status: "Implantada", implantation_status: "implantada", implantation_date: expect.any(String) });
  });

  it("«Não se aplica» resolve um item comum, mas não o que declara a conclusão", async () => {
    const v = await sale("Implanta Nao Aplica");
    for (const key of MANDATORY.slice(0, 7)) await v.mark(key, "nao_aplica");
    await v.mark("implantacao_concluida", "nao_aplica");
    expect((await v.now()).status).toBe("Vendida");
    await v.mark("implantacao_concluida");
    expect((await v.now()).status).toBe("Implantada");
  });

  it("o formulário não declara implantação nem desfaz a concluída", async () => {
    const v = await sale("Implanta Formulario");
    const edit = (extra: Record<string, unknown>) => who.admin!.post("/api/sales", { id: v.id, client_id: 0, quick_client_name: "", ...extra });
    const current = await v.now();
    const base = { client_id: current.client_id, operator_id: s.operator, sale_date: "2026-03-02", sale_value: "800,00", consultant_id: s.id.ana };
    expect((await edit({ ...base, status: "Implantada" })).body.message).toBe("A implantação é concluída pelo checklist da venda.");
    expect((await edit({ ...base, implantation_status: "implantada", implantation_date: "2026-03-05" })).status).toBe(400);

    for (const key of MANDATORY) await v.mark(key);
    const done = await v.now();
    // Uma janela aberta antes da conclusão ainda manda os valores antigos: nada volta atrás.
    expect((await edit({ ...base, status: "Vendida", implantation_status: "pendente" })).status).toBe(200);
    expect(await v.now()).toMatchObject({ status: "Implantada", implantation_status: "implantada", implantation_date: done.implantation_date });
  });

  it("cancelamento prevalece, e a venda reativada volta ao que o checklist mostra", async () => {
    const v = await sale("Implanta Cancela");
    for (const key of MANDATORY) await v.mark(key);
    await who.admin!.post(`/api/sales/${v.id}/cancel`);
    await v.mark("carteirinha_enviada");
    expect(await v.now()).toMatchObject({ status: "Cancelada", implantation_status: "cancelada" });
    expect((await who.admin!.post(`/api/sales/${v.id}/reopen-implantation`, { reason: "x" })).status).toBe(409);

    const current = await v.now();
    await who.admin!.post("/api/sales", { id: v.id, client_id: current.client_id, operator_id: s.operator, sale_date: "2026-03-02", sale_value: "800,00", consultant_id: s.id.ana, status: "Vendida" });
    expect(await v.now()).toMatchObject({ status: "Implantada", implantation_status: "implantada" });
  });
});

describe("G30 · reabertura", () => {
  it("exige motivo e guarda a data anterior na venda e no histórico", async () => {
    const v = await sale("Implanta Reabre");
    for (const key of MANDATORY) await v.mark(key);
    const before = (await v.now()).implantation_date;

    const blocked = await v.mark("proposta_assinada", "pendente");
    expect(blocked.status).toBe(409);
    expect(blocked.body.message).toContain("Reabrir implantação");
    const asked = await who.admin!.post(`/api/sales/${v.id}/reopen-implantation`, { reason: "  " });
    expect(asked.status).toBe(422);

    const reopened = await who.admin!.post(`/api/sales/${v.id}/reopen-implantation`, { reason: "Operadora recusou o documento." });
    expect(reopened.status).toBe(200);
    expect(reopened.body.reopenings).toEqual([expect.objectContaining({ reason: "Operadora recusou o documento.", previous_date: before, user_name: expect.any(String) })]);
    expect(reopened.body.items.find((i: any) => i.item_key === "implantacao_concluida")).toMatchObject({ status: "pendente", completed_at: null });
    expect(await v.now()).toMatchObject({ status: "Implantacao pendente", implantation_status: "em_andamento", implantation_date: null });
    // Reaberta, o item volta sem bloqueio; concluir de novo implanta de novo.
    await v.mark("proposta_assinada", "pendente");
    await v.mark("implantacao_concluida");
    expect((await v.now()).status).toBe("Implantacao pendente");
    await v.mark("proposta_assinada");
    expect((await v.now()).status).toBe("Implantada");

    expect((await who.admin!.post(`/api/sales/${(await sale("Nunca Implantada")).id}/reopen-implantation`, { reason: "x" })).status).toBe(409);
  });

  it("a lista de obrigatórios é configurável e não reabre o que já foi concluído", async () => {
    const done = await sale("Regra Antiga");
    for (const key of MANDATORY) await done.mark(key);
    expect((await who.ana!.post("/api/settings/implantation", { items: [] })).status).toBe(403);
    expect((await who.admin!.post("/api/settings/implantation", { items: ["outro"] })).status).toBe(400);
    const saved = await who.admin!.post("/api/settings/implantation", { items: ["documentos_recebidos", "carteirinha_enviada"] });
    expect(saved.body.data).toEqual(["documentos_recebidos", "implantacao_concluida", "carteirinha_enviada"]);

    expect((await done.now()).status).toBe("Implantada");
    const next = await sale("Regra Nova");
    await next.mark("documentos_recebidos");
    await next.mark("implantacao_concluida");
    expect((await next.now()).status).toBe("Vendida");
    await next.mark("carteirinha_enviada");
    expect((await next.now()).status).toBe("Implantada");
    await who.admin!.post("/api/settings/implantation", { items: MANDATORY });
  });
});

describe("G30 · responsável, prazo e alcance", () => {
  it("cada item guarda responsável, prazo e pendência, e a lista mostra a próxima", async () => {
    const v = await sale("Implanta Prazos");
    await v.mark("proposta_assinada", "pendente", { assignee_id: s.id.ana, due_date: "2026-01-10", notes: "Falta assinatura do sócio." });
    const body = (await who.admin!.get(`/api/sales/${v.id}/checklist`)).body;
    expect(body.items.find((i: any) => i.item_key === "proposta_assinada")).toMatchObject({
      assignee_id: s.id.ana, assignee_name: expect.any(String), due_date: "2026-01-10", notes: "Falta assinatura do sócio.", overdue: true, required: true,
    });
    const row = (await who.admin!.get(`/api/sales?id=${v.id}`)).body.data[0];
    expect(row).toMatchObject({ next_item_title: "Proposta assinada", next_item_due: "2026-01-10", next_item_assignee: expect.any(String) });
    expect((await v.mark("boleto_enviado", "pendente", { due_date: "amanhã" })).body.message).toBe("Prazo inválido.");
    expect((await v.mark("boleto_enviado", "pendente", { assignee_id: 999999 })).body.message).toBe("Responsável inválido.");
  });

  it("concluir de novo um item não troca quem concluiu nem quando", async () => {
    const v = await sale("Implanta Autor");
    const first = await v.mark("documentos_recebidos", "concluido", {}, who.ana!);
    const item = (b: any) => b.items.find((i: any) => i.item_key === "documentos_recebidos");
    const again = await v.mark("documentos_recebidos", "concluido", { notes: "Conferido." });
    expect(item(again.body)).toMatchObject({ completed_at: item(first.body).completed_at, completed_by_name: item(first.body).completed_by_name, notes: "Conferido." });
  });

  it("quem não tem acesso financeiro acompanha a implantação sem ver parcelas", async () => {
    const v = await sale("Implanta Sem Financeiro");
    await who.admin!.post("/api/commissions/generate", { sale_id: v.id, schedule: [{ expected_amount: "731.00", due_month: 5, due_year: 2027 }] });
    const record = await who.ana!.get(`/api/sales/${v.id}`);
    expect(record.status).toBe(200);
    expect(record.body.commissions).toEqual([]);
    expect(JSON.stringify(record.body)).not.toContain("731.00");
    expect(record.body.sale).not.toHaveProperty("commission_grade_id");
    expect((await who.ana!.get(`/api/sales/${v.id}/checklist`)).status).toBe(200);
    expect((await who.ana!.get(`/api/sales/${v.id}/commissions`)).status).toBe(403);
    expect((await who.ana!.get("/api/commissions")).status).toBe(403);
    // Outra carteira não mexe na implantação.
    expect((await v.mark("documentos_recebidos", "concluido", {}, who.duda!)).status).toBe(404);
    expect((await who.duda!.post(`/api/sales/${v.id}/reopen-implantation`, { reason: "x" })).status).toBe(404);
  });
});
