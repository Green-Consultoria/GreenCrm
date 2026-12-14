/**
 * Paridade de conteúdo com as views do legado (guia/TELAS.md e Views/*.php): cada caso abre a tela ou
 * janela e exige os rótulos, colunas e ações de lá. Confere conteúdo, não aparência.
 * O título de cada caso traz o ID da view e das rotas exercitadas.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { csv, HEADER, sheetRow } from "../support/sheets";
import { E2E } from "./env";
import { createLead, dialog, login, syncMeta, watchErrors } from "./helpers";

test.describe.configure({ mode: "serial" });

const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim().toLowerCase();

const ids = { lead: 0, quote: 0, sale: 0, grade: 0, version: 0, batch: 0 };
let suffix = "";
let leadName = "";

test.beforeAll(async ({ playwright }, info) => {
  suffix = `${info.project.name}-par`;
  leadName = `Paridade ${suffix}`;
  const request = await playwright.request.newContext({ baseURL: `http://127.0.0.1:${E2E.port}` });
  const month = (new Date().getMonth() + 1) % 12 + 1;
  const { id, session } = await createLead(request, leadName, { phone: info.project.name === "desktop" ? "62999990000" : "62999990001", renewal_month: month, current_paid_value: "1000,00" });
  ids.lead = id;
  const ok = async (url: string, data: unknown = {}) => {
    const result = await session.post(url, data);
    expect([url, result.status, result.body.message]).toEqual([url, 200, result.body.message]);
    return result.body;
  };
  const lookups = await session.get("/lookups");
  const amil = lookups.operators.find((o: any) => o.name === "AMIL").id;
  const clientId = (await session.get(`/leads/${id}`)).lead.client_id;

  await ok(`/leads/${id}/lives`, { name: "Titular", age: 30 });
  await ok(`/leads/${id}/interactions`, { interaction_type: "call", subject: "Ligação de paridade" });
  await ok(`/leads/${id}/tasks`, { title: `Tarefa ${suffix}`, due_date: "2020-01-02T10:00" });
  ids.quote = (await ok("/quotes", { lead_id: id, operator_id: amil, plan_name: "S750", monthly_value: "900,00" })).id;
  await ok("/quote-options", { quote_id: ids.quote, operator_id: amil, plan_name: "PRATA", monthly_value: "950,00" });
  ids.grade = (await ok("/grades", { name: `Grade ${suffix}`, partner_name: "Parceiro" })).id;
  ids.version = (await ok("/grade-versions", { grade_id: ids.grade, version_name: `Versão ${suffix}`, valid_from: "2020-01-01" })).id;
  await ok("/grade-rules", { grade_version_id: ids.version, operator_id: amil, installments: [{ installment_no: 1, commission_rate: "1", due_offset_months: 0 }] });
  ids.sale = (await ok("/sales", { lead_id: id, client_id: clientId, sale_date: "2026-01-15", sale_value: "1000", operator_id: amil, commission_grade_id: ids.grade, fidelity_until: "2027-01-15" })).id;
  await ok("/passwords", { title: `Acesso ${suffix}`, password: "senha-sintetica", category: "Operadora", login_username: "u" });
  const campaign = (await ok("/ads/campaign", { name: `Campanha ${suffix}`, status: "active", spend: "100,00" })).id;
  const adset = (await ok("/ads/adset", { name: `Conjunto ${suffix}`, campaign_id: campaign, status: "active" })).id;
  await ok("/ads/ad", { name: `Criativo ${suffix}`, campaign_id: campaign, adset_id: adset, status: "active" });
  await ok("/meta/settings", { green_meta_form_ids: E2E.meta[info.project.name as keyof typeof E2E.meta].form, green_meta_since_days: 30 });
  await syncMeta(session);
  await request.dispose();
});

/** Todos os rótulos presentes no trecho (sem diferenciar acento e caixa). */
async function expectLabels(target: Locator, labels: string[]) {
  await expect(target).toBeVisible();
  await expect.poll(async () => {
    const text = norm(await target.innerText());
    return labels.filter((label) => !text.includes(norm(label)));
  }).toEqual([]);
}

