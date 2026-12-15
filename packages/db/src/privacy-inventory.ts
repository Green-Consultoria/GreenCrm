/**
 * G42 · inventário de dados pessoais, finalidade, quem lê e retenção, por tabela do schema `green`.
 *
 * O teste `tests/integration/g42-inventario.test.ts` compara este arquivo com o banco migrado: tabela sem entrada,
 * coluna declarada que não existe, coluna com nome de dado pessoal sem classificação e o documento `docs/PRIVACIDADE.md`
 * desatualizado (gerado por `pnpm privacidade`) fazem a suíte falhar. Quem cria uma tabela ou coluna é obrigado a
 * decidir o que ela guarda antes de publicar.
 *
 * Não é decisão jurídica. Finalidade e retenção marcadas como "a definir" ou "proposta" esperam o responsável por
 * privacidade da Green: o sistema não tem hoje nenhuma rotina de expurgo.
 */

export type DataClass = "pessoa" | "contato" | "vidas" | "observacao" | "segredo" | "financeiro" | "auditoria" | "operacional";

/**
 * em_vigor: o sistema já faz isso; proposta: sugestão técnica, não implementada; a_definir: depende de base legal ou
 * contratual que só o responsável por privacidade fecha.
 */
export type RetentionStatus = "em_vigor" | "proposta" | "a_definir";

export interface InventoryEntry {
  table: string;
  group: string;
  /** Para que o dado existe. */
  purpose: string;
  classes: DataClass[];
  /** Colunas que carregam dado pessoal, de vidas, texto livre ou segredo, e a classe de cada uma. */
  sensitive: Record<string, DataClass>;
  /** Colunas com nome de dado pessoal que foram revisadas e não são sensíveis, com o motivo. */
  reviewed?: Record<string, string>;
  /** Quem lê, por permissão e alcance. */
  reads: string;
  retention: { rule: string; status: RetentionStatus };
}

const PEOPLE = "Pessoas e atendimento";
const SALES = "Vendas e financeiro";
const ACCESS = "Acessos e segredos";
const CHANNELS = "Meta e importação";
const TRAIL = "Auditoria e operação";
const CATALOG = "Cadastros e configuração";

const OWN_SCOPE = "quem tem a oportunidade no alcance (próprias, equipes que gerencia ou todas) e tem `green_crm_view`";
const SALE_SCOPE = "quem tem a venda no alcance de vendas ou de financeiro";
const KEPT = (what: string) => `${what} Hoje não há expurgo: a exclusão é lógica (\`deleted\`) e o dado fica no banco.`;

