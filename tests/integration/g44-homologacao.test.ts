/**
 * G44 · os dois scripts de apoio à homologação, ensaiados aqui contra um banco e uma API descartáveis:
 *  - homologacao-cenario: grava os dados artificiais só em banco vazio, com confirmação, e nunca num endereço de produção;
 *  - homologacao-acesso: a prova de acesso cruzado (só leitura) enxerga o isolamento certo e acusa o errado.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkAccess } from "../../scripts/homologacao-acesso";
import { businessData, refuseSeed, seedHomologation } from "../../scripts/homologacao-cenario";
import { createTestApp, createTestDatabase, PASSWORD, type Session, type TestApp } from "../support/app";
import { seedScenario, type Scenario } from "../support/cenario";

describe("G44 · cenário artificial para homologação", () => {
  const url = "postgres://dono:senha@homologacao-db.exemplo:5432/postgres";
  it("só grava com confirmação, com a conexão informada e fora da produção", () => {
    expect(refuseSeed(url, { confirmed: false })).toContain("--confirmo-homologacao");
    expect(refuseSeed(undefined, { confirmed: true })).toContain("MIGRATION_DATABASE_URL");
    expect(refuseSeed("não é url", { confirmed: true })).toContain("inválida");
    expect(refuseSeed(url, { confirmed: true })).toBeNull();
    expect(refuseSeed(url, { confirmed: true, productionHosts: "outro.exemplo, HOMOLOGACAO-DB.exemplo" })).toContain("não grava dados de demonstração na produção");
  });

  it("em banco vazio grava o cenário e devolve as contas a criar; em banco com dado, recusa e não toca em nada", async () => {
    const database = await createTestDatabase();
    try {
      expect(await businessData(database.owner)).toEqual([]);
      const accounts = await seedHomologation(database.owner);
      expect(accounts.map((account) => account.email)).toContain("ana@example.test");
      expect(accounts.map((account) => account.email)).not.toContain("dani@example.test");
      expect(accounts).toHaveLength(11);
      expect((await database.owner.one("select count(*)::int as n from green.profiles"))!.n).toBe(12);
      expect((await database.owner.one("select count(*)::int as n from green.sales"))!.n).toBe(1);

      const before = (await database.owner.one("select (select count(*)::int from green.leads) as l, (select count(*)::int from green.audit_logs) as a"))!;
      await expect(seedHomologation(database.owner)).rejects.toThrow(/já tem dados \(clients, leads, sales/);
      expect(await database.owner.one("select (select count(*)::int from green.leads) as l, (select count(*)::int from green.audit_logs) as a")).toEqual(before);
    } finally {
      await database.close();
    }
  });

  it("banco com pessoas e sem dado de negócio também recusa, para não misturar com as contas reais", async () => {
    const database = await createTestDatabase();
    try {
      await database.owner.exec("insert into green.profiles (email, first_name, user_type, status) values ('real@empresa.exemplo', 'Real', 'staff', 'active')");
      await expect(seedHomologation(database.owner)).rejects.toThrow("já tem pessoas cadastradas");
      expect((await database.owner.one("select count(*)::int as n from green.profiles"))!.n).toBe(1);
    } finally {
      await database.close();
    }
  });
});

describe("G44 · prova de acesso cruzado, só leitura", () => {
  let t: TestApp;
  let s: Scenario;
  let base: string;
  const who: Record<string, Session> = {};

  beforeAll(async () => {
    t = await createTestApp();
    s = await seedScenario(t.owner, PASSWORD);
    await t.app.listen({ port: 0, host: "127.0.0.1" });
    base = `http://127.0.0.1:${(t.app.server.address() as { port: number }).port}`;
    for (const key of ["ana", "caio", "lia", "bia", "mara", "admin"]) who[key] = await t.signIn(`${key}@example.test`, s.id[key]);
  });
  afterAll(async () => t.close());

  const tokens = () => ({ ana: who.ana!.token, caio: who.caio!.token, gerente: who.lia!.token, financeiro: who.bia!.token, marketing: who.mara!.token });

  it("com o isolamento certo, tudo OK e nada pendente; só GET foi feito", async () => {
    const before = (await t.owner.one("select (select count(*)::int from green.audit_logs) as a, (select count(*)::int from green.leads) as l"))!;
    const checks = await checkAccess(base, { ...tokens(), revogado: "token.invalido.qualquer" });
    expect(checks.filter((check) => check.result !== "OK")).toEqual([]);
    expect(checks.length).toBeGreaterThanOrEqual(16);
    expect(await t.owner.one("select (select count(*)::int from green.audit_logs) as a, (select count(*)::int from green.leads) as l")).toEqual(before);
  });

  it("depois que o administrador revoga a sessão, o token antigo é recusado e a prova confirma", async () => {
    const duda = await t.signIn("duda@example.test", s.id.duda);
    expect((await duda.get("/api/me")).status).toBe(200);
    expect((await who.admin!.post(`/api/users/${s.id.duda}/revoke`)).status).toBe(200);
    expect([401, 403]).toContain((await duda.get("/api/me")).status);
    const checks = await checkAccess(base, { ana: who.ana!.token, caio: who.caio!.token, revogado: duda.token });
    expect(checks.find((check) => check.name.startsWith("token anterior à revogação"))).toMatchObject({ result: "OK" });
  });

  it("o que não foi informado fica PENDENTE e não vira aprovação", async () => {
    const checks = await checkAccess(base, { ana: who.ana!.token, caio: who.caio!.token });
    expect(checks.filter((check) => check.result === "PENDENTE").map((check) => check.name)).toEqual(expect.arrayContaining([
      expect.stringContaining("o gerente enxerga"), expect.stringContaining("financeiro"), expect.stringContaining("marketing"), expect.stringContaining("revogação"),
    ]));
    expect(checks.some((check) => check.result === "FALHA")).toBe(false);
  });

  it("acusa isolamento quebrado: duas contas que enxergam as mesmas oportunidades, e conta sem alcance que lê carteira", async () => {
    // Ana apresentada como se fosse Caio: as listas são iguais e a prova falha.
    const same = await checkAccess(base, { ana: who.ana!.token, caio: who.ana!.token });
    expect(same.filter((check) => check.result === "FALHA").map((check) => check.name)).toContain("nenhuma oportunidade aparece nas listas dos dois");
    // O gerente apresentado como financeiro e como marketing: lê a carteira, e a prova falha.
    const wide = await checkAccess(base, { ana: who.ana!.token, caio: who.caio!.token, financeiro: who.lia!.token, marketing: who.admin!.token });
    expect(wide.filter((check) => check.result === "FALHA").map((check) => check.name)).toEqual(expect.arrayContaining([
      expect.stringContaining("financeiro abrindo uma oportunidade"), expect.stringContaining("marketing abrindo uma oportunidade"),
    ]));
    // Token sem sessão: 401 em tudo.
    const none = await checkAccess(base, { ana: "x", caio: "y" });
    expect(none.filter((check) => check.result === "FALHA").length).toBeGreaterThanOrEqual(2);
  });
});
