/** J12 · base sintética restaurada do zero, conciliada, usada de ponta a ponta e com rollback. */
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase, findSessionUser, meta, metaEnv, migrateLegacy, parseDump, phpUnserialize, decryptCi4, encryptCi4, type LegacyOptions } from "@green/db";
import { buildApp } from "../../apps/api/src/app";
import { loadConfig } from "../../apps/api/src/config";
import { buildLegacySample, SAMPLE_LEGACY_KEY, SAMPLE_SECRET } from "../../scripts/legacy-sample";
import { createTestApp, createTestDatabase, PASSWORD, VAULT_KEY_1, type Session, type TestApp } from "../support/app";
import { fakeLead, GRAPH_TOKEN, PAGE_ID, startGraph } from "../support/graph";

const SECRET = "segredo-artificial-do-app";
const dump = buildLegacySample();
const keys = { legacyKey: SAMPLE_LEGACY_KEY, vaultKeys: `1:${VAULT_KEY_1}` };

let graph: Awaited<ReturnType<typeof startGraph>>;
let t: TestApp;
let admin: Session;
let envVars: Record<string, string>;
let newSaleId: number;

beforeAll(async () => {
  graph = await startGraph();
  envVars = { META_APP_SECRET: SECRET, META_WEBHOOK_VERIFY_TOKEN: "v", META_PAGE_ID: PAGE_ID, META_PAGE_ACCESS_TOKEN: GRAPH_TOKEN, META_GRAPH_BASE_URL: graph.url };
  t = await createTestApp(envVars);
  // O administrador do sistema novo já existe antes da carga, com o mesmo e-mail do antigo.
  admin = await t.login({ email: "admin@legado.example.test", isAdmin: true });
});
afterAll(async () => {
  await t.close();
  await graph.close();
});

const run = (sql = dump, options: LegacyOptions = {}) => migrateLegacy(t.owner, sql, { ...keys, ...options });
const count = async (table: string) => (await t.owner.one(`select count(*) as n from green.${table}`))!.n as number;
const one = (sql: string, params: unknown[] = []) => t.owner.one(sql, params);
const total = (report: Awaited<ReturnType<typeof run>>, field: "lidos" | "gravados" | "atualizados" | "inalterados") =>
  Object.values(report.tabelas).reduce((sum, table) => sum + table[field], 0);

describe("J12 · leitura da exportação", () => {
  it("interpreta INSERT dos dois formatos como dado, sem executar nada", () => {
    const tables = parseDump(
      "-- x\n/*!40101 SET NAMES utf8 */;\nCREATE TABLE `a` (\n `id` int,\n `txt` text,\n PRIMARY KEY (`id`)\n);\nINSERT INTO `a` VALUES (1,'it''s \\'q\\'; DROP TABLE a; --\\n\\\\fim'),(2,NULL);\n" +
        "DROP TABLE `a`;\nINSERT INTO `db`.`b` (`id`, `v`) VALUES\n(1, 0x6f6c61), (2, _binary 'z');\nDELIMITER ;;\nCREATE TRIGGER g BEFORE INSERT ON a FOR EACH ROW BEGIN INSERT INTO a VALUES (9,'gatilho'); END ;;\nDELIMITER ;\n",
    );
    expect(tables.get("a")).toEqual({ columns: ["id", "txt"], rows: [["1", "it's 'q'; DROP TABLE a; --\n\\fim"], ["2", null]] });
    expect(tables.get("b")).toEqual({ columns: ["id", "v"], rows: [["1", "ola"], ["2", "z"]] });
    expect(() => parseDump("INSERT INTO `c` VALUES (1);")).toThrow(/sem lista de colunas/);
    expect(() => parseDump("INSERT INTO `c` (`id`) VALUES ('aberto")).toThrow(/linha 1/);
  });

  it("lê permissões serializadas pelo PHP e a cifra antiga, recusando chave errada", () => {
    expect(phpUnserialize('a:2:{s:14:"green_crm_view";s:1:"1";s:4:"ação";a:1:{i:0;b:1;}}')).toBeNull();
    expect(phpUnserialize('a:2:{s:14:"green_crm_view";s:1:"1";s:6:"ação";a:1:{i:0;b:1;}}')).toEqual({ green_crm_view: "1", ação: { "0": true } });
    const stored = encryptCi4("segredo", "base64:Y2hhdmU=");
    expect(decryptCi4(stored, "base64:Y2hhdmU=")).toBe("segredo");
    expect(decryptCi4(stored, "outra")).toBeNull();
    expect(decryptCi4("Y3VydG8=", "outra")).toBeNull();
  });
});

