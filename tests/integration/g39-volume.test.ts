/** G39 · listas paginadas no banco: limites, ordem estável, busca, exportação registrada e funil por coluna. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, PASSWORD, type Session, type TestApp } from "../support/app";
import { seedScenario, type Scenario } from "../support/cenario";

let t: TestApp;
let s: Scenario;
const who: Record<string, Session> = {};
let novo = 0;

beforeAll(async () => {
  t = await createTestApp();
  s = await seedScenario(t.owner, PASSWORD);
  for (const key of ["admin", "lia", "ana", "caio", "mara"]) who[key] = await t.signIn(`${key}@example.test`);
  novo = (await t.owner.one("select id from green.lead_statuses where title='Novo'"))!.id as number;
  // 60 oportunidades e 60 tarefas da Ana; as tarefas empatam no vencimento para provar o desempate.
  await t.owner.query(
    `with c as (insert into green.clients (name) select 'Volume ' || lpad(n::text, 3, '0') from generate_series(1, 60) n returning id)
     insert into green.leads (client_id, owner_id, team_id, status_id) select id, $1, $2, $3 from c order by id`,
    [s.id.ana, s.team.Norte, novo],
  );
  await t.owner.query(
    `insert into green.tasks (title, due_date, responsible_id, status, priority)
     select 'Ligação ' || lpad(n::text, 3, '0'), '2030-01-10 09:00', $1, 'aberta', 'media' from generate_series(1, 60) n`,
    [s.id.ana],
  );
});
afterAll(async () => t.close());

const get = async (key: string, url: string) => {
  const response = await who[key]!.get(url);
  expect([url, response.status]).toEqual([url, 200]);
  return response.body;
};
const walk = async (key: string, url: string, size: number) => {
  const ids: number[] = [];
  const first = await get(key, `${url}tamanho=${size}&pagina=1`);
  for (let page = 1; page <= Math.ceil(first.total / size); page++) ids.push(...(await get(key, `${url}tamanho=${size}&pagina=${page}`)).data.map((r: any) => r.id));
  return { ids, total: first.total as number };
};

describe("G39 · página, ordem e busca no banco", () => {
  it("devolve 25 por padrão, no máximo 100, e uma página além do fim volta para a última", async () => {
    const first = await get("ana", "/api/tasks");
    expect([first.data.length, first.total, first.page, first.page_size]).toEqual([25, 60, 1, 25]);
    expect((await get("ana", "/api/tasks?tamanho=9999")).page_size).toBe(100);
    const beyond = await get("ana", "/api/tasks?pagina=999");
    expect([beyond.page, beyond.data.length]).toEqual([3, 10]);
    const none = await get("ana", "/api/tasks?busca=nada-disso");
    expect([none.page, none.total, none.data]).toEqual([1, 0, []]);
  });

  it("percorre tudo sem repetir nem pular, mesmo com a coluna ordenada empatada", async () => {
    for (const order of ["", "ordem=due_date&dir=asc&", "ordem=priority&dir=desc&"]) {
      const { ids, total } = await walk("ana", `/api/tasks?${order}`, 10);
      expect([order, ids.length, new Set(ids).size]).toEqual([order, total, total]);
    }
  });

  it("ordena pela coluna pedida, busca sem acento e ignora coluna desconhecida", async () => {
    const titles = async (query: string) => (await get("ana", `/api/tasks?tamanho=10&${query}`)).data.map((r: any) => r.title);
    expect((await titles("ordem=title&dir=asc"))[0]).toBe("Ligação 001");
    expect((await titles("ordem=title&dir=desc"))[0]).toBe("Ligação 060");
    expect(await titles("busca=ligacao 042")).toEqual(["Ligação 042"]);
    expect(await titles("busca=10/01/2030")).toHaveLength(10);
    expect(await titles("ordem=title;drop table green.tasks")).toHaveLength(10);
  });

  it("a busca de leads ignora acento no nome, acha por código e telefone e trata curinga como texto", async () => {
    const total = async (term: string) => (await get("admin", `/api/leads?search=${encodeURIComponent(term)}`)).total;
    expect(await total("familia souza")).toBe(1);
    expect(await total("volume 007")).toBe(1);
    expect(await total("(11) 98000-0002")).toBe(1);
    expect(await total("oficina@EXAMPLE")).toBe(1);
    expect([await total("%"), await total("_olume"), await total("\\")]).toEqual([0, 0, 0]);
  });

  it("o total respeita o alcance: o colega não conta nem encontra", async () => {
    expect((await get("caio", "/api/tasks")).total).toBe(0);
    expect((await get("caio", "/api/tasks?busca=Ligação")).total).toBe(0);
  });

  it("a busca não alcança contato oculto da Meta", async () => {
    expect((await get("lia", "/api/meta/leads?busca=11980000009")).total).toBe(1);
    const hidden = await get("mara", "/api/meta/leads?busca=11980000009");
    expect([hidden.total, hidden.data]).toEqual([0, []]);
    expect((await get("mara", "/api/meta/leads")).data[0].phone_normalized).toBeNull();
  });

  it("nas listas que contam e paginam de uma vez, o total e a página além do fim continuam certos", async () => {
    for (const url of ["/api/data-quality?busca=Volume 007&", "/api/renewals?"]) {
      const first = await get("admin", `${url}tamanho=10`);
      const last = await get("admin", `${url}tamanho=10&pagina=999`);
      expect([url, first.total > 0, last.total, last.page]).toEqual([url, true, first.total, Math.ceil(first.total / 10)]);
      expect(last.data).toHaveLength(first.total - (last.page - 1) * 10);
      expect(first.data[0]).not.toHaveProperty("list_total");
    }
    expect(await get("admin", "/api/data-quality?busca=nada-disso")).toMatchObject({ total: 0, page: 1, data: [] });
  });

  it("os totais de dados pendentes contam o conjunto inteiro, não a página", async () => {
    const page = await get("ana", "/api/data-quality?tamanho=10");
    expect(page.data).toHaveLength(10);
    const { clients, leads, sales, commissions } = page.summary;
    expect(clients + leads + sales + commissions).toBe(page.total);
    expect(leads).toBeGreaterThan(60);
  });
});

describe("G39/G17 · exportação pelo servidor", () => {
  const exportAudits = async () => (await t.owner.query("select entity_type, user_id, new_data from green.audit_logs where action='list_exported' order by id"));

  it("exige a permissão em todas as listas", async () => {
    for (const url of ["/api/tasks", "/api/quotes", "/api/sales", "/api/renewals", "/api/data-quality"]) {
      const response = await who.ana!.get(`${url}?exportar=1`);
      expect([url, response.status, response.body.message]).toEqual([url, 403, "Sem permissão para exportar."]);
    }
    expect((await who.mara!.get("/api/meta/leads?exportar=1")).status).toBe(403);
    expect(await exportAudits()).toEqual([]);
  });

  it("leva o conjunto inteiro, na ordem da tela, e registra quem levou sem guardar o que foi buscado", async () => {
    const all = await get("lia", "/api/tasks?exportar=1&ordem=title&dir=desc&busca=Ligação&pagina=2&tamanho=10");
    expect(all.data).toHaveLength(60);
    expect(all.data[0].title).toBe("Ligação 060");
    const [entry] = await exportAudits();
    expect([entry!.entity_type, entry!.user_id]).toEqual(["task", s.id.lia]);
    expect(JSON.parse(entry!.new_data)).toEqual({ total: 60, filtros: ["busca"] });
  });

  it("a seleção da lista de clientes estreita o recorte e não o amplia", async () => {
    // A oportunidade de outra equipe é ignorada, mesmo pedida pelo número.
    const rows = (await get("lia", `/api/leads/export?ids=${s.lead.souza},${s.lead.horizonte},abc`)).data;
    expect(rows.map((r: any) => r.id)).toEqual([s.lead.souza]);
    expect((await get("lia", "/api/leads/export?ids=")).data).toEqual([]);
  });

  it("recusa mais de 10 mil linhas em vez de cortar em silêncio", async () => {
    await t.owner.query("insert into green.tasks (title, responsible_id, status, priority) select 'Massa ' || n, $1, 'aberta', 'baixa' from generate_series(1, 10001) n", [s.id.caio]);
    const response = await who.lia!.get("/api/tasks?exportar=1");
    expect(response.status).toBe(422);
    expect((await exportAudits())).toHaveLength(1);
  });
});

describe("G39 · funil por coluna", () => {
  const column = async (key: string) => (await get(key, "/api/kanban")).columns.find((c: any) => c.id === novo);

  it("traz 15 cartões e o total; a coluna sozinha traz mais sem embaralhar", async () => {
    const first = await column("ana");
    expect(first.leads).toHaveLength(15);
    expect(first.total).toBeGreaterThanOrEqual(60);
    const more = await get("ana", `/api/kanban?status_id=${novo}&limite=30`);
    expect(more.leads).toHaveLength(30);
    expect(more.leads.slice(0, 15).map((l: any) => l.id)).toEqual(first.leads.map((l: any) => l.id));
    expect((await get("ana", `/api/kanban?status_id=${novo}&limite=100000`)).leads).toHaveLength(first.total);
  });

  it("a busca vale para as colunas e para o carregar mais, dentro do alcance", async () => {
    const found = (await get("ana", "/api/kanban?search=Volume 007")).columns.flatMap((c: any) => c.leads);
    expect(found.map((l: any) => l.client_name)).toEqual(["Volume 007"]);
    expect((await get("ana", `/api/kanban?status_id=${novo}&limite=30&search=Volume 007`)).total).toBe(1);
    expect((await get("caio", "/api/kanban?search=Volume 007")).columns.flatMap((c: any) => c.leads)).toEqual([]);
  });

  it("as buscas do formulário de venda param em 30", async () => {
    expect(await get("ana", "/api/sales/search-leads?q=")).toHaveLength(30);
    expect(await get("admin", "/api/sales/search-clients?q=")).toHaveLength(30);
  });
});