/** Campos de filtro presentes, localizados pelo rótulo. */
async function expectFields(scope: Locator, labels: string[]) {
  for (const label of labels) await expect(scope.locator("label").filter({ hasText: label }).locator("input, select, textarea").first()).toBeVisible();
}

/** Todas as colunas presentes, com o mesmo nome. */
async function expectColumns(scope: Locator, columns: string[]) {
  await expect.poll(async () => {
    const headers = (await scope.locator("thead th").allInnerTexts()).map(norm);
    return columns.filter((column) => !headers.includes(norm(column)));
  }).toEqual([]);
}

async function open(page: Page, url: string, heading: string | RegExp) {
  await page.goto(url);
  await expect(page.locator("main h1").first()).toContainText(heading);
}

const main = (page: Page) => page.locator("main");
const button = (scope: Page | Locator, name: string | RegExp) => scope.getByRole("button", { name }).first();
const closeDialog = async (page: Page) => {
  await dialog(page).getByRole("button", { name: "Fechar janela" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
};

let errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors = watchErrors(page);
  await login(page);
});
test.afterEach(() => expect(errors).toEqual([]));

test("R001 R002 R003 · V01 V07 V39 · painel: endereço, filtros, cartões, blocos e ações", async ({ page }) => {
  await open(page, "/green_crm/index", "Green Dashboard");
  await expect(page).toHaveURL(/\/green_crm$/);
  await open(page, "/green_crm", "Green Dashboard");
  await expectLabels(main(page), ["Período início", "Período fim", "Origem", "Consultor", "Operadora", "Status", "Temperatura"]);
  await expectLabels(main(page), [
    "Leads no período", "Leads novos", "Leads quentes", "Leads sem contato", "Leads qualificados", "Tarefas para hoje", "Meta Ads processados", "Meta Ads com erro",
    "Propostas enviadas", "Vendas fechadas", "Taxa lead para venda", "Valor vendido", "Ticket medio", "Comissao prevista", "Comissao recebida", "Comissao em aberto",
    "Comissao vencida", "Diferença previsto x recebido", "Implantações pendentes", "Reajustes próximos", "Tarefas atrasadas",
  ]);
  await expectLabels(main(page), ["Leads por status", "Leads por origem", "Vendas por operadora", "Comissão por competência", "Comissões por parceiro/grade", "Comissões por operadora", "Grade", "Parceiro", "Progresso", "Fidelidade", "Follow-up", "Vencimento", "Responsavel"]);
  for (const name of [/Novo cliente/, /Nova venda/, /Importar vendidos/]) await expect(button(page, name)).toBeVisible();
  await expect(main(page).getByRole("link", { name: /Ver reajustes/ })).toBeVisible();
});

test("R004 R005 R006 · V18 · reajustes", async ({ page }) => {
  await open(page, "/green_crm/renewals", "Reajustes");
  await expectFields(main(page), ["Mês de reajuste", "Operadora", "Status", "Temperatura", "Consultor", "Fidelidade", "Somente sem tarefa futura", "Somente sem contato recente"]);
  await expectColumns(main(page), ["Cliente", "Telefone", "Lead", "Operadora atual", "Plano atual", "Valor pago atual", "Valor proposta", "Mês reajuste", "Fidelidade até", "Temperatura", "Status", "Último contato", "Próximo follow-up", "Responsável"]);
});

test("R007 R008 · V14 · dados pendentes", async ({ page }) => {
  await open(page, "/green_crm/data_quality", "Dados Pendentes");
  await expectColumns(main(page), ["Tipo", "Registro", "Cliente", "Problema", "Gravidade", "Acao sugerida"]);
});

