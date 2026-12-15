/**
 * G45 · o script de entrega controlada (scripts/meta-evento-teste.ts), contra a API local e uma Graph simulada. Prova o que o
 * roteiro de homologação vai usar: a entrega repetida do mesmo evento guarda um evento só, e o script recusa endereço de
 * produção, endereço sem confirmação, segredo errado e HTTP fora da própria máquina.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { meta, metaEnv } from "@green/db";
import { deliver, eventBody, refuseTarget, signature } from "../../scripts/meta-evento-teste";
import { createTestApp, type TestApp } from "../support/app";
import { fakeLead, GRAPH_TOKEN, PAGE_ID, startGraph } from "../support/graph";

const SECRET = "segredo-artificial-do-app";
let graph: Awaited<ReturnType<typeof startGraph>>;
let t: TestApp;
let base: string;
let envVars: Record<string, string>;

beforeAll(async () => {
  graph = await startGraph();
  envVars = { META_APP_SECRET: SECRET, META_WEBHOOK_VERIFY_TOKEN: "verificacao-artificial", META_PAGE_ID: PAGE_ID, META_PAGE_ACCESS_TOKEN: GRAPH_TOKEN, META_GRAPH_BASE_URL: graph.url };
  t = await createTestApp(envVars);
  await t.app.listen({ port: 0, host: "127.0.0.1" });
  base = `http://127.0.0.1:${(t.app.server.address() as { port: number }).port}/green_meta_leads/webhook`;
});
afterAll(async () => {
  await t.close();
  await graph.close();
});

const events = (leadgenId: string) => t.owner.query("select status from green.meta_webhook_events where leadgen_id=$1", [leadgenId]);

describe("G45 · entrega controlada de evento", () => {
  it("uma entrega e uma repetição do mesmo evento: um evento na fila e um lead depois de processar", async () => {
    graph.leads.set("700001", fakeLead("700001", { full_name: "Lead de Teste da Meta", phone_number: "11 96666-0001" }));
    const attempts = await deliver({ url: base, secret: SECRET, pageId: PAGE_ID, leadgenId: "700001", formId: "55", repetitions: 2 });
    expect(attempts.map((attempt) => attempt.status)).toEqual([200, 200]);
    expect(await events("700001")).toHaveLength(1);

    await meta.processBatch(t.workerDb, metaEnv(envVars), 10);
    expect(await events("700001")).toEqual([{ status: "completed" }]);
    expect((await t.owner.one("select count(*)::int as n from green.leads where source_lead_id = '700001'"))!.n).toBe(1);

    // Uma terceira entrega, depois de concluído, também não cria outro lead.
    await deliver({ url: base, secret: SECRET, pageId: PAGE_ID, leadgenId: "700001", repetitions: 1 });
    await meta.processBatch(t.workerDb, metaEnv(envVars), 10);
    expect((await t.owner.one("select count(*)::int as n from green.leads where source_lead_id = '700001'"))!.n).toBe(1);
  });

  it("com o segredo errado a API recusa (403) e nada entra na fila", async () => {
    const attempts = await deliver({ url: base, secret: "outro-segredo", pageId: PAGE_ID, leadgenId: "700002", repetitions: 1 });
    expect(attempts.map((attempt) => attempt.status)).toEqual([403]);
    expect(await events("700002")).toEqual([]);
  });

  it("assina o corpo exato que envia, com o formato da Meta", () => {
    const body = eventBody({ pageId: "1", leadgenId: "2", formId: "3" });
    expect(JSON.parse(body)).toEqual({ object: "page", entry: [{ id: "1", changes: [{ field: "leadgen", value: { leadgen_id: "2", page_id: "1", form_id: "3" } }] }] });
    expect(signature("s", body)).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(signature("s", body)).not.toBe(signature("s", `${body} `));
  });
});

describe("G45 · travas do script", () => {
  const ok = "https://homologacao.exemplo/green_meta_leads/webhook";
  it("só entrega com a confirmação explícita", () => {
    expect(refuseTarget(ok, { confirmed: false })).toContain("--confirmo-homologacao");
    expect(refuseTarget(ok, { confirmed: true })).toBeNull();
  });

  it("recusa endereço de produção, com ou sem porta", () => {
    expect(refuseTarget("https://app.green.exemplo/green_meta_leads/webhook", { confirmed: true, productionHosts: "app.green.exemplo, outro.exemplo" })).toContain("não entrega eventos à produção");
    expect(refuseTarget("https://APP.GREEN.EXEMPLO/green_meta_leads/webhook", { confirmed: true, productionHosts: "app.green.exemplo" })).toContain("produção");
    expect(refuseTarget("https://app.green.exemplo:8443/green_meta_leads/webhook", { confirmed: true, productionHosts: "app.green.exemplo:8443" })).toContain("produção");
  });

  it("recusa http fora da máquina, credencial no endereço, caminho errado e endereço inválido", () => {
    expect(refuseTarget("http://homologacao.exemplo/green_meta_leads/webhook", { confirmed: true })).toContain("https");
    expect(refuseTarget("http://127.0.0.1:3000/green_meta_leads/webhook", { confirmed: true })).toBeNull();
    expect(refuseTarget("https://usuario:senha@homologacao.exemplo/green_meta_leads/webhook", { confirmed: true })).toContain("usuário ou senha");
    expect(refuseTarget("https://homologacao.exemplo/api/leads", { confirmed: true })).toContain("/green_meta_leads/webhook");
    expect(refuseTarget("não é endereço", { confirmed: true })).toBe("Endereço inválido.");
  });
});
