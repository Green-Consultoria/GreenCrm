/**
 * Cenário sintético de referência: duas equipes com gerente e dois consultores, financeiro, marketing,
 * implantação, administração, uma conta desativada, o mesmo cliente com oportunidades distintas, um lead
 * sem responsável e uma venda direta. Usado pelos testes de isolamento e pela demonstração local.
 */
import { createUser, findSessionUser, leads, meta, sales, teams, transfers, type Database, type NewUser, type SessionUser } from "@green/db";
import { fakeLead } from "./graph";

const CRM = "green_crm_view";
const CONSULTOR = [CRM, "green_crm_manage_leads", "green_crm_manage_sales"];
const GERENTE = [...CONSULTOR, "green_crm_transfer_leads", "green_crm_view_commissions", "green_crm_view_audit", "green_meta_leads_view", "green_meta_leads_contacts", "green_crm_export"];
const FINANCEIRO = [CRM, "green_crm_view_commissions", "green_crm_manage_commissions", "green_crm_view_audit"];
const MARKETING = [CRM, "green_crm_view_marketing", "green_meta_leads_view"];

const OWN = { carteira: "own", vendas: "own", financeiro: "own" } as const;
const TEAM = { carteira: "teams", vendas: "teams", financeiro: "teams" } as const;

const person = (email: string, firstName: string, extra: Partial<NewUser>): NewUser & { key: string } => ({
  key: email.split("@")[0]!,
  email,
  firstName,
  ...extra,
});

export const PESSOAS = [
  person("admin@example.test", "Admin", { isAdmin: true }),
  person("lia@example.test", "Lia", { lastName: "Gerente Norte", permissions: GERENTE, scopes: TEAM }),
  person("ana@example.test", "Ana", { lastName: "Consultora", permissions: CONSULTOR, scopes: OWN }),
  person("caio@example.test", "Caio", { lastName: "Consultor", permissions: CONSULTOR, scopes: OWN }),
  person("bruno@example.test", "Bruno", { lastName: "Gerente Sul", permissions: GERENTE, scopes: TEAM }),
  person("duda@example.test", "Duda", { lastName: "Consultora", permissions: CONSULTOR, scopes: OWN }),
  person("edu@example.test", "Edu", { lastName: "Consultor", permissions: CONSULTOR, scopes: OWN }),
  person("bia@example.test", "Bia", { lastName: "Financeiro", permissions: FINANCEIRO, scopes: { carteira: "none", vendas: "all", financeiro: "all" } }),
  person("mara@example.test", "Mara", { lastName: "Marketing", permissions: MARKETING }),
  person("igor@example.test", "Igor", { lastName: "Implantação", permissions: [CRM, "green_crm_manage_sales"], scopes: { vendas: "own" } }),
  person("semalcance@example.test", "Sem", { lastName: "Alcance", permissions: CONSULTOR }),
  person("dani@example.test", "Dani", { lastName: "Desativada", permissions: CONSULTOR, scopes: OWN, status: "inactive" }),
];

export async function seedScenario(db: Database, password: string) {
  const id: Record<string, number> = {};
  for (const { key, ...user } of PESSOAS) id[key] = await createUser(db, { ...user, password });
  const viewer = async (key: string): Promise<SessionUser> =>
    (await findSessionUser(db, { provider: "local", subject: String(id[key]), issuedAt: Math.floor(Date.now() / 1000) }))!;
  const admin = await viewer("admin");

  const team: Record<string, number> = {};
  for (const [name, manager, members] of [["Norte", "lia", ["ana", "caio"]], ["Sul", "bruno", ["duda", "edu"]]] as const) {
    team[name] = await teams.saveTeam(db, { name: `Equipe ${name}` }, admin.id);
    await teams.addMember(db, team[name]!, { profile_id: id[manager], is_manager: 1 }, admin.id);
    for (const member of members) await teams.addMember(db, team[name]!, { profile_id: id[member] }, admin.id);
  }

  const lead: Record<string, number> = {};
  lead.souza = await leads.saveLead(db, await viewer("ana"), {
    name: "Família Souza", phone: "11 98000-0001", current_paid_value: "1500,00", proposed_value: "1200,00", lives_qty: "3", renewal_month: "3",
  });
  lead.lima = await leads.saveLead(db, await viewer("caio"), { name: "Oficina Lima", phone: "11 98000-0002", email: "oficina@example.test" });
  lead.horizonte = await leads.saveLead(db, await viewer("duda"), { name: "Escola Horizonte", phone: "11 98000-0004" });

  // Mesmo CNPJ em duas oportunidades, uma de cada consultor.
  const aurora = { name: "Clínica Aurora", client_type: "PJ", document_number: "11.222.333/0001-81", phone: "11 98000-0003" };
  lead.auroraAna = await leads.saveLead(db, admin, { ...aurora, current_plan_name: "Plano da Ana" });
  lead.auroraCaio = await leads.saveLead(db, admin, { ...aurora, current_plan_name: "Plano do Caio" });
  await transfers.transfer(db, admin, lead.auroraAna, { owner_id: id.ana, reason: "Carga de demonstração" });
  await transfers.transfer(db, admin, lead.auroraCaio, { owner_id: id.caio, reason: "Carga de demonstração" });

  await meta.processLead(db, fakeLead("700000000000001", { full_name: "Marina Meta", phone_number: "11980000009", email: "marina@example.test" }, { campaign_name: "Campanha Sintética" }), 0);
  lead.meta = (await db.one("select green_lead_id from green.meta_raw_leads where facebook_lead_id='700000000000001'"))!.green_lead_id as number;

  const operator = (await db.one("select id from green.operators where name='AMIL'"))!.id as number;
  const sale = await sales.saveSale(db, admin, {
    quick_client_name: "Padaria Central", quick_client_phone: "11 98000-0005", operator_id: operator, sale_value: "800,00",
    sale_date: "2026-02-10", fidelity_until: "2027-02-10", consultant_id: id.caio, notes: "Negociação direta com o dono.",
  });

  return { id, team, lead, sale: { direct: sale.id }, operator };
}

export type Scenario = Awaited<ReturnType<typeof seedScenario>>;