test("R009 R010 · V08 · funil", async ({ page }) => {
  await open(page, "/green_crm/kanban", /Funil/);
  // Cada coluna mostra os primeiros cartões; a busca alcança qualquer um.
  await main(page).getByRole("searchbox", { name: "Buscar no funil" }).fill(leadName);
  await expectLabels(main(page), ["Novo", "Em atendimento", "Cotação enviada", "Negociação", "Vendido", "Perdido", leadName]);
  await expect(button(main(page), /Novo lead/)).toBeVisible();
  await expect(main(page).getByRole("link", { name: "Lista" })).toBeVisible();
  const card = main(page).getByRole("article").filter({ hasText: leadName });
  await expectLabels(card, ["Telefone", "Operadora", "Valor pago", "Proposta", "Follow-up", "Responsável"]);
  await expect(card.getByRole("link", { name: "Abrir lead" })).toBeVisible();
  for (const [title, label] of [["Registrar interação", "Assunto"], ["Criar tarefa", "Vencimento"], ["Criar cotação", "Valida ate"]]) {
    await card.getByRole("button", { name: title }).click();
    await expectLabels(dialog(page), [label!]);
    await closeDialog(page);
  }
});

test("R011 R012 · V15 · lista de leads com os filtros da capa", async ({ page }) => {
  await open(page, "/green_crm/leads", "Clientes / Capa comercial");
  await expect(button(page, /Novo cliente/)).toBeVisible();
  await main(page).locator("summary", { hasText: "Filtros da capa" }).click();
  await expectLabels(main(page), ["Cod Cliente", "Nome", "CPF/CNPJ", "Telefone", "Email", "Status", "Temperatura", "Origem", "Operadora", "Plano", "Qtd de vidas", "Idades", "Mes de reajuste", "Valor pago (min)", "Valor pago (max)", "Valor proposta (min)", "Valor proposta (max)", "Regiao", "Hospital de preferencia", "Observacoes", "Busca geral"]);
  await expectColumns(main(page), ["Cod Cliente", "Cliente", "CPF/CNPJ", "Telefone", "Email", "Status", "Temperatura", "Operadora", "Plano", "Vidas", "Valor pago", "Valor proposta", "Reajuste", "Regiao", "Hospital"]);
});

test("R013 R014 R016 R017 R018 R020 R021 R022 R023 R024 R025 R026 · V02 V27 V28 V29 V30 · ficha do lead e suas janelas", async ({ page }) => {
  await open(page, `/green_crm/lead/${ids.lead}`, leadName);
  await expectLabels(page.getByRole("tablist"), ["Resumo", "Dados do cliente", "Contatos", "Vidas", "Necessidade / plano atual", "Cotações", "Vendas", "Comissões", "Histórico", "Tarefas", "Auditoria"]);
  await expectLabels(main(page), ["Valor pago atual", "Valor proposta", "Quantidade de vidas", "Próximo follow-up", "Informações capa", "Cod Cliente", "Nome / Empresa", "CPF/CNPJ", "Telefone principal", "Informações filtradas", "Qtd de vidas", "Idades", "Mês de reajuste", "Região reside", "Hospital de preferência", "Observações"]);
  const tab = async (name: string) => page.getByRole("tab", { name, exact: true }).click();
  const panel = page.getByRole("tabpanel");

  await button(page, "Editar lead").click();
  await expectLabels(dialog(page), ["Cod Cliente", "Tipo", "CPF/CNPJ", "Nome", "Razao social", "WhatsApp/Telefone", "Email", "Origem", "ID origem", "Status", "Temperatura", "Operadora atual", "Plano atual", "Tipo de plano desejado", "Qtd vidas", "Idades", "Mes reajuste", "Valor pago", "Valor proposta", "Regiao", "Hospital de preferencia", "Observacoes"]);
  await closeDialog(page);

  await tab("Dados do cliente");
  await expectLabels(panel, ["Cod Cliente", "Tipo", "Nome", "Razão social", "CPF/CNPJ", "Status", "Observações"]);

  await tab("Contatos");
  await expectColumns(panel, ["Nome", "Cargo/função", "Telefone", "Email", "Principal", "Ações"]);
  await button(panel, "Adicionar contato").click();
  await expectLabels(dialog(page), ["Nome", "Cargo/função", "Telefone", "Email", "Principal"]);
  await closeDialog(page);

  await tab("Vidas");
  await expectColumns(panel, ["Nome", "Idade", "Data nascimento", "Parentesco", "Ações"]);
  await button(panel, "Adicionar vida").click();
  await expectLabels(dialog(page), ["Nome", "Idade", "Nascimento", "Parentesco"]);
  await closeDialog(page);

  await tab("Necessidade / plano atual");
  await expectLabels(panel, ["Operadora atual", "Plano atual", "Mês de reajuste", "Vidas", "Idades", "Região", "Valor pago atual", "Valor proposta", "Hospital preferido", "Observações do lead"]);
  await tab("Cotações");
  await expectColumns(panel, ["Código", "Status", "Validade", "Opção selecionada", "Ações"]);
  await tab("Vendas");
  await expectColumns(panel, ["Código", "Data venda", "Operadora", "Plano", "Valor", "Implantação", "Fidelidade", "Status"]);
  await tab("Comissões");
  await expectColumns(panel, ["Competencia", "Venda", "Tipo", "Esperado", "Recebido", "Status"]);

  await tab("Histórico");
  await expectColumns(panel, ["Data", "Tipo", "Assunto", "Descricao", "Usuario"]);
  await button(panel, "Registrar interação").click();
  await expectLabels(dialog(page), ["Tipo", "Assunto", "Descricao"]);
  await closeDialog(page);

  await tab("Tarefas");
  await expectColumns(panel, ["Título", "Vencimento", "Responsável", "Status", "Ações"]);
  await button(panel, "Criar tarefa").click();
  await expectLabels(dialog(page), ["Título", "Vencimento", "Responsável"]);
  await closeDialog(page);

  await tab("Auditoria");
  await expectColumns(panel, ["Data", "Entidade", "Acao", "Antes", "Depois", "Usuario"]);
});

