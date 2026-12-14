import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type Session, type TestApp } from "../support/app";

let t: TestApp;
let admin: Session;
let amil: number;
let bradesco: number;
beforeAll(async () => {
  t = await createTestApp();
  admin = await t.admin();
  const lookups = (await admin.get("/api/lookups")).body;
  amil = lookups.operators.find((o: any) => o.name === "AMIL").id;
  bradesco = lookups.operators.find((o: any) => o.name === "BRADESCO").id;
});
afterAll(async () => t.close());

const newLead = async (name: string, extra: Record<string, unknown> = {}) =>
  (await admin.post("/api/leads", { name, ...extra })).body.id as number;
const record = async (leadId: number) => (await admin.get(`/api/leads/${leadId}`)).body;

describe("J05 · cotação, aceite e conversão", () => {
  let leadId = 0;
  let quoteId = 0;
  let second = 0;

  it("cria cotação com duas opções e calcula a diferença sobre o valor pago", async () => {
    leadId = await newLead("Cliente Cotação", { phone: "11 97777-0001", current_paid_value: "1000,00" });
    const quote = await admin.post("/api/quotes", { lead_id: leadId, operator_id: amil, plan_name: "Plano A", monthly_value: "900,00", coparticipation: "1" });
    expect(quote.status).toBe(200);
    quoteId = quote.body.id;
    second = (await admin.post("/api/quote-options", { quote_id: quoteId, operator_id: bradesco, plan_name: "Plano B", monthly_value: "1.150,00" })).body.id;

    const view = (await admin.get(`/api/quotes/${quoteId}`)).body;
    expect(view.quote).toMatchObject({ quote_code: expect.stringMatching(/^QUOTE-\d{4}-\d{6}$/), status: "Rascunho", client_name: "Cliente Cotação" });
    expect(view.options.map((o: any) => [o.plan_name, o.economy_amount, o.economy_percent, o.coparticipation])).toEqual([
      ["Plano A", "100.00", "10.00", true],
      ["Plano B", "-150.00", "-15.00", false],
    ]);
  });

  it("não converte antes do aceite", async () => {
    const res = await admin.post(`/api/quotes/${quoteId}/convert`);
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Aceite a cotacao antes de converter em venda.");
  });

  it("seleciona a segunda, envia e aceita: lead vai para Negociação com interação", async () => {
    expect((await admin.post(`/api/quote-options/${second}/select`)).status).toBe(200);
    await admin.post(`/api/quotes/${quoteId}/send`);
    expect((await admin.get(`/api/quotes/${quoteId}`)).body.quote.status).toBe("Enviada");
    expect((await admin.post(`/api/quotes/${quoteId}/accept`)).status).toBe(200);
    const view = (await admin.get(`/api/quotes/${quoteId}`)).body;
    expect(view.quote).toMatchObject({ status: "Aceita", selected_option_id: second, selected_plan_name: "Plano B" });
    const ficha = await record(leadId);
    // A semente do legado não cria "Proposta aceita"; o PHP cai em Negociação.
    expect(ficha.lead.status_title).toBe("Negociação");
    expect(ficha.interactions.map((i: any) => i.subject)).toContain("Cotação aceita");
    expect(ficha.sales).toEqual([]);
  });

  it("usa o status Proposta aceita quando a equipe o cadastrou; sem opção escolhida vale a primeira", async () => {
    await admin.post("/api/settings/statuses", { title: "Proposta aceita", sort: 10 });
    const other = await newLead("Segunda Cotação");
    const id = (await admin.post("/api/quotes", { lead_id: other, operator_id: amil, monthly_value: "500" })).body.id;
    expect((await admin.post(`/api/quotes/${id}/accept`)).status).toBe(200);
    expect((await record(other)).lead.status_title).toBe("Proposta aceita");
  });

  it("converte a opção selecionada uma única vez, mesmo com duplo clique", async () => {
    const results = await Promise.all([admin.post(`/api/quotes/${quoteId}/convert`), admin.post(`/api/quotes/${quoteId}/convert`)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const ficha = await record(leadId);
    expect(ficha.sales).toHaveLength(1);
    expect(ficha.sales[0]).toMatchObject({
      quote_id: quoteId, quote_option_id: second, operator_id: bradesco, plan_name: "Plano B", sale_value: "1150.00",
      status: "Vendida", implantation_status: "pendente", implantation_checklist_total: 9, implantation_checklist_completed: 0,
    });
    expect(ficha.lead.status_title).toBe("Vendido");
  });
});

describe("J05 · venda direta e checklist", () => {
  it("valida antes de gravar e não deixa cliente rápido órfão", async () => {
    const count = async () => Number((await t.owner.one("select count(*) as n from green.clients"))!.n);
    const before = await count();
    const res = await admin.post("/api/sales", { quick_client_name: "Órfão", sale_date: "10/12/2026", sale_value: "0", operator_id: amil });
    expect(res.body.message).toBe("Valor da venda deve ser maior que zero.");
    expect(await count()).toBe(before);
    expect((await admin.post("/api/sales", { sale_date: "10/12/2026", sale_value: "10", operator_id: amil })).body.message).toBe(
      "Informe um cliente existente ou crie um cliente rapido.",
    );
    const base = { quick_client_name: "Datas", sale_date: "10/12/2026", sale_value: "10", operator_id: amil };
    // D-071: implantação não se declara no formulário.
    expect((await admin.post("/api/sales", { ...base, implantation_status: "implantada" })).body.message).toBe("A implantação é concluída pelo checklist da venda.");
    expect((await admin.post("/api/sales", { ...base, implantation_date: "09/12/2026" })).body.message).toBe("A data de implantacao nao pode ser anterior a data da venda.");
    expect((await admin.post("/api/sales", { ...base, fidelity_until: "10/12/2026" })).body.message).toBe("A fidelidade deve ser posterior a data da venda.");
  });

  it("converte a partir do lead com os dados herdados", async () => {
    const leadId = await newLead("Herdado", { current_operator_id: amil, current_plan_name: "Ouro", current_paid_value: "700", proposed_value: "650" });
    const form = (await admin.get(`/api/sales/form?lead_id=${leadId}`)).body;
    expect(form.sale).toMatchObject({ lead_id: leadId, operator_id: amil, plan_name: "Ouro", sale_value: "650.00", status: "Vendida", implantation_status: "pendente" });
    expect(form.client.name).toBe("Herdado");
    const search = await admin.post("/api/sales/search-leads", { q: "herd" });
    expect(search.body[0]).toMatchObject({ id: leadId, current_operator: "AMIL", proposed_value: "650.00" });
    expect((await admin.get("/api/sales/search-clients?q=herdado")).body[0].text).toContain("Herdado");
  });

  it("cria venda direta com cliente rápido, registra notas manuais e sincroniza o checklist", async () => {
    const leadId = await newLead("Venda Direta", { phone: "(21) 96666-5555" });
    const res = await admin.post("/api/sales", {
      lead_id: leadId, quick_client_name: "Outro Nome", quick_client_phone: "21966665555", sale_date: "2026-12-01", sale_value: "R$ 1.234,56",
      operator_id: amil, plan_name: "Livre", notes: "Obs", bonus_amount: "50,00", implantation_status: "pendente",
    });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Venda salva com sucesso.");
    const ficha = await record(leadId);
    const sale = ficha.sales[0];
    expect(sale).toMatchObject({ sale_value: "1234.56", notes: "Obs\n\nBonus informado: 50,00", sale_code: expect.stringMatching(/^SALE-\d{4}-\d{6}$/) });
    // G21: o nome digitado é respeitado. Telefone igual com outro nome é outro cadastro, e vai para a triagem.
    expect(sale.client_id).not.toBe(ficha.lead.client_id);
    const reviews = (await admin.get("/api/duplicates?tamanho=100")).body.data;
    expect(reviews).toContainEqual(expect.objectContaining({ kind: "cliente", origin: "venda", name: "Outro Nome", lead_id: leadId }));
    expect(ficha.lead.status_title).toBe("Vendido");
    expect(ficha.interactions.map((i: any) => i.subject)).toContain("Venda criada");

    const list = (await admin.get(`/api/sales/${sale.id}/checklist`)).body;
    expect(list.items.map((i: any) => i.item_key)).toEqual([
      "documentos_recebidos", "proposta_preenchida", "proposta_assinada", "boleto_enviado", "pagamento_confirmado",
      "protocolo_operadora", "implantacao_solicitada", "implantacao_concluida", "carteirinha_enviada",
    ]);
    const item = (key: string) => list.items.find((i: any) => i.item_key === key).id;
    const current = async () => (await admin.get(`/api/sales/form?id=${sale.id}`)).body.sale;

    const first = await admin.post(`/api/checklist/${item("documentos_recebidos")}`, { status: "concluido", notes: "ok" });
    expect(first.body.progress).toEqual({ completed: 1, total: 9 });
    expect(await current()).toMatchObject({ implantation_status: "em_andamento", status: "Vendida" });

    // D-071: o último item sozinho não conclui; os demais obrigatórios também precisam estar resolvidos.
    const alone = await admin.post(`/api/checklist/${item("implantacao_concluida")}`, { status: "concluido" });
    expect(alone.body.message).toContain("faltam: Proposta preenchida");
    expect(await current()).toMatchObject({ status: "Vendida", implantation_status: "em_andamento" });
    for (const key of ["proposta_preenchida", "proposta_assinada", "pagamento_confirmado", "protocolo_operadora", "implantacao_solicitada"]) {
      await admin.post(`/api/checklist/${item(key)}`, { status: "concluido" });
    }
    await admin.post(`/api/checklist/${item("boleto_enviado")}`, { status: "nao_aplica" });
    expect(await current()).toMatchObject({ status: "Implantada", implantation_status: "implantada", implantation_date: expect.any(String) });

    // D-071: voltar atrás é um comando com justificativa.
    expect((await admin.post(`/api/checklist/${item("implantacao_concluida")}`, { status: "pendente" })).status).toBe(409);
    expect((await admin.post(`/api/sales/${sale.id}/reopen-implantation`, {})).status).toBe(422);
    expect((await admin.post(`/api/sales/${sale.id}/reopen-implantation`, { reason: "Operadora devolveu a proposta." })).status).toBe(200);
    expect(await current()).toMatchObject({ status: "Implantacao pendente", implantation_status: "em_andamento", implantation_date: null });

    const reloaded = (await admin.get(`/api/sales/${sale.id}/checklist`)).body;
    expect(reloaded.items[0]).toMatchObject({ status: "concluido", notes: "ok", completed_by_name: "admin" });
    expect((await admin.post(`/api/checklist/${item("boleto_enviado")}`, { status: "feito" })).body.message).toBe("Status de implantação inválido.");

    expect((await admin.post(`/api/sales/${sale.id}/cancel`)).status).toBe(200);
    await admin.post(`/api/checklist/${item("implantacao_concluida")}`, { status: "concluido" });
    expect(await current()).toMatchObject({ status: "Cancelada", implantation_status: "cancelada" });
  });
});