export const PRIVACY_INVENTORY: InventoryEntry[] = [
  // ── Pessoas e atendimento ───────────────────────────────────────────────────────────────────
  {
    table: "clients", group: PEOPLE, classes: ["pessoa", "observacao"],
    purpose: "Cadastro mestre de pessoa ou empresa que recebe proposta ou compra: identificar, deduplicar e vincular oportunidades e vendas.",
    sensitive: { name: "pessoa", legal_name: "pessoa", document_number: "pessoa", notes: "observacao" },
    reviewed: { document_type: "só o tipo (CPF ou CNPJ), sem o número" },
    reads: `${OWN_SCOPE}; na venda, quem tem a venda no alcance (a observação do cadastro sai só com alcance de carteira)`,
    retention: { rule: KEPT("Enquanto houver oportunidade ou venda ligada."), status: "a_definir" },
  },
  {
    table: "client_contacts", group: PEOPLE, classes: ["pessoa", "contato"],
    purpose: "Telefone e e-mail para falar com o cliente e achar duplicidade.",
    sensitive: { name: "pessoa", phone_original: "contato", phone_normalized: "contato", email: "contato" },
    reviewed: { role: "função do contato (ex.: sócio), sem identificação" },
    reads: `${OWN_SCOPE}; quem tem a venda no alcance vê o contato principal`,
    retention: { rule: KEPT("Enquanto o cliente existir."), status: "a_definir" },
  },
  {
    table: "leads", group: PEOPLE, classes: ["vidas", "observacao", "financeiro"],
    purpose: "Oportunidade comercial: necessidade, origem, responsável, etapa e valores propostos.",
    sensitive: { lives_qty: "vidas", ages_text: "vidas", preferred_hospital_text: "vidas", notes: "observacao", lost_reason: "observacao", current_paid_value: "financeiro", proposed_value: "financeiro" },
    reviewed: { current_plan_name: "nome comercial do plano atual", region: "cidade ou região de interesse, sem identificar pessoa" },
    reads: OWN_SCOPE,
    retention: { rule: KEPT("Enquanto o cliente existir."), status: "a_definir" },
  },
  {
    table: "lead_lives", group: PEOPLE, classes: ["vidas", "pessoa"],
    purpose: "Beneficiários da proposta: quem seria incluído, idade e parentesco, para cotar.",
    sensitive: { name: "vidas", age: "vidas", birth_date: "vidas", relationship: "vidas" },
    reads: `${OWN_SCOPE}; nenhum perfil sem alcance de carteira (financeiro, marketing, implantação) lê`,
    retention: { rule: KEPT("Enquanto a oportunidade existir."), status: "a_definir" },
  },
  {
    table: "interactions", group: PEOPLE, classes: ["observacao"],
    purpose: "Histórico de contatos e de mudanças da oportunidade.",
    sensitive: { subject: "observacao", description: "observacao", outcome: "observacao" },
    reads: `${OWN_SCOPE}; baixas de comissão só para quem vê comissões`,
    retention: { rule: KEPT("Enquanto a oportunidade existir."), status: "a_definir" },
  },
  {
    table: "tasks", group: PEOPLE, classes: ["observacao"],
    purpose: "Retornos e pendências do atendimento e da renovação.",
    sensitive: { description: "observacao", notes: "observacao" },
    reviewed: { title: "título curto da tarefa; texto livre fica em descrição e observação" },
    reads: "responsável pela tarefa, quem tem a oportunidade ou a venda ligada no alcance",
    retention: { rule: KEPT("Enquanto a oportunidade ou a venda existir."), status: "a_definir" },
  },
  {
    table: "lead_transfers", group: PEOPLE, classes: ["observacao"],
    purpose: "Quem passou a oportunidade para quem, e por quê.",
    sensitive: { reason: "observacao" },
    reads: `${OWN_SCOPE}, com permissão de transferir`,
    retention: { rule: KEPT("Enquanto a oportunidade existir."), status: "a_definir" },
  },
  {
    table: "duplicate_reviews", group: PEOPLE, classes: ["operacional"],
    purpose: "Fila de revisão de possíveis duplicidades entre clientes e oportunidades.",
    sensitive: {},
    reviewed: { matched_on: "só diz o critério (telefone, documento…), sem o valor" },
    reads: "`green_crm_transfer_leads`, no alcance dos dois registros",
    retention: { rule: KEPT("Decisões ficam como histórico da deduplicação."), status: "a_definir" },
  },
  {
    table: "quotes", group: SALES, classes: ["observacao", "financeiro"],
    purpose: "Cotações com versões, enviadas ao cliente.",
    sensitive: { notes: "observacao" },
    reads: "quem tem a oportunidade da cotação no alcance e `green_crm_view`",
    retention: { rule: KEPT("Enquanto a oportunidade existir."), status: "a_definir" },
  },
  {
    table: "quote_options", group: SALES, classes: ["vidas", "observacao", "financeiro"],
    purpose: "Opções de plano de uma cotação: valor, vidas, rede e hospitais.",
    sensitive: {
      lives_qty: "vidas", preferred_hospital_notes: "vidas", network_notes: "observacao", pros: "observacao", cons: "observacao", monthly_value: "financeiro",
    },
    reviewed: { plan_name: "nome comercial do plano", hospital_match: "indicador sim/não de compatibilidade de rede", highlight_label: "rótulo curto de destaque" },
    reads: "o mesmo da cotação",
    retention: { rule: KEPT("Enquanto a cotação existir."), status: "a_definir" },
  },

  // ── Vendas e financeiro ─────────────────────────────────────────────────────────────────────
  {
    table: "sales", group: SALES, classes: ["financeiro", "observacao"],
    purpose: "Contrato vendido: valor, vigência, consultor e implantação.",
    sensitive: { sale_value: "financeiro", notes: "observacao" },
    reviewed: { plan_name: "nome comercial do plano" },
    reads: `${SALE_SCOPE}; a observação comercial sai só com alcance de carteira`,
    retention: { rule: KEPT("Prazo contratual, fiscal e de comissionamento."), status: "a_definir" },
  },
  {
    table: "commission_installments", group: SALES, classes: ["financeiro", "observacao"],
    purpose: "Parcelas de comissão previstas e recebidas por venda.",
    sensitive: { notes: "observacao" },
    reviewed: { installment_label: "rótulo da parcela (1ª, 2ª…)", legacy_month_name: "nome do mês no sistema anterior" },
    reads: `${SALE_SCOPE} e \`green_crm_view_commissions\``,
    retention: { rule: KEPT("Prazo fiscal e contábil."), status: "a_definir" },
  },
  {
    table: "sale_implantation_checklist", group: SALES, classes: ["observacao"],
    purpose: "Itens que precisam estar prontos para o contrato entrar em vigor.",
    sensitive: { notes: "observacao" },
    reviewed: { item_key: "chave fixa do item", title: "texto padrão do item" },
    reads: "quem tem a venda no alcance; a observação do item só para quem tem `green_crm_manage_sales`",
    retention: { rule: KEPT("Enquanto a venda existir."), status: "a_definir" },
  },
  {
    table: "financial_operations", group: SALES, classes: ["financeiro"],
    purpose: "Chave de operação que impede a mesma baixa ou ajuste de entrar duas vezes.",
    sensitive: {},
    reviewed: { operation_key: "identificador gerado pela tela", message: "resultado padronizado da operação", result_id: "número do registro resultante" },
    reads: "ninguém pela API; só leitura interna para repetir a resposta de uma operação",
    retention: { rule: KEPT("Período contábil das baixas."), status: "a_definir" },
  },
  {
    table: "commission_grades", group: SALES, classes: ["financeiro"],
    purpose: "Grades de comissão por parceiro.",
    sensitive: {}, reviewed: { name: "nome da grade", partner_name: "nome da operadora ou parceiro", description: "descrição da grade" },
    reads: "`green_crm_view_commissions`", retention: { rule: "Cadastro de negócio, com versões e inativação.", status: "em_vigor" },
  },
  {
    table: "commission_grade_versions", group: SALES, classes: ["financeiro"],
    purpose: "Versões e vigência de cada grade.",
    sensitive: {}, reviewed: { version_name: "nome da versão", notes: "nota técnica da versão, sem dado de pessoa", source_file_name: "nome do arquivo de origem" },
    reads: "`green_crm_view_commissions`", retention: { rule: "Cadastro de negócio, com versões.", status: "em_vigor" },
  },
  {
    table: "commission_rules", group: SALES, classes: ["financeiro"],
    purpose: "Regras de comissão por operadora, plano, tipo e faixa de vidas.",
    sensitive: {}, reviewed: { operator_name_text: "nome da operadora", product_name: "nome do produto", lives_range_text: "faixa de vidas da regra, sem pessoa", notes: "nota técnica da regra" },
    reads: "`green_crm_view_commissions`", retention: { rule: "Cadastro de negócio, com versões.", status: "em_vigor" },
  },
  {
    table: "commission_rule_installments", group: SALES, classes: ["financeiro"],
    purpose: "Percentual e prazo de cada parcela de uma regra.",
    sensitive: {}, reviewed: { installment_label: "rótulo da parcela", notes: "nota técnica da regra" },
    reads: "`green_crm_view_commissions`", retention: { rule: "Cadastro de negócio, com versões.", status: "em_vigor" },
  },
  {
    table: "ad_campaigns", group: SALES, classes: ["financeiro"],
    purpose: "Gasto e resultado declarados por campanha, para custo por lead e retorno.",
    sensitive: {}, reviewed: { name: "nome da campanha" },
    reads: "`green_crm_view_marketing` (listas e retorno); detalhe e edição com `green_crm_manage_settings`", retention: { rule: KEPT("Prazo contábil do gasto."), status: "a_definir" },
  },
  {
    table: "ad_sets", group: SALES, classes: ["financeiro"],
    purpose: "Gasto e resultado declarados por conjunto de anúncios.",
    sensitive: {}, reviewed: { name: "nome do conjunto" },
    reads: "o mesmo de campanhas", retention: { rule: KEPT("Prazo contábil do gasto."), status: "a_definir" },
  },
  {
    table: "ads", group: SALES, classes: ["financeiro"],
    purpose: "Gasto e resultado declarados por anúncio.",
    sensitive: {}, reviewed: { name: "nome do anúncio", creative_thumb_url: "endereço da miniatura do criativo, sem pessoa" },
    reads: "o mesmo de campanhas", retention: { rule: KEPT("Prazo contábil do gasto."), status: "a_definir" },
  },

  // ── Acessos e segredos ──────────────────────────────────────────────────────────────────────
  {
    table: "profiles", group: ACCESS, classes: ["pessoa", "contato"],
    purpose: "Pessoas que entram no sistema: identidade, cargo, alcance e situação.",
    sensitive: { first_name: "pessoa", last_name: "pessoa", email: "contato" },
    reads: "a própria pessoa; administradores; nome em listas e trilhas de quem alcança o registro",
    retention: { rule: KEPT("Enquanto a pessoa for ou tiver sido responsável por algum registro: a conta é desativada, não apagada."), status: "a_definir" },
  },
  {
    table: "local_credentials", group: ACCESS, classes: ["segredo"],
    purpose: "Hash da senha no modo de acesso local (desenvolvimento e demonstração). Em produção o login é do Supabase.",
    sensitive: { password_hash: "segredo" },
    reads: "ninguém pela API; só a rota de login",
    retention: { rule: "Um hash por pessoa, substituído a cada troca de senha.", status: "em_vigor" },
  },
  {
    table: "access_roles", group: ACCESS, classes: ["operacional"],
    purpose: "Cargos: conjunto de permissões e alcance.",
    sensitive: {}, reviewed: { name: "nome do cargo" },
    reads: "administradores", retention: { rule: "Cadastro de acesso, exclusão lógica; a exclusão fica na auditoria.", status: "em_vigor" },
  },
  {
    table: "access_exceptions", group: ACCESS, classes: ["observacao"],
    purpose: "Permissão concedida a uma pessoa fora do cargo, com validade e motivo.",
    sensitive: { reason: "observacao" },
    reviewed: { key: "nome da permissão", value: "valor da permissão" },
    reads: "administradores",
    retention: { rule: KEPT("Revogadas ficam como histórico de quem concedeu e por quê."), status: "a_definir" },
  },
  {
    table: "teams", group: ACCESS, classes: ["operacional"],
    purpose: "Equipes comerciais e regra de rodízio.",
    sensitive: {}, reviewed: { name: "nome da equipe" },
    reads: "quem gerencia ou participa da equipe; administradores", retention: { rule: "Cadastro de negócio, exclusão lógica.", status: "em_vigor" },
  },
  {
    table: "team_members", group: ACCESS, classes: ["operacional"],
    purpose: "Quem está em cada equipe, desde quando, e se gerencia.",
    sensitive: {},
    reads: "quem gerencia ou participa da equipe; administradores", retention: { rule: "Vínculos encerrados ficam com a data de saída.", status: "em_vigor" },
  },
  {
    table: "password_vault", group: ACCESS, classes: ["segredo"],
    purpose: "Acessos a sistemas de terceiros guardados pela equipe (portais de operadoras).",
    sensitive: { system_url: "segredo", login_username: "segredo", encrypted_password: "segredo", notes: "segredo" },
    reads: "dono; quem recebeu acesso; o conteúdo só por `green_crm_reveal_passwords`, e cada revelação e cópia fica na auditoria. A senha é cifrada com AES-256-GCM e as chaves vêm do ambiente, nunca do banco",
    retention: { rule: KEPT("Enquanto o acesso for usado; a senha cifrada continua até a exclusão."), status: "a_definir" },
  },
  {
    table: "password_vault_access", group: ACCESS, classes: ["operacional"],
    purpose: "Quem recebeu acesso a cada senha compartilhada.",
    sensitive: {},
    reads: "dono da senha e administradores do cofre", retention: { rule: "Acompanha a senha.", status: "em_vigor" },
  },

  // ── Meta e importação ───────────────────────────────────────────────────────────────────────
  {
    table: "meta_raw_leads", group: CHANNELS, classes: ["pessoa", "contato", "vidas", "observacao"],
    purpose: "Lead do Facebook como a Meta enviou, para reprocessar e auditar a entrada.",
    sensitive: {
      full_name: "pessoa", phone_original: "contato", phone_normalized: "contato", email: "contato", extra_fields: "vidas", raw_payload: "vidas", process_message: "observacao",
    },
    reviewed: { form_name: "nome do formulário", campaign_name: "nome da campanha", ad_name: "nome do anúncio", region: "cidade ou região informada no formulário" },
    reads: "`green_meta_leads_view`; nome, telefone, e-mail e campos extras só com `green_meta_leads_contacts` ou com a oportunidade no alcance; o payload bruto não sai por nenhuma rota",
    retention: { rule: KEPT("Proposta: reduzir o payload bruto depois de processado (por exemplo, 90 dias), mantendo o vínculo com a oportunidade."), status: "a_definir" },
  },
  {
    table: "meta_webhook_events", group: CHANNELS, classes: ["operacional"],
    purpose: "Fila de eventos do webhook da Meta: identificador do lead, tentativas e erro.",
    sensitive: {}, reviewed: { lock_token: "identificador aleatório da trava de processamento" },
    reads: "ninguém pela API além de contagens e códigos",
    retention: { rule: "Proposta: apagar concluídos depois de 90 dias. Só guarda identificadores e códigos, sem dado de pessoa.", status: "proposta" },
  },
  {
    table: "meta_sync_runs", group: CHANNELS, classes: ["operacional"],
    purpose: "Execuções da sincronização manual e do resultado.",
    sensitive: {}, reviewed: { message: "resumo em contagens e códigos, sem dado de pessoa" },
    reads: "`green_meta_leads_view`", retention: { rule: "Proposta: manter 12 meses.", status: "proposta" },
  },
  {
    table: "import_batches", group: CHANNELS, classes: ["operacional", "observacao"],
    purpose: "Lote de planilha importado: arquivo, totais e decisão sobre repetição.",
    sensitive: { decision_reason: "observacao" },
    reviewed: { file_name: "nome do arquivo escolhido pela pessoa", file_hash: "impressão digital do arquivo", total_rows: "contagem", success_rows: "contagem", error_rows: "contagem", skipped_rows: "contagem" },
    reads: "quem tem permissão de importar",
    retention: { rule: KEPT("Histórico do que entrou e por quem."), status: "a_definir" },
  },
  {
    table: "import_rows", group: CHANNELS, classes: ["pessoa", "contato", "vidas", "observacao"],
    purpose: "Cada linha da planilha importada e o que aconteceu com ela, para conferir e auditar a carga.",
    sensitive: { raw_json: "pessoa", error_message: "observacao", warning_message: "observacao" },
    reads: "quem tem permissão de importar (`GET /api/imports/:id`)",
    retention: { rule: KEPT("Proposta: reduzir o conteúdo original depois da conferência da carga."), status: "a_definir" },
  },
  {
    table: "import_previews", group: CHANNELS, classes: ["pessoa", "contato"],
    purpose: "Prévia da planilha antes de confirmar: o que seria criado, atualizado ou ignorado.",
    sensitive: { rows: "pessoa" },
    reviewed: { file_name: "nome do arquivo escolhido pela pessoa", file_hash: "impressão digital do arquivo" },
    reads: "só a pessoa que enviou",
    retention: { rule: "Uma prévia não confirmada por pessoa: a seguinte a substitui; ao confirmar, as linhas são apagadas (`rows` vira vazio).", status: "em_vigor" },
  },

  // ── Auditoria e operação ────────────────────────────────────────────────────────────────────
  {
    table: "audit_logs", group: TRAIL, classes: ["auditoria", "observacao"],
    purpose: "Trilha de quem mudou o quê: de/para dos campos auditados, sem senhas nem conteúdo do cofre.",
    sensitive: { old_data: "auditoria", new_data: "auditoria" },
    reads: "`green_crm_view_audit`, dentro do alcance do registro; sem carteira a trilha da venda sai sem as observações; histórico de acessos só de administradores",
    retention: { rule: "Só de acréscimo para a API e o worker (migração 0021). Expurgo, se houver, é do dono do banco. Proposta: prazo mínimo para apurar responsabilidade, definido com o responsável.", status: "a_definir" },
  },
  {
    table: "worker_heartbeats", group: TRAIL, classes: ["operacional"],
    purpose: "Sinal de vida do processador da fila.",
    sensitive: {}, reviewed: { worker_name: "nome fixo do processo" },
    reads: "contagens e idade, em `/health/worker` e na tela da Meta",
    retention: { rule: "Uma linha por processo, sobrescrita a cada rodada.", status: "em_vigor" },
  },
  {
    table: "settings", group: CATALOG, classes: ["operacional"],
    purpose: "Parâmetros do sistema: prazos, itens de implantação, formulários da Meta.",
    sensitive: {}, reviewed: { setting_name: "nome do parâmetro", setting_value: "valor do parâmetro; nenhum segredo (os segredos ficam no ambiente)" },
    reads: "quem usa o CRM lê prazos e itens; alterar exige `green_crm_manage_settings`, e a mudança fica na auditoria", retention: { rule: "Cadastro técnico.", status: "em_vigor" },
  },
  {
    table: "sources", group: CATALOG, classes: ["operacional"],
    purpose: "Origens de lead (site, indicação, Facebook Lead Ads…).",
    sensitive: {}, reads: "quem usa o CRM", retention: { rule: "Cadastro de negócio, exclusão lógica.", status: "em_vigor" },
  },
  {
    table: "lead_statuses", group: CATALOG, classes: ["operacional"],
    purpose: "Etapas do funil.",
    sensitive: {}, reads: "quem usa o CRM", retention: { rule: "Cadastro de negócio; etapa em uso só é inativada com destino.", status: "em_vigor" },
  },
  {
    table: "operators", group: CATALOG, classes: ["operacional"],
    purpose: "Operadoras de plano de saúde.",
    sensitive: {}, reviewed: { name: "nome da operadora", normalized_name: "chave de busca da operadora", aliases: "apelidos da operadora" },
    reads: "quem usa o CRM", retention: { rule: "Cadastro de negócio, exclusão lógica.", status: "em_vigor" },
  },
  {
    table: "plans", group: CATALOG, classes: ["operacional"],
    purpose: "Planos de cada operadora.",
    sensitive: {}, reviewed: { name: "nome do plano", normalized_name: "chave de busca do plano" },
    reads: "quem usa o CRM", retention: { rule: "Cadastro de negócio, exclusão lógica.", status: "em_vigor" },
  },
];