test("R045 R046 R047 R048 R049 · V17 V34 V35 V44 · cotações, comparador e janelas", async ({ page }) => {
  await open(page, "/green_crm/quotes", "Cotações");
  await expectColumns(main(page), ["Código", "Cliente", "Lead", "Status", "Válida até"]);
  await button(page, /Nova cotação/).click();
  await expectLabels(dialog(page), ["Lead", "Status", "Valida ate", "Observações", "Opção inicial da cotação", "Operadora", "Plano", "Plano texto", "Valor mensal", "Vidas", "Tipo de produto", "Acomodação", "Etiqueta", "Coparticipação", "Hospital preferido", "Atende", "Rede/hospitais", "Hospital de preferência", "Pontos positivos", "Pontos negativos"]);
  await closeDialog(page);

  await open(page, `/green_crm/quote/${ids.quote}`, /QUOTE-/);
  await expect(main(page).getByRole("link", { name: /Cotações/ })).toHaveAttribute("title", "Voltar para cotações");
  await expectLabels(main(page), ["Cliente", "Lead", "Status", "Válida até", "Valor pago atual", "Plano atual do cliente", "Observações da cotação", "Valor mensal", "Diferença (R$)", "Diferença (%)", "Tipo de produto", "Coparticipação", "Acomodação", "Hospital preferido", "Rede/hospitais", "Pontos positivos", "Pontos negativos"]);
  for (const name of [/Adicionar opção/, /Marcar enviada/, /Marcar aceita/, /Converter opção selecionada em venda/, /Selecionar/, /Editar/, /Excluir/]) await expect(button(main(page), name)).toBeVisible();
  await button(page, /Adicionar opção/).click();
  await expectLabels(dialog(page), ["Operadora", "Plano", "Plano livre", "Valor mensal", "Vidas", "Tipo de produto", "Acomodação", "Etiqueta", "Coparticipação", "Hospital preferido", "Atende", "Rede/hospitais", "Hospital de preferência", "Pontos positivos", "Pontos negativos"]);
});

