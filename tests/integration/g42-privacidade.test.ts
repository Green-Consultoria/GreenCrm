/**
 * G42 · dados de vidas, observações e logs sensíveis. Um conjunto de marcas únicas é gravado em cada campo sensível
 * (vidas, observações de oportunidade, cliente, atendimento, tarefa, cotação, venda, implantação e comissão, cofre) e
 * toda rota de leitura é consultada por cada perfil. O que cada perfil pode ver está escrito aqui; qualquer marca fora
 * da lista é falha, e qualquer marca esperada que não apareça também, para a varredura não ficar cega.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, PASSWORD, type Session, type TestApp } from "../support/app";
import { PESSOAS, seedScenario, type Scenario } from "../support/cenario";

let t: TestApp;
let s: Scenario;
const who: Record<string, Session> = {};
const id: Record<string, number> = {};

const NOME = "NomeSentinela";
const FONE = "97777";
const EMAIL = "sentinela@example.test";
const DOC = "11999888";
const VIDAS = ["VidaSentinela", "1977-07-07", "IdadesSentinela", "HospitalSentinela"];
const OBS_ATENDIMENTO = ["ObsLeadSentinela", "ObsClienteSentinela", "ObsInteracaoSentinela", "ObsTarefaSentinela", "ObsCotacaoSentinela", "ObsRedeSentinela", "ObsVendaSentinela"];
const OBS_IMPLANTACAO = "ObsChecklistSentinela";
const OBS_COMISSAO = "ObsComissaoSentinela";
const COFRE = ["CofreSentinela", "segredo-sentinela"];
const TUDO = [NOME, FONE, EMAIL, DOC, ...VIDAS, ...OBS_ATENDIMENTO, OBS_IMPLANTACAO, OBS_COMISSAO, ...COFRE];

beforeAll(async () => {
  t = await createTestApp();
  s = await seedScenario(t.owner, PASSWORD);
  for (const p of PESSOAS) if (p.status !== "inactive") who[p.key] = await t.signIn(p.email, s.id[p.key]);
  const ana = who.ana!;
  const ok = async (session: Session, url: string, data: unknown) => {
    const res = await session.post(url, data);
    if (res.status >= 300) throw new Error(`${url}: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body;
  };

  id.lead = (await ok(ana, "/api/leads", {
    name: `${NOME} Familia`, phone: "11 97777-0042", email: EMAIL, document_number: "11.999.888/0001-00", client_type: "PJ", notes: "ObsLeadSentinela",
    ages_text: "IdadesSentinela", preferred_hospital_text: "HospitalSentinela", lives_qty: 3, current_operator_id: s.operator,
  })).id;
  id.client = (await ana.get(`/api/leads/${id.lead}`)).body.lead.client_id;
  // A observação do cadastro só existe em quem veio do sistema antigo: grava direto, como a carga faria.
  await t.owner.exec("update green.clients set notes='ObsClienteSentinela' where id=$1", [id.client]);
  await ok(ana, `/api/leads/${id.lead}/lives`, { name: "VidaSentinela", age: 47, birth_date: "1977-07-07", relationship: "titular" });
  await ok(ana, `/api/leads/${id.lead}/interactions`, { subject: "AssuntoSentinela", description: "ObsInteracaoSentinela" });
  id.task = (await ok(ana, `/api/leads/${id.lead}/tasks`, { title: "TarefaSentinela", description: "ObsTarefaSentinela" })).id;
  id.quote = (await ok(ana, "/api/quotes", { lead_id: id.lead, operator_id: s.operator, plan_name: "PlanoSentinela", monthly_value: "7331,13", notes: "ObsCotacaoSentinela", network_notes: "ObsRedeSentinela" })).id;
  id.option = (await ana.get(`/api/quotes/${id.quote}`)).body.options[0].id;
  await ok(ana, `/api/quotes/${id.quote}/accept`, {});
  id.sale = (await ok(ana, `/api/quotes/${id.quote}/convert`, {})).id;
  await ok(ana, "/api/sales", { id: id.sale, client_id: id.client, operator_id: s.operator, sale_value: "7331,13", sale_date: "2026-02-10", lead_id: id.lead, notes: "ObsVendaSentinela" });
  id.item = (await ana.get(`/api/sales/${id.sale}/checklist`)).body.items[0].id;
  await ok(ana, `/api/checklist/${id.item}`, { status: "concluido", notes: OBS_IMPLANTACAO });
  id.vault = (await ok(who.admin!, "/api/passwords", { title: "CofreSentinela", visibility_scope: "private", password: "segredo-sentinela" })).id;
  const parcela = { expected_amount: "913.57", due_month: 1, due_year: 2030 };
  await ok(who.admin!, "/api/commissions/generate", { sale_id: id.sale, schedule: [parcela, parcela] });
  id.installment = (await t.owner.one("select id from green.commission_installments where sale_id=$1 and not deleted order by installment_no limit 1", [id.sale]))!.id as number;
  await t.owner.exec("update green.commission_installments set notes=$2 where id=$1", [id.installment, OBS_COMISSAO]);
  // A pessoa da implantação é designada ao contrato: ela enxerga a venda, e não a carteira.
  await t.owner.exec("update green.sales set implantation_owner_id=$1 where id=$2", [s.id.igor, id.sale]);
  // Uma linha de auditoria com texto livre, como a edição de uma observação deixa.
  await t.owner.exec("insert into green.audit_logs (entity_type, entity_id, action, new_data) values ('lead', $1, 'updated', $2)", [id.lead, JSON.stringify({ notes: "ObsLeadSentinela" })]);
});
afterAll(async () => t.close());

/** Todas as rotas de leitura que podem carregar texto de pessoa, de oportunidade ou de venda. */
const leituras = () => [
  "/api/leads", `/api/leads/${id.lead}`, `/api/leads/${id.lead}?historico=1`, `/api/leads/${id.lead}/form`, `/api/leads/${id.lead}/archive`, `/api/leads/${id.lead}/transfer`, "/api/leads/export", "/api/kanban", "/api/my-day",
  "/api/tasks", `/api/tasks/${id.task}`, "/api/tasks/options", "/api/quotes", `/api/quotes/${id.quote}`, `/api/quote-options/${id.option}`,
  "/api/sales", `/api/sales/${id.sale}`, `/api/sales/form?id=${id.sale}`, `/api/sales/form?lead_id=${id.lead}`, "/api/sales/search-leads?q=Sentinela", "/api/sales/search-clients?q=Sentinela",
  `/api/sales/${id.sale}/checklist`, `/api/sales/${id.sale}/cancel-impact`, `/api/commissions?sale_id=${id.sale}`, "/api/commissions", `/api/commissions/${id.installment}`, `/api/sales/${id.sale}/commissions`,
  "/api/commissions/pending-sales", "/api/commissions/summary", "/api/closing?due_month=1&due_year=2030", "/api/closing/sales?due_month=1&due_year=2030", "/api/closing/occurrences?due_month=1&due_year=2030",
  "/api/dashboard", "/api/renewals", "/api/data-quality", "/api/duplicates", "/api/distribution", "/api/distribution/queue", "/api/ads/roi",
  "/api/passwords", `/api/passwords/${id.vault}`, "/api/meta/overview", "/api/meta/leads", "/api/lookups", "/api/access/history", "/api/users", `/api/users/${s.id.ana}/access`, "/api/access/report", "/api/teams",
];