describe("J12 · carga", () => {
  it("o ensaio faz o caminho inteiro e não grava nada", async () => {
    const report = await run(dump, { dryRun: true });
    expect([report.resultado, report.bloqueios]).toEqual(["ensaio", []]);
    expect(report.somas.every((s) => s.confere)).toBe(true);
    expect([await count("clients"), await count("leads"), await count("sales")]).toEqual([0, 0, 0]);
    expect(await count("lead_statuses")).toBe(13);
  });

  it("sem a chave antiga bloqueia; com a decisão registrada preserva o segredo cifrado", async () => {
    const blocked = await migrateLegacy(t.owner, dump, {});
    expect(blocked.resultado).toBe("bloqueado");
    expect(blocked.bloqueios.join()).toContain("cofre_sem_chave");
    expect(await count("clients")).toBe(0);
    const accepted = await migrateLegacy(t.owner, dump, { dryRun: true, decisions: { cofre_sem_chave: "preservar" } });
    expect([accepted.resultado, accepted.cofre]).toEqual(["ensaio", { com_senha: 1, convertidos: 0, preservados: 1 }]);
  });

  it("órfão e valor financeiro fora da lista bloqueiam até haver decisão", async () => {
    const orphan = await run(buildLegacySample({ orphan: true }));
    expect(orphan.resultado).toBe("bloqueado");
    expect(orphan.bloqueios.join()).toContain("green_interactions id 3 → lead_id 999");
    const decided = await run(buildLegacySample({ orphan: true }), { dryRun: true, decisions: { orfaos: "descartar" } });
    expect([decided.resultado, decided.tabelas.interactions!.orfaos]).toEqual(["ensaio", 1]);

    const strange = dump.replace("'Previsto'", "''");
    expect((await run(strange)).bloqueios.join()).toContain("valores_fora_da_lista");
    expect(await count("clients")).toBe(0);
  });

  it("aplica, concilia contagens e centavos e não leva dado pessoal ao relatório", async () => {
    const report = await run();
    expect([report.resultado, report.bloqueios]).toEqual(["aplicado", []]);
    for (const [name, table] of Object.entries(report.tabelas)) {
      expect([name, table.gravados, table.ignorados, table.orfaos]).toEqual([name, table.lidos, 0, 0]);
    }
    expect(Object.keys(report.tabelas)).toHaveLength(29);
    expect(Object.values(report.tabelas).every((table) => table.lidos > 0)).toBe(true);
    expect(report.somas.map((s) => s.confere)).toEqual([true, true, true, true, true]);
    expect(report.cofre).toEqual({ com_senha: 1, convertidos: 1, preservados: 0 });
    expect(report.fila).toEqual({ eventos: 4, recolocados_de_processamento: 1 });
    expect(report.usuarios).toMatchObject({ lidos: 4, importados: 3, traducoes: [] });
    expect(report.cargos).toEqual({ importados: 1 });
    expect(report.avisos.join("\n")).toContain('cargo "Consultor" (1 pessoa(s)) passa a bloquear o que o sistema antigo não conferia: Gerenciar vendas');
    const text = JSON.stringify(report);
    for (const secret of ["Joana", "@legado", "@example", SAMPLE_SECRET, SAMPLE_LEGACY_KEY, "62980000001", "HASH-QUE"]) expect(text).not.toContain(secret);
    expect(report.avisos.join("\n")).toContain("green_operators id 9 está excluído mas em uso");
    expect(report.avisos.join("\n")).toContain("green_commission_grade_versions.valid_until: data inválida");

    const sums = await one(`select (select sum(sale_value)::text from green.sales) as sales,
      (select sum(expected_amount)::text from green.commission_installments) as expected,
      (select sum(received_amount)::text from green.commission_installments) as received`);
    expect(sums).toEqual({ sales: "5321.07", expected: "3149.70", received: "1000.00" });
  });

  it("preserva IDs, textos, datas, excluídos, auditoria, origem Meta, permissões e fila", async () => {
    expect(await one("select notes from green.clients where id=1")).toEqual({ notes: "Aspas 'simples' e \"duplas\", barra \\ e\nsegunda linha; DROP TABLE x; -- texto, não é SQL 😀" });
    expect(await one("select next_followup_at, created_at from green.leads where id=1")).toEqual({ next_followup_at: "2026-04-01 14:00:00", created_at: "2026-03-10 09:30:00" });
    expect(await one("select temperature, next_followup_at, campaign_id, meta_form_id from green.leads where id=4")).toEqual({
      temperature: "sem_classificacao", next_followup_at: null, campaign_id: "770000000000001", meta_form_id: "900000000000001",
    });
    expect(await one("select deleted, lost_reason from green.leads where id=6")).toEqual({ deleted: true, lost_reason: "Preço" });
    expect(await one("select action, user_id from green.audit_logs where id=1")).toEqual({ action: "status_changed", user_id: 5 });
    expect(await one("select status from green.tasks where id=2")).toEqual({ status: "concluida" });
    expect(await t.owner.query("select status, locked_at, created_time from green.meta_webhook_events where id in (2,3) order by id")).toEqual([
      { status: "pending", locked_at: null, created_time: "2026-03-10 09:30:00" },
      { status: "failed", locked_at: null, created_time: "2026-03-10 09:30:00" },
    ]);
    expect(await t.owner.query("select setting_name, setting_value from green.settings where setting_name like 'green_meta%' order by 1")).toEqual([
      { setting_name: "green_meta_form_ids", setting_value: "900000000000001" },
      { setting_name: "green_meta_since_days", setting_value: "45" },
    ]);
    // O papel vira cargo com as flags do Green; a pessoa fica ligada a ele, sem exceções.
    const migrated = (await one("select p.legacy_user_id, p.permissions, p.status, r.legacy_role_id, r.name, r.permissions as role_permissions from green.profiles p join green.access_roles r on r.id=p.role_id where p.id=5"))!;
    // Quem via o CRM recebe marcadas as permissões de consulta criadas depois, para nada mudar na virada.
    const roleFlags = {
      green_crm_view: "1", green_crm_manage_sales: "", green_crm_manage_commission_grades: "", green_crm_view_passwords: "1",
      green_crm_view_commissions: "1", green_crm_view_audit: "1", green_crm_view_marketing: "1", green_crm_export: "1", green_meta_leads_contacts: "1",
    };
    expect(migrated).toEqual({ legacy_user_id: 5, status: "active", permissions: {}, legacy_role_id: 2, name: "Consultor", role_permissions: roleFlags });
    expect(await findSessionUser(t.apiDb, { provider: "local", subject: "5", issuedAt: Math.floor(Date.now() / 1000) })).toMatchObject({
      permissions: roleFlags, scopes: { carteira: "all", vendas: "all", financeiro: "all" },
    });
    expect(await one("select status, deleted from green.profiles where id=12")).toEqual({ status: "inactive", deleted: true });
    expect(await one("select legacy_user_id from green.profiles where id=$1", [admin.id])).toEqual({ legacy_user_id: 1 });
    // Nenhuma senha veio junto: só existe a credencial local criada antes da carga.
    expect(await count("local_credentials")).toBe(1);
  });

  it("repetir a carga não muda nada e um delta atualiza só o que mudou", async () => {
    const secret = await one("select encrypted_password from green.password_vault where id=1");
    const again = await run();
    expect([again.resultado, total(again, "gravados"), total(again, "atualizados")]).toEqual(["aplicado", 0, 0]);
    expect(total(again, "inalterados")).toBe(total(again, "lidos"));
    expect(await one("select encrypted_password from green.password_vault where id=1")).toEqual(secret);

    const changed = dump.replaceAll("'4321.07'", "'4400.00'");
    const delta = await run(changed);
    expect([delta.resultado, delta.tabelas.sales!.atualizados, delta.tabelas.commission_installments!.atualizados, total(delta, "atualizados")]).toEqual(["aplicado", 1, 1, 2]);
    expect(await one("select sale_value from green.sales where id=2")).toEqual({ sale_value: "4400.00" });
    expect((await run()).resultado).toBe("aplicado");
  });
});

