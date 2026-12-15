/**
 * Dados artificiais para o ambiente de homologação (G44): pnpm homologacao:cenario --confirmo-homologacao
 *
 * Grava no banco de MIGRATION_DATABASE_URL o cenário sintético usado nos testes e na demonstração: duas equipes (gerente e
 * dois consultores cada), financeiro, marketing, implantação, administração, uma conta desativada, o mesmo CNPJ com duas
 * oportunidades, um lead da Meta, uma venda direta. Nenhum dado real.
 *
 * Só roda em banco **sem nenhum cliente, oportunidade ou venda** e com a confirmação de quem executa. Recusa endereço listado em
 * GREEN_PRODUCAO_HOSTS. Ao fim, imprime as contas a criar no Supabase Auth e o comando para ligar cada uma; as senhas locais do
 * cenário são aleatórias e descartadas (em homologação o login é o do Supabase). Nada é enviado a sistema externo.
 */
import { randomBytes } from "node:crypto";
import { createDatabase, seed, type Database } from "@green/db";
import { PESSOAS, seedScenario } from "../tests/support/cenario";

export function refuseSeed(connection: string | undefined, options: { productionHosts?: string; confirmed: boolean }): string | null {
  if (!options.confirmed) return "Falta --confirmo-homologacao: este comando grava dados num banco e só roda com a confirmação de quem o executa.";
  if (!connection) return "Defina MIGRATION_DATABASE_URL (a conexão do dono do banco de homologação).";
  let url: URL;
  try {
    url = new URL(connection);
  } catch {
    return "MIGRATION_DATABASE_URL inválida.";
  }
  const production = (options.productionHosts ?? "").split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
  if (production.includes(url.hostname.toLowerCase()) || production.includes(url.host.toLowerCase())) return `O banco ${url.hostname} está em GREEN_PRODUCAO_HOSTS: este script não grava dados de demonstração na produção.`;
  return null;
}

/** Banco com qualquer dado de negócio não recebe o cenário: ele criaria registros misturados aos reais. */
export async function businessData(db: Database): Promise<string[]> {
  const found: string[] = [];
  for (const table of ["clients", "leads", "sales", "commission_installments", "meta_raw_leads", "password_vault"]) {
    if (await db.one(`select 1 from green.${table} limit 1`)) found.push(table);
  }
  return found;
}

export async function seedHomologation(db: Database) {
  const used = await businessData(db);
  if (used.length) throw new Error(`O banco já tem dados (${used.join(", ")}): o cenário artificial só entra em banco vazio.`);
  if (!(await db.one("select 1 from green.lead_statuses limit 1"))) await seed(db);
  const people = (await db.query("select count(*)::int as n from green.profiles"))[0]!.n as number;
  if (people > 0) throw new Error("O banco já tem pessoas cadastradas: o cenário artificial só entra em banco sem perfis.");
  await seedScenario(db, randomBytes(24).toString("base64url"));
  return PESSOAS.filter((person) => person.status !== "inactive").map((person) => ({ email: person.email, name: [person.firstName, person.lastName].filter(Boolean).join(" ") }));
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/homologacao-cenario.ts")) {
  const connection = process.env.MIGRATION_DATABASE_URL;
  const refusal = refuseSeed(connection, { productionHosts: process.env.GREEN_PRODUCAO_HOSTS, confirmed: process.argv.includes("--confirmo-homologacao") });
  if (refusal) {
    console.error(refusal);
    process.exit(2);
  }
  const db = createDatabase({ connectionString: connection!, ssl: process.env.DATABASE_SSL === "true", max: 1 });
  try {
    const accounts = await seedHomologation(db);
    console.log(`Cenário artificial gravado em ${new URL(connection!).hostname}. Crie estas contas no Supabase Auth e ligue cada uma ao perfil:`);
    for (const account of accounts) console.log(`  ${account.email.padEnd(26)} ${account.name.padEnd(22)} pnpm admin:link --email ${account.email} --auth-user-id <uuid da conta>`);
    console.log("A conta desativada (dani) existe só para provar que não entra.");
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  } finally {
    await db.close();
  }
}