/** O que cada perfil pode ler. Quem não está na lista não pode ler nenhuma marca. */
const PODE: Record<string, string[]> = {
  // A senha do cofre só sai pela revelação, que é outra rota (e fica registrada).
  admin: TUDO.filter((mark) => mark !== "segredo-sentinela"),
  lia: TUDO.filter((mark) => !COFRE.includes(mark)),
  ana: TUDO.filter((mark) => !COFRE.includes(mark) && mark !== OBS_COMISSAO),
  // Financeiro: identificação da venda e as observações da própria comissão. Sem vidas, sem observações comerciais,
  // sem a observação do cadastro nem a da implantação, sem cofre. Telefone e e-mail seguem como estavam (ver G42.md).
  bia: [NOME, FONE, EMAIL, DOC, OBS_COMISSAO],
  // Implantação: o contrato designado e o que ela mesma anota. Nada de carteira.
  igor: [NOME, FONE, EMAIL, DOC, OBS_IMPLANTACAO],
};
const PERSONAS = PESSOAS.filter((p) => p.status !== "inactive").map((p) => p.key);

const vistas = async (session: Session) => {
  const seen = new Map<string, string[]>();
  for (const url of leituras()) {
    const res = await session.get(url);
    const text = typeof res.body === "string" ? res.body : JSON.stringify(res.body);
    for (const mark of TUDO) if (text.includes(mark)) seen.set(mark, [...(seen.get(mark) ?? []), url]);
  }
  return seen;
};