/** Tabelas fora do schema `green` que o ambiente também guarda. */
export const OTHER_STORES = [
  { store: "green_migrations.applied", purpose: "Versões de migração aplicadas, para o `/health` recusar um banco desatualizado.", classes: "operacional", retention: "Permanente, sem dado de pessoa." },
];

/** Nomes de coluna que costumam guardar dado pessoal, de vidas, texto livre ou segredo. */
export const PII_COLUMN = /(^|_)(name|phone|email|document|notes?|description|birth|ages?|payload|raw|password|token|hash|login|username|reason|message|subject|relationship|hospital|extra|rows|url)(_|$)/;

const CLASS_LABEL: Record<DataClass, string> = {
  pessoa: "pessoa", contato: "contato", vidas: "vidas", observacao: "observação", segredo: "segredo", financeiro: "financeiro", auditoria: "auditoria", operacional: "operacional",
};
const STATUS_LABEL: Record<RetentionStatus, string> = { em_vigor: "em vigor", proposta: "proposta", a_definir: "a definir" };
const cell = (text: string) => text.replaceAll("|", "\\|").replace(/\s+/g, " ").trim();

/** O texto de `docs/PRIVACIDADE.md`. Gerado: edite as entradas acima e rode `pnpm privacidade`. */
export function renderPrivacyDocument(entries: InventoryEntry[] = PRIVACY_INVENTORY): string {
  const groups = [...new Set(entries.map((entry) => entry.group))];
  const lines: string[] = [
    "# Privacidade: dados, finalidade, acesso e retenção",
    "",
    "> Gerado de `packages/db/src/privacy-inventory.ts` por `pnpm privacidade`. O teste `g42-inventario` falha se este arquivo",
    "> ou o inventário divergirem do banco migrado. **Não é parecer jurídico**: base de tratamento, prazos e pedidos de titulares",
    "> pendem do responsável por privacidade da Green (G42, `docs/evolucao/G42.md`).",
    "",
    "## Como ler",
    "",
    "- **Sensível** quer dizer: identifica pessoa, conta vidas (beneficiários, idades, hospitais), é texto livre de atendimento ou é segredo.",
    "- **Quem lê** descreve a regra no servidor. O navegador nunca acessa as tabelas: tudo passa pela API, com a permissão, o alcance e os campos da pessoa.",
    "- **Retenção**: *em vigor* é o que o sistema já faz; *proposta* é sugestão técnica sem rotina; *a definir* depende de base legal ou contratual.",
    "  Em nenhum caso há rotina de expurgo hoje: a exclusão é lógica e o dado permanece no banco.",
    "",
    "## Por tabela",
  ];
  for (const group of groups) {
    lines.push("", `### ${group}`, "", "| Tabela | Finalidade | Dados sensíveis (coluna: classe) | Quem lê | Retenção |", "|---|---|---|---|---|");
    for (const entry of entries.filter((item) => item.group === group)) {
      const sensitive = Object.entries(entry.sensitive).map(([column, kind]) => `\`${column}\`: ${CLASS_LABEL[kind]}`).join("; ") || "nenhum";
      lines.push(`| \`${entry.table}\` | ${cell(entry.purpose)} | ${cell(sensitive)} | ${cell(entry.reads)} | **${STATUS_LABEL[entry.retention.status]}**: ${cell(entry.retention.rule)} |`);
    }
  }
  lines.push("", "### Fora do schema `green`", "", "| Onde | Finalidade | Dados | Retenção |", "|---|---|---|---|");
  for (const other of OTHER_STORES) lines.push(`| \`${other.store}\` | ${cell(other.purpose)} | ${other.classes} | ${cell(other.retention)} |`);

  const pending = entries.filter((entry) => entry.retention.status !== "em_vigor");
  lines.push(
    "",
    "## Decisões pendentes com o responsável por privacidade",
    "",
    "1. **Base de tratamento** de cada finalidade acima (execução de contrato, procedimentos preliminares, legítimo interesse, consentimento…).",
    `2. **Prazo de retenção** das ${pending.length} tabelas marcadas como *a definir* ou *proposta*: ${pending.map((entry) => `\`${entry.table}\``).join(", ")}.`,
    "3. **Pedidos de titulares** (acesso, correção, eliminação, portabilidade): não há rotina nem tela. Hoje só o dono do banco consegue atender, à mão. Definir o procedimento antes de dados reais.",
    "4. **Contato do cliente para o financeiro**: o perfil financeiro lê telefone e e-mail do cliente na venda. O plano pede \"identificação mínima\"; o G42 restringiu vidas e observações, não contatos.",
    "5. **Exportação** (`green_crm_export`): inclui vidas e observações de tudo o que a pessoa alcança; cada exportação fica na auditoria, só com os nomes dos filtros.",
    "6. **Retenção dos backups**: um backup guarda o que já foi eliminado do banco até expirar. O prazo vale tanto para o do provedor quanto para qualquer arquivo manual do ensaio de recuperação (`docs/RECUPERACAO.md`).",
    "",
    "## Cópias do dado",
    "",
    "- **Backup do provedor** (Supabase): cópia integral, com o mesmo prazo de retenção do plano contratado. Eliminar um dado do banco não o tira dos backups antes de eles expirarem.",
    "- **Planilhas exportadas** pelas pessoas: fora do controle do sistema.",
    "- **Logs de aplicação**: só método, rota sem parâmetros, status e códigos. Nenhum dado de pessoa, corpo, cabeçalho ou token (G41).",
    "- **Telemetria e pacote web**: sem dado de pessoa nem segredo (G41).",
    "",
    "## Como o acesso é restringido (e provado)",
    "",
    "- Alcance por domínio (carteira, vendas, financeiro) e permissões por ação, decididos no servidor (`apps/api/src/access.ts`, `packages/db/src/services/scope.ts`).",
    "- Papéis do banco com o mínimo (`green_api`, `green_worker`), RLS em toda tabela e auditoria só de acréscimo (G41, `tests/integration/g41-papeis-banco.test.ts`).",
    "- Varredura de marcas sentinela por perfil em toda rota de leitura: `tests/integration/g42-privacidade.test.ts`.",
    "- Segredos do cofre cifrados; chave só no ambiente; ensaio de restauração e de rotação: `docs/RECUPERACAO.md`.",
    "",
  );
  return `${lines.join("\n")}\n`;
}