test("R027 R028 R029 R034 R035 R036 R037 R040 R043 R044 R060 · V03 V19 V22 V36 · vendas, checklist e geração", async ({ page }) => {
  await open(page, "/green_crm/sales", "Vendas");
  await expectColumns(main(page), ["Código", "Cliente", "Lead", "Operadora", "Plano", "Data venda", "Valor venda", "Data implantação", "Fidelidade", "Status", "Implantação", "Checklist", "Contrato"]);
  await expect(button(page, /Importar vendidos/)).toBeVisible();

  await button(page, /Nova venda/).click();
  await expectLabels(dialog(page), ["Buscar lead", "Buscar cliente", "Cliente rapido", "Operadora", "Consultor", "Plano", "Plano livre", "Data da venda", "Valor da venda", "Data de implantacao", "Fidelidade ate", "Contrato/proposta", "Grade de comissão", "Bônus manual", "Multiplicador manual", "Status", "Implantacao", "Observacoes", "Checklist"]);
  await expect(button(dialog(page), /Prever comissão/)).toBeVisible();
  await closeDialog(page);

  const row = main(page).getByRole("row").filter({ hasText: leadName }).first();
  for (const title of ["Editar venda", "Gerar comissões", "Ver comissões", "Recalcular comissão", "Cancelar venda"]) {
    await expect(row.locator(`[title*="${title}"], :text("${title}")`).first()).toBeVisible();
  }
  await button(row, /Editar venda|Editar/).click();
  await expectLabels(dialog(page), ["Checklist de implantação"]);
  await expectColumns(dialog(page), ["Item", "Status", "Nota", "Conclusão", "Ação"]);
  await closeDialog(page);

  await button(row, "Gerar comissões").click();
  await expectLabels(dialog(page), ["Multiplicador total", "Parcela", "Competência", "Ano", "Percentual", "Valor esperado", "Tipo", "Observação"]);
});

test("R057 R058 R059 R062 · V13 V25 · comissões e baixa", async ({ page }) => {
  await open(page, "/green_crm/commissions", "Comissões");
  await expectColumns(main(page), ["Competência", "Cliente", "Venda", "Operadora", "Consultor", "Plano", "Valor venda", "Tipo", "Parcela", "%", "Esperado", "Recebido", "Diferença", "Status", "Pagamento"]);
  await expectLabels(main(page), ["Comissão prevista", "Comissão recebida", "Comissão em aberto", "Comissão vencida", "Diferença esperada x recebida", "Estornos"]);
  await expectFields(main(page), ["Somente vencidas", "Somente divergentes"]);
  // A lista tem 25 por página e os testes dividem o banco: a parcela deste cliente é buscada pelo filtro.
  await main(page).getByRole("textbox", { name: "Cliente", exact: true }).fill(leadName);
  await button(main(page).getByRole("row").filter({ hasText: leadName }).first(), "Dar baixa").click();
  await expectLabels(dialog(page), ["Valor desta baixa", "Pago em", "Forma", "Notas"]);
});

test("R067 R068 R069 R072 R073 R074 R078 R079 R080 · V12 V23 V24 V26 V49 V50 · grades, versões e regras", async ({ page }) => {
  await open(page, "/green_crm/commission_grades", "Grades de comissão");
  await expectColumns(main(page), ["Nome", "Parceiro", "Status", "Versões", "Atualizado em"]);
  await button(page, /Nova grade/).click();
  await expectLabels(dialog(page), ["Nome", "Parceiro", "Descrição", "Status"]);
  await closeDialog(page);

  await open(page, `/green_crm/commission_grade/${ids.grade}`, `Grade ${suffix}`);
  await expectColumns(main(page), ["Versão", "Vigência início", "Vigência fim", "Status", "Regras", "Vendas", "Arquivo/origem"]);
  await button(page, /Nova versão/).click();
  await expectLabels(dialog(page), ["Nome da versão", "Vigência início", "Vigência fim", "Arquivo/origem", "Observações", "Status"]);
  await closeDialog(page);

  await open(page, `/green_crm/commission_grade_version/${ids.version}`, `Versão ${suffix}`);
  await expectColumns(main(page), ["Operadora", "Produto/plano", "Tipo", "Faixa de vidas", "Comissão total", "Distribuição", "Status"]);
  await button(page, /Nova regra/).click();
  await expectLabels(dialog(page), ["Operadora (cadastrada)", "Operadora (texto livre)", "Plano (cadastrado)", "Produto/linha", "Tipo de produto", "Faixa de vidas", "Comissão total (multiplicador)", "Observações", "Status", "Distribuição das parcelas", "Nº", "Label", "Percentual", "Offset (meses)", "Observação"]);
});