describe("G42 · vidas e observações por perfil, em toda rota de leitura", () => {
  for (const persona of PERSONAS) {
    it(`${persona}: lê exatamente o que o perfil permite`, async () => {
      const allowed = PODE[persona] ?? [];
      const seen = await vistas(who[persona]!);
      const outside = [...seen.entries()].filter(([mark]) => !allowed.includes(mark));
      expect(outside, `marcas fora do perfil de ${persona}`).toEqual([]);
      // A varredura enxerga: quem tem permissão vê cada marca em pelo menos uma rota.
      expect(allowed.filter((mark) => !seen.has(mark)), `marcas esperadas que não apareceram para ${persona}`).toEqual([]);
    });
  }

  it("o financeiro não lê vidas nem observações comerciais nem pela trilha da venda, nem pelo cadastro migrado", async () => {
    const sale = (await who.bia!.get(`/api/sales/${id.sale}`)).body;
    expect(sale.client.notes).toBeNull();
    expect(String(sale.sale.notes ?? "")).not.toContain("ObsVendaSentinela");
    expect(JSON.stringify(sale.audit)).not.toContain("ObsVendaSentinela");
    // A trilha continua dizendo quem fez o quê, só sem o texto da observação.
    expect(sale.audit.length).toBeGreaterThan(0);
    expect(sale.items.every((item: any) => item.notes === null)).toBe(true);
    expect((await who.bia!.get(`/api/leads/${id.lead}`)).status).toBe(404);
  });

  it("quem opera a implantação lê a observação do item; quem só consulta a venda, não", async () => {
    expect((await who.igor!.get(`/api/sales/${id.sale}/checklist`)).body.items.map((item: any) => item.notes)).toContain(OBS_IMPLANTACAO);
    expect((await who.bia!.get(`/api/sales/${id.sale}/checklist`)).body.items.map((item: any) => item.notes).filter(Boolean)).toEqual([]);
    expect((await who.lia!.get(`/api/sales/${id.sale}/checklist`)).body.items.map((item: any) => item.notes)).toContain(OBS_IMPLANTACAO);
  });

  it("a observação não volta pela trilha para quem tem carteira: gerente e administrador continuam lendo", async () => {
    for (const persona of ["admin", "lia"]) {
      const sale = (await who[persona]!.get(`/api/sales/${id.sale}`)).body;
      expect(JSON.stringify(sale.audit), persona).toContain("ObsVendaSentinela");
    }
  });
});

