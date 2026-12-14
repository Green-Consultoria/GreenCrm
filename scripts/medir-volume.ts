/**
 * G39 · mede as consultas em volume, num PostgreSQL descartável com dados sintéticos.
 * Uso: tsx scripts/medir-volume.ts [leads=20000] [repetições=20]
 * Os tempos são do servidor (app.inject), sem rede. Não toca em banco nenhum já existente.
 */
import { performance } from "node:perf_hooks";
import pg from "pg";
import { createDatabase, createUser, migrate, seed, teams } from "@green/db";
import { buildApp } from "../apps/api/src/app";
import { loadConfig } from "../apps/api/src/config";
import { startCluster } from "../tests/support/cluster";

const LEADS = Number(process.argv[2]) || 20_000;
const RUNS = Number(process.argv[3]) || 20;
const PASSWORD = "senha-de-medicao-123";
const MANAGER = ["green_crm_view", "green_crm_manage_leads", "green_crm_manage_sales", "green_crm_transfer_leads", "green_crm_view_commissions", "green_meta_leads_view", "green_meta_leads_contacts", "green_crm_export"];
const CONSULTANT = ["green_crm_view", "green_crm_manage_leads", "green_crm_manage_sales"];

const cluster = await startCluster({ dir: `.tmp/pg-volume-${process.pid}` });
try {
  const admin = new pg.Client({ connectionString: cluster.url() });
  await admin.connect();
  await admin.query("create database volume");
  await migrate(cluster.url("volume"));
  await admin.query("create role api_login login password 'api' in role green_api");
  await admin.end();

  const owner = createDatabase({ connectionString: cluster.url("volume"), max: 2 });
  await seed(owner);
  const adminId = await createUser(owner, { email: "admin@example.test", firstName: "Admin", isAdmin: true, password: PASSWORD });
  // 4 equipes, cada uma com gerente e 5 consultores.
  const consultants: number[] = [];
  const teamOf: number[] = [];
  for (let t = 1; t <= 4; t++) {
    const team = await teams.saveTeam(owner, { name: `Equipe ${t}` }, adminId);
    const manager = await createUser(owner, { email: `gerente${t}@example.test`, firstName: `Gerente ${t}`, password: PASSWORD, permissions: MANAGER, scopes: { carteira: "teams", vendas: "teams", financeiro: "teams" } });
    await teams.addMember(owner, team, { profile_id: manager, is_manager: 1 }, adminId);
    for (let c = 1; c <= 5; c++) {
      const id = await createUser(owner, { email: `consultor${t}${c}@example.test`, firstName: `Consultor ${t}${c}`, password: PASSWORD, permissions: CONSULTANT, scopes: { carteira: "own", vendas: "own", financeiro: "own" } });
      await teams.addMember(owner, team, { profile_id: id }, adminId);
      consultants.push(id);
      teamOf.push(team);
    }
  }

  const started = performance.now();
  // Três em dez com acento, para a comparação sem acento ter o custo de uma base real.
  const names = "array['Silva','Souza','Oliveira','Santos','Lima','Pereira','Costa','Araújo','Conceição','Gonçalves']";
  const statuses = (await owner.query("select id from green.lead_statuses order by sort")).map((r) => r.id as number);
  const sql = async (text: string, params: unknown[] = []) => owner.exec(text, params);
  await sql(`insert into green.clients (name, client_code, client_type)
             select 'Cliente ' || (${names})[1 + n % 10] || ' ' || n, 'CLI-' || lpad(n::text, 6, '0'), 'PF' from generate_series(1, $1::int) n`, [LEADS]);
  await sql(`insert into green.client_contacts (client_id, phone_original, phone_normalized, email, is_primary)
             select id, '11 9' || lpad(id::text, 8, '0'), '119' || lpad(id::text, 8, '0'), 'contato' || id || '@example.test', true from green.clients`);
  await sql(`insert into green.leads (lead_code, client_id, owner_id, team_id, status_id, source_id, temperature, current_operator_id, current_plan_name,
                                      renewal_month, current_paid_value, proposed_value, next_followup_at, created_at)
             select 'GREEN-' || lpad(id::text, 6, '0'), id, ($1::int[])[1 + id % 20], ($2::int[])[1 + id % 20], ($3::int[])[1 + id % $4::int], 1 + id % 3,
                    (array['quente','morno','frio','sem_classificacao'])[1 + id % 4], 1 + id % 3, 'Plano ' || id % 30, nullif(id % 13, 0),
                    500 + id % 2000, 400 + id % 1800, now() + ((id % 60) - 30) * interval '1 day', now() - (id % 700) * interval '1 day'
               from green.clients order by id`, [consultants, teamOf, statuses, statuses.length]);
  await sql(`insert into green.interactions (lead_id, interaction_type, subject, created_at)
             select l.id, 'call', 'Contato ' || n, now() - ((l.id + n) % 120) * interval '1 day' from green.leads l cross join generate_series(1, 2) n`);
  await sql(`insert into green.tasks (lead_id, client_id, title, due_date, responsible_id, status, priority)
             select id, client_id, 'Retorno ' || id, now() + ((id % 30) - 10) * interval '1 day', owner_id,
                    case when id % 3 = 0 then 'concluida' else 'aberta' end, 'media' from green.leads where id % 2 = 0`);
  await sql(`insert into green.quotes (quote_code, lead_id, client_id, status, valid_until)
             select 'COT-' || id, id, client_id, 'Enviada', current_date + (id % 30) from green.leads where id % 5 = 0`);
  await sql(`insert into green.sales (sale_code, lead_id, client_id, operator_id, plan_name, sale_date, sale_value, consultant_id, team_id, fidelity_until, implantation_status)
             select 'VEN-' || id, id, client_id, current_operator_id, current_plan_name, current_date - (id % 500), proposed_value, owner_id, team_id,
                    current_date + (id % 400), case when id % 3 = 0 then 'pendente' else 'implantada' end from green.leads where id % 10 = 0`);
  await sql(`insert into green.commission_installments (sale_id, installment_no, due_month, due_year, due_date, expected_amount, received_amount, status)
             select s.id, n, extract(month from d)::int, extract(year from d)::int, d, s.sale_value / 3, case when d < current_date then s.sale_value / 3 else 0 end,
                    case when d < current_date then 'Recebido' else 'Previsto' end
               from green.sales s cross join generate_series(1, 3) n cross join lateral (select (s.sale_date + (n * interval '1 month'))::date as d) x`);
  await sql(`insert into green.meta_raw_leads (facebook_lead_id, full_name, phone_normalized, email, campaign_name, form_name, facebook_created_time, green_lead_id, process_status)
             select 'fb' || id, 'Meta ' || id, '119' || lpad(id::text, 8, '0'), 'meta' || id || '@example.test', 'Campanha ' || id % 10, 'Formulário', now() - (id % 90) * interval '1 day', id, 'created'
               from green.leads where id % 20 = 0`);
  await sql("analyze");
  // Diagnóstico: VOLUME_SQL="select ..." mostra o plano de uma consulta sobre os dados carregados.
  if (process.env.VOLUME_SQL) {
    for (const row of await owner.query(`explain (analyze, buffers off) ${process.env.VOLUME_SQL}`)) console.log(row["QUERY PLAN"]);
    await owner.close();
    process.exit(0);
  }
  const seeding = (performance.now() - started) / 1000;
  await owner.close();

  const config = loadConfig({ NODE_ENV: "test", DATABASE_URL: cluster.url("volume", "api_login", "api"), AUTH_MODE: "local", LOCAL_AUTH_SECRET: "segredo-local-somente-para-testes-0123456789", VAULT_KEYS: `1:${Buffer.alloc(32, 1).toString("base64")}` });
  const db = createDatabase({ connectionString: config.DATABASE_URL, max: 10 });
  const app = await buildApp({ db, config });
  await app.ready();

  const signIn = async (email: string) =>
    (await app.inject({ method: "POST", url: "/api/auth/local-login", payload: { email, password: PASSWORD } })).json().token as string;
  const people = { admin: await signIn("admin@example.test"), gerente: await signIn("gerente1@example.test"), consultor: await signIn("consultor11@example.test") };
  const status = statuses[0];
  const urls: [url: string, limit: number][] = [
    ["/api/leads", 500], ["/api/leads?search=silva", 500], [`/api/leads?search=${encodeURIComponent("silva 12340")}`, 500], ["/api/leads?sort=client_name&dir=asc", 500], ["/api/leads/1", 500],
    ["/api/kanban", 500], [`/api/kanban?status_id=${status}&limite=60`, 500], ["/api/kanban?search=silva", 500],
    ["/api/my-day", 500], ["/api/dashboard", 1500],
    ["/api/tasks", 500], ["/api/tasks/options", 500], ["/api/quotes", 500], ["/api/sales", 500], ["/api/commissions", 500], ["/api/commissions/summary", 500],
    ["/api/renewals", 500], ["/api/data-quality", 500], ["/api/meta/leads", 500], ["/api/sales/search-leads?q=silva", 500], ["/api/sales/search-clients?q=silva", 500],
  ];

  let peak = process.memoryUsage().rss;
  const lines: string[] = [];
  let over = 0;
  for (const [url, limit] of urls) {
    const cells: string[] = [];
    for (const [who, token] of Object.entries(people)) {
      const times: number[] = [];
      let bytes = 0;
      let code = 0;
      for (let i = -2; i < RUNS; i++) {
        const t0 = performance.now();
        const res = await app.inject({ method: "GET", url, headers: { authorization: `Bearer ${token}` } });
        if (i >= 0) times.push(performance.now() - t0);
        bytes = res.rawPayload.length;
        code = res.statusCode;
        peak = Math.max(peak, process.memoryUsage().rss);
      }
      times.sort((a, b) => a - b);
      const p95 = times[Math.min(times.length - 1, Math.ceil(times.length * 0.95) - 1)]!;
      // O lead 1 não é do consultor nem da equipe medida: a recusa é o esperado.
      const refused = code === 404 || code === 403;
      if (code >= 500 || (code >= 400 && !refused)) throw new Error(`${who} ${url}: ${code}`);
      if (!refused && p95 > limit) over++;
      cells.push(refused ? `recusado (${code})` : `${p95.toFixed(0)} ms · ${(bytes / 1024).toFixed(1)} KB${p95 > limit ? " ⚠" : ""}`);
      void who;
    }
    lines.push(`| ${url} | ${limit} | ${cells.join(" | ")} |`);
  }

  console.log(`\n### ${LEADS.toLocaleString("pt-BR")} leads (${RUNS} repetições, carga em ${seeding.toFixed(0)} s)\n`);
  console.log("| Rota | Meta p95 (ms) | Administrador | Gerente (equipe) | Consultor (própria) |\n|---|---|---|---|---|");
  console.log(lines.join("\n"));
  console.log(`\nMemória do processo da API: pico de ${(peak / 1024 / 1024).toFixed(0)} MB (RSS). Medições acima da meta: ${over}.`);
  await app.close();
  await db.close();
} finally {
  await cluster.stop();
}