test("R084 R085 R086 · V20 V38 · tarefas", async ({ page }) => {
  await open(page, "/green_crm/tasks", "Tarefas");
  await expectLabels(main(page), ["Responsável", "Status", "Prioridade", "Vencimento"]);
  await expectColumns(main(page), ["Título", "Cliente", "Lead", "Prioridade", "Status", "Responsável", "Vencimento"]);
  await button(page, /Nova tarefa/).click();
  await expectLabels(dialog(page), ["Lead", "Título", "Descrição", "Vencimento", "Prioridade", "Responsável", "Observações"]);
  await expect(dialog(page).getByLabel("Responsável").locator("option:checked")).toHaveText("Admin Teste");
  await closeDialog(page);
  await button(main(page).getByRole("row").filter({ hasText: `Tarefa ${suffix}` }), "Editar").click();
  await expectLabels(dialog(page), ["Título", "Status"]);
});

test("R090 R091 R092 · V16 V32 · banco de senhas", async ({ page }) => {
  await open(page, "/green_crm/passwords", "Banco de senhas");
  await expectFields(main(page), ["Categoria", "Responsável", "Busca"]);
  await expectColumns(main(page), ["Acesso", "Categoria", "Sistema/URL", "Login", "Senha", "Responsável", "Atualizado"]);
  await button(page, /Novo acesso/).click();
  await expectLabels(dialog(page), ["Nome do acesso", "Categoria", "Responsável", "Sistema / URL", "Usuário / Login", "Senha", "Visibilidade", "Observações"]);
});

test("R097 R098 R099 R100 R101 R102 R103 R104 R105 · V09 V10 V11 V21 V45 · anúncios e ROI", async ({ page }) => {
  await open(page, "/green_crm/ad_campaigns", /Campanhas/);
  await expectFields(main(page), ["Status", "Busca"]);
  for (const name of ["Conjuntos", "Criativos", "ROI por venda"]) await expect(main(page).getByRole("link", { name })).toBeVisible();
  await expectColumns(main(page), ["Campanha", "ID externo", "Status", "Investimento", "Leads", "CPL", "Vendas", "Comissão prevista", "ROI"]);
  await button(page, /Nova campanha/).click();
  await expectLabels(dialog(page), ["ID externo (Meta)", "Status", "Métricas", "Investimento (R$)", "Leads", "Impressões", "Alcance", "Cliques", "CPL (R$)", "CTR (%)", "Vendas vinculadas", "Comissão prevista (R$)", "ROI"]);
  await closeDialog(page);

  await open(page, "/green_crm/ad_sets", /Conjuntos/);
  await expectColumns(main(page), ["Conjunto", "Campanha", "ID externo", "Status", "Investimento", "Leads", "CPL", "Vendas"]);
  await button(page, /Novo conjunto/).click();
  await expectLabels(dialog(page), ["Campanha"]);
  await closeDialog(page);

  await open(page, "/green_crm/ads", /Criativos/);
  await expectColumns(main(page), ["Criativo", "Campanha", "Conjunto", "ID externo", "Status", "Investimento", "Leads", "Vendas", "Comissão prevista"]);
  await button(page, /Novo criativo/).click();
  await expectLabels(dialog(page), ["Campanha", "Conjunto", "Thumb do criativo (URL)"]);
  await closeDialog(page);

  await open(page, "/green_crm/roi", /ROI por venda/);
  for (const name of ["Campanhas", "Criativos"]) await expect(main(page).getByRole("link", { name })).toBeVisible();
  await expectColumns(main(page), ["Venda", "Cliente", "Operadora", "Plano", "Campanha (ID)", "Anúncio (ID)", "Valor venda", "Comissão prevista", "Data"]);
});