describe("G42 · logs sensíveis são só de quem tem permissão e dentro do alcance", () => {
  const COMUNS = ["ana", "caio", "duda", "edu", "mara", "igor", "semalcance"];
  const SEM_ADMIN = PERSONAS.filter((key) => key !== "admin");

  it("usuário comum não lê trilha de auditoria de lead, venda ou comissão", async () => {
    for (const persona of COMUNS) {
      const session = who[persona]!;
      const lead = await session.get(`/api/leads/${id.lead}?historico=1`);
      if (lead.status === 200) expect(lead.body.audit, `${persona}: auditoria da oportunidade`).toEqual([]);
      const sale = await session.get(`/api/sales/${id.sale}`);
      if (sale.status === 200) expect(sale.body.audit, `${persona}: auditoria da venda`).toEqual([]);
      const commission = await session.get(`/api/commissions/${id.installment}`);
      if (commission.status === 200) expect(commission.body.data?.history ?? null, `${persona}: histórico da comissão`).toBeNull();
    }
  });

  it("quem tem a permissão de auditoria só lê a trilha do que alcança: o gerente de outra equipe não lê a trilha desta", async () => {
    expect((await who.lia!.get(`/api/leads/${id.lead}`)).body.audit.length).toBeGreaterThan(0);
    expect((await who.bruno!.get(`/api/leads/${id.lead}?historico=1`)).status).toBe(404);
    expect((await who.bruno!.get(`/api/sales/${id.sale}`)).status).toBe(404);
    expect((await who.bruno!.get(`/api/commissions/${id.installment}`)).status).toBe(404);
  });

  it("histórico de acessos, relatório de acessos e cadastro de pessoas são só do administrador", async () => {
    for (const persona of SEM_ADMIN) {
      for (const url of ["/api/access/history", "/api/access/report", "/api/users", `/api/users/${s.id.ana}/access`]) {
        expect((await who[persona]!.get(url)).status, `${persona} ${url}`).toBe(403);
      }
    }
    expect((await who.admin!.get("/api/access/history")).status).toBe(200);
  });

  it("o cofre privado e o registro de quem revelou não chegam a quem não é o dono, nem ao gerente", async () => {
    for (const persona of SEM_ADMIN) {
      const res = await who[persona]!.get(`/api/passwords/${id.vault}`);
      expect([persona, [403, 404].includes(res.status)]).toEqual([persona, true]);
      expect(JSON.stringify(res.body)).not.toContain("segredo-sentinela");
    }
    await who.admin!.post(`/api/passwords/${id.vault}/reveal`);
    const reveals = await t.owner.query("select entity_type, action from green.audit_logs where entity_type='password_vault' and action='reveal'");
    expect(reveals.length).toBeGreaterThan(0);
    // Nenhum perfil que não seja o dono enxerga essas linhas por nenhuma rota de leitura.
    for (const persona of SEM_ADMIN) {
      const seen = await vistas(who[persona]!);
      expect([persona, [...seen.keys()].filter((mark) => COFRE.includes(mark))]).toEqual([persona, []]);
    }
  });

  it("a trilha em si não guarda senha, hash nem o conteúdo do cofre", async () => {
    await who.admin!.post("/api/users", { first_name: "Nova", email: "nova@example.test", password: "senha-que-nao-pode-ir-para-a-trilha", permissions: ["green_crm_view"] });
    const rows = JSON.stringify(await t.owner.query("select action, old_data, new_data from green.audit_logs"));
    for (const forbidden of ["senha-que-nao-pode-ir-para-a-trilha", "segredo-sentinela", PASSWORD, "$argon2", "scrypt$", "encrypted_password", "gv1:"]) {
      expect(rows, forbidden).not.toContain(forbidden);
    }
  });

  it("o papel do banco da API não reescreve nem apaga a trilha (G41), de modo que o dado sensível dela só sai pelas rotas acima", async () => {
    const apiDb = t.apiDb;
    await expect(apiDb.exec("update green.audit_logs set new_data = null")).rejects.toMatchObject({ code: "42501" });
    await expect(apiDb.exec("delete from green.audit_logs")).rejects.toMatchObject({ code: "42501" });
  });
});