describe("J12 · jornada sobre a base migrada", () => {
  it("Meta → ficha → cotação → venda → comissão → painel", async () => {
    // A ficha migrada abre e o segredo convertido é legível.
    expect((await admin.post("/api/passwords/1/reveal")).body.password).toBe(SAMPLE_SECRET);
    expect((await admin.get("/api/leads/1")).body.lead.client_name).toBe("Joana Sintética");
    const before = (await admin.get("/api/dashboard")).body.data;
    expect([before.total_sales, before.total_sale_value, before.commission_expected, before.commission_received]).toEqual([2, "5320.97", "3149.70", "1000.00"]);

    const leadgen = "880000000000009";
    graph.leads.set(leadgen, fakeLead(leadgen, { full_name: "Cliente Pós Migração", phone_number: "62981230000" }, { form_id: "900000000000001", campaign_name: "Campanha Sintética" }));
    const body = JSON.stringify({ object: "page", entry: [{ id: PAGE_ID, changes: [{ field: "leadgen", value: { leadgen_id: leadgen, page_id: PAGE_ID } }] }] });
    const hook = await t.app.inject({
      method: "POST", url: "/green_meta_leads/webhook", payload: body,
      headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}` },
    });
    expect(hook.body).toBe("EVENT_RECEIVED");
    expect(await meta.processBatch(t.workerDb, metaEnv(envVars), 10)).toEqual({ processed: 1, failed: 0 });

    const raw = (await one("select green_lead_id, green_client_id from green.meta_raw_leads where facebook_lead_id=$1", [leadgen]))!;
    expect(raw.green_lead_id).toBeGreaterThan(6);
    const ficha = (await admin.get(`/api/leads/${raw.green_lead_id}`)).body;
    expect(ficha.lead.status_title).toBe("Novo");

    const quote = await admin.post("/api/quotes", { lead_id: raw.green_lead_id, operator_id: 1, plan_id: 1, plan_name: "S750", monthly_value: "800,00" });
    expect(quote.status).toBe(200);
    expect((await admin.post(`/api/quotes/${quote.body.id}/accept`)).status).toBe(200);
    expect((await admin.post(`/api/quotes/${quote.body.id}/convert`)).status).toBe(200);
    const sale = (await admin.get(`/api/leads/${raw.green_lead_id}`)).body.sales[0];
    newSaleId = sale.id;
    expect(newSaleId).toBeGreaterThan(3);
    const saved = await admin.post("/api/sales", {
      id: newSaleId, lead_id: raw.green_lead_id, client_id: raw.green_client_id, quote_id: sale.quote_id, quote_option_id: sale.quote_option_id,
      operator_id: 1, plan_id: 1, plan_name: "S750", sale_date: "2026-03-20", sale_value: "800,00", commission_grade_id: 1,
    });
    expect(saved.status).toBe(200);
    const installments = (await admin.get(`/api/sales/${newSaleId}/commissions`)).body.installments;
    expect(installments.map((i: any) => i.expected_amount).sort()).toEqual(["1600.00", "800.00"]);

    const after = (await admin.get("/api/dashboard")).body.data;
    expect([after.total_sales, after.total_sale_value, after.commission_expected]).toEqual([3, "6120.97", "5549.70"]);
  });

  it("reiniciar web e worker não perde nada nem processa de novo", async () => {
    const config = loadConfig({ NODE_ENV: "test", DATABASE_URL: t.url, AUTH_MODE: "local", LOCAL_AUTH_SECRET: "segredo-local-somente-para-testes-0123456789", ...envVars });
    const webDb = createDatabase({ connectionString: t.url, max: 2 });
    const app = await buildApp({ db: webDb, config });
    const login = await app.inject({ method: "POST", url: "/api/auth/local-login", payload: { email: "admin@legado.example.test", password: PASSWORD } });
    const sales = await app.inject({ method: "GET", url: `/api/sales/${newSaleId}/commissions`, headers: { authorization: `Bearer ${login.json().token}` } });
    expect(sales.json().installments).toHaveLength(2);
    const workerDb = createDatabase({ connectionString: t.url, max: 2 });
    expect(await meta.processBatch(workerDb, metaEnv(envVars), 10)).toEqual({ processed: 0, failed: 0 });
    await app.close();
    await Promise.all([webDb.close(), workerDb.close()]);
  });

  it("nova carga depois do uso é bloqueada e não apaga o que foi criado", async () => {
    const report = await run();
    expect(report.resultado).toBe("bloqueado");
    expect(report.bloqueios.join()).toContain("destino_com_registros_novos");
    expect(await one("select status from green.sales where id=$1", [newSaleId])).toEqual({ status: "Vendida" });
  });
});

describe("J12 · rollback", () => {
  it("um registro recusado pelo banco desfaz a carga inteira, inclusive os cadastros iniciais", async () => {
    const fresh = await createTestDatabase();
    const bad = `${dump}INSERT INTO \`rise_green_operators\` (\`id\`,\`name\`,\`normalized_name\`) VALUES (20,'Repetida','amil');\n`;
    const report = await migrateLegacy(fresh.owner, bad, keys);
    expect(report.resultado).toBe("bloqueado");
    expect(report.bloqueios.join()).toContain("green_operators id 20 recusado pelo banco (uk_operators_normalized)");
    expect((await fresh.owner.one("select (select count(*) from green.clients) as clients, (select count(*) from green.lead_statuses) as statuses, (select count(*) from green.profiles) as profiles"))).toEqual({ clients: 0, statuses: 13, profiles: 0 });
    // Os gatilhos continuam ligados depois do rollback.
    expect((await fresh.owner.one("select count(*) as n from pg_trigger where tgname='touch_updated_at' and tgenabled='D'"))!.n).toBe(0);
    await fresh.close();
  });

  it("destino com dados próprios nunca é sobrescrito", async () => {
    const used = await createTestDatabase();
    await used.owner.query("insert into green.clients (name) values ('Cliente do sistema novo')");
    const report = await migrateLegacy(used.owner, dump, keys);
    expect([report.resultado, report.bloqueios]).toEqual(["bloqueado", ["destino não está vazio: green.clients tem dados que não vieram da migração"]]);
    await used.close();
  });
});