test("R108 R109 R110 R111 R112 R114 R115 R117 R118 · V31 V33 V37 V46 V47 V48 · configurações", async ({ page }) => {
  await open(page, "/green_crm/settings/statuses", "Configuracoes Green");
  await expectColumns(main(page), ["Ordem", "Status", "Final", "Ganho", "Perdido"]);
  await button(page, /Novo status/).click();
  await expectLabels(dialog(page), ["Titulo", "Ordem", "Flags"]);
  await closeDialog(page);

  await open(page, "/green_crm/settings/operators", "Configuracoes Green");
  await expectColumns(main(page), ["Nome", "Normalizado", "Status"]);
  await button(page, /Nova operadora/).click();
  await expectLabels(dialog(page), ["Nome", "Aliases", "Status"]);
  await closeDialog(page);

  await open(page, "/green_crm/settings/plans", "Configuracoes Green");
  await expectColumns(main(page), ["Nome", "Normalizado", "Status"]);
  await button(page, /Novo plano/).click();
  await expectLabels(dialog(page), ["Nome", "Status"]);
});

test("R030 R031 R032 R033 · V04 V05 V06 · importação e relatório em endereço próprio", async ({ page }) => {
  await open(page, "/green_crm/sales", "Vendas");
  await button(page, /Importar vendidos/).click();
  await expectLabels(dialog(page), ["Arquivo"]);
  const file = csv([HEADER, sheetRow({ client: `Importado ${suffix}`, saleDate: "10/02/2026", operator: "bradesco", value: "2.000,00", months: { 3: ["100%", "2.000,00"] } })]);
  await dialog(page).getByLabel("Arquivo").setInputFiles({ name: `paridade-${suffix}.csv`, mimeType: "text/csv", buffer: file });
  await button(dialog(page), "Gerar preview").click();
  await expectColumns(dialog(page), ["Linha", "Cliente", "Documento", "Operadora original", "Operadora normalizada", "Plano original", "Plano normalizado", "Valor venda", "Data venda", "Implantacao", "Fidelidade", "Comissao total", "Bonus", "Total legado", "Parcelas detectadas", "Total esperado calculado", "Total legado informado", "Diferenca", "Acao prevista", "Erros", "Avisos"]);
  await button(dialog(page), "Confirmar importacao").click();
  await expectLabels(dialog(page), ["Relatorio de importacao"]);
  await expectColumns(dialog(page), ["Linha", "Acao", "Entidade", "ID", "Erro", "Aviso"]);
  await dialog(page).getByRole("link", { name: "Abrir relatório em página" }).click();
  await expect(page).toHaveURL(/\/green_crm\/import_report\/\d+$/);
  await page.reload();
  await expectColumns(main(page), ["Linha", "Acao", "Entidade", "ID", "Erro", "Aviso"]);
});

test("R122 R123 R124 R125 R128 · V51 V52 V54 · leads do Meta", async ({ page }, info) => {
  await open(page, "/green_meta_leads/index", "Trafego Pago / Facebook Leads");
  await expect(page).toHaveURL(/\/green_meta_leads$/);
  await open(page, "/green_meta_leads", "Trafego Pago / Facebook Leads");
  await expectColumns(main(page), ["Captura", "Nome", "Telefone", "Email", "Regiao", "Campanha", "Formulario", "Status", "Lead Green"]);
  await button(page, `Anuncio 1 ${info.project.name}`).click();
  await expectLabels(dialog(page), ["Lead capturado — Facebook Lead Ads", "Nome", "Telefone", "Email", "Região", "Campanha", "Anúncio", "Formulário", "Facebook Lead ID", "Capturado em", "Status do processamento", "Lead no Green CRM", "Outros campos do formulário"]);
  await closeDialog(page);
  await open(page, "/green_meta_leads/settings", "Configurações — Leads Facebook");
  await expectLabels(main(page), ["Versão da Graph API", "Form IDs", "Janela de busca (dias)"]);
});

test("V43 V53 · usuários e permissões com as flags do legado", async ({ page }) => {
  await open(page, "/usuarios", "Usuários e permissões");
  await button(page, /Novo usuário/).click();
  await expectLabels(dialog(page), [
    "Green CRM:", "Acessar o Green CRM", "Gerenciar leads e tarefas", "Gerenciar vendas", "Gerenciar comissões", "Gerenciar grades de comissão (criar/editar/versionar)",
    "Recalcular comissões de vendas", "Gerenciar configurações (operadoras, planos, status)", "Ver banco de senhas", "Criar/editar senhas", "Revelar/copiar senha",
    "Leads Facebook:", "Visualizar leads do Facebook", "Executar sincronização",
  ]);
});
