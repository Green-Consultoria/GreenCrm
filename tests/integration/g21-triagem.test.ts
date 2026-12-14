/** G21: contato comum não funde pessoas; a triagem decide, vendo o mínimo, e nada se repete. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { meta } from "@green/db";
import { createTestApp, PASSWORD, type Session, type TestApp } from "../support/app";
import { seedScenario, type Scenario } from "../support/cenario";
import { fakeLead } from "../support/graph";

let t: TestApp;
let s: Scenario;
const who: Record<string, Session> = {};

beforeAll(async () => {
  t = await createTestApp();
  s = await seedScenario(t.owner, PASSWORD);
  for (const key of ["admin", "lia", "ana", "caio", "bruno", "duda"]) who[key] = await t.signIn(`${key}@example.test`);
  // Os pares que o próprio cenário levanta (Aurora em duas carteiras) não são o assunto aqui.
  await t.owner.query("delete from green.duplicate_reviews");
});
afterAll(async () => t.close());

const FAMILY = "11955550001";
let next = 710000000000000;
const fromMeta = async (name: string, phone: string) => {
  const id = String(++next);
  await meta.processLead(t.workerDb, fakeLead(id, { full_name: name, phone_number: phone }), 0);
  return (await t.owner.one("select l.id, l.client_id, c.name from green.meta_raw_leads r join green.leads l on l.id=r.green_lead_id join green.clients c on c.id=l.client_id where r.facebook_lead_id=$1", [id]))!;
};
const reviews = async (key: string) => (await who[key]!.get("/api/duplicates")).body;
const decide = (key: string, id: number, decision: string) => who[key]!.post(`/api/duplicates/${id}`, { decision });
const clientOf = async (leadId: number) => (await t.owner.one("select client_id from green.leads where id=$1", [leadId]))!.client_id as number;

describe("G21 · família com o mesmo telefone", () => {
  let maria: Record<string, any>;
  let joao: Record<string, any>;

  it("duas pessoas não são fundidas; a suspeita vai para a triagem", async () => {
    maria = await fromMeta("Maria Prado", FAMILY);
    joao = await fromMeta("João Prado", FAMILY);
    expect(joao.client_id).not.toBe(maria.client_id);
    expect([maria.name, joao.name]).toEqual(["Maria Prado", "João Prado"]);
    const body = await reviews("lia");
    expect(body.total).toBe(1);
    expect(body.data[0]).toMatchObject({
      kind: "cliente", matched_on: "telefone", origin: "meta", name: "João Prado", phone: "•••• 0001",
      lead_id: joao.id, other: { name: "Maria Prado", reachable: true, lead_id: maria.id },
    });
  });

  it("quem volta a escrever cai no próprio cadastro e vira pergunta sobre a oportunidade", async () => {
    const again = await fromMeta("Maria Prado", FAMILY);
    expect(again.client_id).toBe(maria.client_id);
    const repeated = (await reviews("lia")).data.filter((r: any) => r.kind === "oportunidade");
    expect(repeated).toHaveLength(1);
    expect(repeated[0]).toMatchObject({ lead_id: again.id, other: { lead_id: maria.id } });

    // Repetida: a nova é arquivada, a tarefa aberta acompanha a que fica e o histórico conta o que houve.
    await who.lia!.post(`/api/leads/${again.id}/tasks`, { title: "Ligar de volta", due_date: "2027-03-01" });
    expect((await decide("lia", repeated[0].id, "repetida")).status).toBe(200);
    expect((await who.lia!.get(`/api/leads/${again.id}`)).status).toBe(404);
    const kept = (await who.lia!.get(`/api/leads/${maria.id}`)).body;
    expect(kept.tasks.map((task: any) => task.title)).toContain("Ligar de volta");
    expect(kept.interactions.map((i: any) => i.subject)).toContain("Entrada repetida");
    expect((await decide("lia", repeated[0].id, "outra_oportunidade")).status).toBe(409);
  });

  it("pessoas diferentes fecha a suspeita e mantém os dois cadastros", async () => {
    const [open] = (await reviews("lia")).data;
    expect((await decide("lia", open.id, "unir")).status).toBe(400);
    expect((await decide("lia", open.id, "repetida")).status).toBe(400);
    expect((await decide("lia", open.id, "pessoas_diferentes")).status).toBe(200);
    expect((await reviews("lia")).total).toBe(0);
    expect(await clientOf(joao.id)).not.toBe(await clientOf(maria.id));
    const log = await t.owner.query("select 1 from green.audit_logs where action='duplicate_decided' and user_id=$1", [s.id.lia]);
    expect(log).toHaveLength(2);
  });
});

describe("G21 · cadastro manual", () => {
  it("nome compatível reaproveita o cadastro sem trocar o nome gravado", async () => {
    const before = await t.owner.one("select c.id, c.name from green.clients c where name='Maria Prado'");
    const res = await who.lia!.post("/api/leads", { name: "Maria", phone: FAMILY });
    const record = (await who.lia!.get(`/api/leads/${res.body.id}`)).body;
    expect(record.client).toMatchObject({ id: before!.id, name: "Maria Prado" });
    const [open] = (await reviews("lia")).data;
    expect(open).toMatchObject({ kind: "oportunidade", origin: "manual", lead_id: res.body.id });
    expect((await decide("lia", open.id, "outra_oportunidade")).status).toBe(200);
  });

  it("repetido fora da carteira: o consultor não descobre nada e o gerente de outra equipe vê o mínimo", async () => {
    // Duda (equipe Sul) digita o telefone de um cliente da Ana (equipe Norte).
    const res = await who.duda!.post("/api/leads", { name: "Contato Sul", phone: "11 98000-0001" });
    expect(res.status).toBe(200);
    expect(JSON.stringify((await who.duda!.get(`/api/leads/${res.body.id}`)).body)).not.toContain("Souza");
    expect((await who.duda!.get("/api/duplicates")).status).toBe(403);

    const body = await reviews("bruno");
    expect(body.total).toBe(1);
    const [review] = body.data;
    expect(review.other).toEqual({
      name: "Família Souza", phone: "•••• 0001", email: null, document: null, reachable: false,
      lead_id: null, lead_code: null, status_title: null, owner_name: null,
    });
    expect(JSON.stringify(body)).not.toMatch(/11980000001|98000-0001|1200|Consultora Ana|Ana Consultora/);
    expect((await decide("bruno", review.id, "mesma_pessoa")).status).toBe(403);
    expect((await t.owner.one("select status from green.duplicate_reviews where id=$1", [review.id]))!.status).toBe("pendente");
    // Quem não alcança a entrada nova não a vê nem a decide.
    expect((await reviews("lia")).data.map((r: any) => r.id)).not.toContain(review.id);
    expect((await decide("lia", review.id, "pessoas_diferentes")).status).toBe(404);
    expect((await who.ana!.post(`/api/duplicates/${review.id}`, { decision: "pessoas_diferentes" })).status).toBe(403);
  });

  it("mesma pessoa: a entrada nova e os contatos passam para o cadastro antigo", async () => {
    const [review] = (await reviews("admin")).data;
    const leadId = review.lead_id as number;
    const gone = await clientOf(leadId);
    await who.admin!.post("/api/contacts", { client_id: gone, name: "Contato Sul", phone: "11 97000-1111", is_primary: 0 });
    expect((await decide("admin", review.id, "mesma_pessoa")).status).toBe(200);
    const kept = await clientOf(leadId);
    expect(kept).toBe(await clientOf(s.lead.souza!));
    expect(await t.owner.one("select deleted from green.clients where id=$1", [gone])).toEqual({ deleted: true });
    const phones = await t.owner.query("select phone_normalized from green.client_contacts where client_id=$1 and not deleted order by 1", [kept]);
    // O telefone já conhecido não se repete; o que era novo acompanha.
    expect(phones.map((p) => p.phone_normalized)).toEqual(["5511970001111", "5511980000001"]);
    // Unidos os cadastros, resta perguntar pela oportunidade.
    expect((await reviews("admin")).data).toMatchObject([{ kind: "oportunidade", lead_id: leadId, other: { lead_id: s.lead.souza } }]);
  });

  it("suspeita aberta por uma venda: unir leva a venda junto, sem mudar valores", async () => {
    await t.owner.query("delete from green.duplicate_reviews");
    const sale = await who.admin!.post("/api/sales", {
      quick_client_name: "Padaria do Zé", quick_client_phone: "11 98000-0005", operator_id: s.operator, sale_value: "500,00", sale_date: "2026-03-10",
    });
    expect(sale.status).toBe(200);
    const [review] = (await reviews("admin")).data;
    expect(review).toMatchObject({ kind: "cliente", origin: "venda", lead_id: null, name: "Padaria do Zé", other: { name: "Padaria Central" } });
    expect((await decide("admin", review.id, "mesma_pessoa")).status).toBe(200);
    const moved = await t.owner.one("select client_id, sale_value from green.sales where id=$1", [sale.body.id]);
    const original = await t.owner.one("select client_id from green.sales where id=$1", [s.sale.direct]);
    expect(moved).toEqual({ client_id: original!.client_id, sale_value: "500.00" });
    const [log] = await t.owner.query("select new_data from green.audit_logs where action='client_merged' and entity_id=$1 order by id desc limit 1", [original!.client_id]);
    expect(JSON.parse(log!.new_data as string).sales).toEqual([sale.body.id]);
  });

  it("documento diferente nunca é unido", async () => {
    await t.owner.query("delete from green.duplicate_reviews");
    const first = await who.admin!.post("/api/leads", { name: "Rita Melo", phone: "11955550002", client_type: "PF", document_number: "529.982.247-25" });
    const second = await who.admin!.post("/api/leads", { name: "Rita Melo", phone: "11955550002", client_type: "PF", document_number: "111.444.777-35" });
    expect(await clientOf(second.body.id)).not.toBe(await clientOf(first.body.id));
    const [review] = (await reviews("admin")).data;
    expect((await decide("admin", review.id, "mesma_pessoa")).status).toBe(409);
  });
});
