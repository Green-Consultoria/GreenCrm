/**
 * De cada ID do inventário para o arquivo que o implementa, o caso de teste que o comprova e as
 * chamadas que esse caso precisa ter feito. scripts/evidencias.mjs só marca "validado" quando o
 * caso passou e todas as chamadas foram observadas.
 */

const web = (name) => `apps/web/src/pages/${name}.tsx`;
const route = (name) => `apps/api/src/routes/${name}.ts`;
const api = (name) => `tests/integration/${name}.test.ts`;
const nav = (name) => `tests/e2e/${name}.spec.ts`;

const PAR = nav("paridade-telas");
const J0102 = api("j01-j02-ficha");
const J0409 = api("j04-j09-jornadas");
const J05 = api("j05-cotacao-venda");
const J06 = api("j06-grades");
const J07 = api("j07-comissoes");
const J08 = api("j08-importacao");
const J09 = api("j09-gestao");
const J10 = api("j10-cofre");
const J11 = api("j11-meta");
const EXTRA = api("r-acoes-complementares");

/** [destino, teste, trecho do nome do caso, chamadas observadas] */
export const ROTAS = {
  R001: [web("dashboard"), PAR, "R001 R002 R003", ["GET /green_crm", "GET /api/dashboard"]],
  R002: ["apps/web/src/app.tsx", PAR, "R001 R002 R003", ["GET /green_crm/index"]],
  R003: [route("management"), J09, "calcula indicadores e blocos", ["GET /api/dashboard"]],
  R004: [web("renewals"), PAR, "R004 R005 R006", ["GET /green_crm/renewals"]],
  R005: [route("management"), J09, "filtros de mês, operadora", ["GET /api/renewals"]],
  R006: [route("management"), J09, "o follow-up criado vira tarefa", ["POST /api/renewals/followup"]],
  R007: [web("data-quality"), PAR, "R007 R008", ["GET /green_crm/data_quality"]],
  R008: [route("management"), J09, "classifica por gravidade", ["GET /api/data-quality"]],
  R009: [web("kanban"), PAR, "R009 R010", ["GET /green_crm/kanban", "GET /api/kanban"]],
  R010: [route("tasks"), nav("j03-funil"), "J03", ["POST /api/kanban/move"]],
  R011: [web("leads"), PAR, "R011 R012", ["GET /green_crm/leads"]],
  R012: [route("leads"), J0102, "cadastra PJ e aplica os filtros", ["GET /api/leads"]],
  R013: [web("lead-modals"), PAR, "R013 R014", ["GET /api/leads/:id/form"]],
  R014: [route("leads"), J0102, "cadastra PF, gera códigos", ["POST /api/leads"]],
  R015: [route("leads"), J0102, "exclui logicamente", ["DELETE /api/leads/:id"]],
  R016: [web("lead-record"), PAR, "R013 R014", ["GET /green_crm/lead/:id", "GET /api/leads/:id"]],
  R017: [web("lead-modals"), PAR, "R013 R014", ["GET /api/leads/:id"]],
  R018: [route("leads"), J0102, "mantém contatos, vidas", ["POST /api/contacts"]],
  R019: [route("leads"), J0102, "mantém contatos, vidas", ["DELETE /api/contacts/:id"]],
  R020: [web("lead-modals"), PAR, "R013 R014", ["GET /api/leads/:id"]],
  R021: [route("leads"), J0102, "mantém contatos, vidas", ["POST /api/leads/:id/lives"]],
  R022: [web("lead-modals"), PAR, "R013 R014", ["GET /api/leads/:id"]],
  R023: [route("leads"), J0102, "mantém contatos, vidas", ["POST /api/leads/:id/interactions"]],
  R024: [web("lead-modals"), PAR, "R013 R014", ["GET /api/leads/:id"]],
  R025: [route("leads"), J0102, "mantém contatos, vidas", ["POST /api/leads/:id/tasks"]],
  R026: [route("leads"), J0102, "mantém contatos, vidas", ["POST /api/tasks/:id/complete"]],
  R027: [web("sales"), PAR, "R027 R028", ["GET /green_crm/sales"]],
  R028: [route("commerce"), PAR, "R027 R028", ["GET /api/sales"]],
  R029: [web("sales"), PAR, "R027 R028", ["GET /api/sales/form"]],
  R030: [web("import-modal"), PAR, "R030 R031", ["GET /api/sales"]],
  R031: [route("imports"), J08, "xlsx: prévia não grava", ["POST /api/imports/preview"]],
  R032: [route("imports"), J08, "xlsx: prévia não grava", ["POST /api/imports/preview/:uuid/confirm"]],
  R033: [web("import-modal"), PAR, "R030 R031", ["GET /green_crm/import_report/:id", "GET /api/imports/:id"]],
  R034: [route("commerce"), EXTRA, "R034 R035", ["GET /api/sales/search-leads"]],
  R035: [route("commerce"), EXTRA, "R034 R035", ["POST /api/sales/search-leads"]],
  R036: [route("commerce"), EXTRA, "R034 R035", ["GET /api/sales/search-clients"]],
  R037: [route("commerce"), EXTRA, "R034 R035", ["POST /api/sales/search-clients"]],
  R038: [route("commerce"), J05, "cria venda direta", ["POST /api/sales"]],
  R039: [route("commerce"), J05, "cria venda direta", ["POST /api/sales/:id/cancel"]],
  R040: [route("commerce"), J06, "prévia informa no_grade", ["POST /api/sales/preview-commission"]],
  R041: [route("commerce"), J07, "recalcular exige permissão", ["POST /api/sales/:id/recalculate"]],
  R042: [web("sales"), J05, "converte a partir do lead", ["GET /api/sales/form"]],
  R043: [route("commerce"), J05, "cria venda direta", ["GET /api/sales/:id/checklist"]],
  R044: [route("commerce"), J05, "cria venda direta", ["POST /api/checklist/:id"]],
  R045: [web("quotes"), PAR, "R045 R046", ["GET /green_crm/quotes"]],
  R046: [route("commerce"), PAR, "R045 R046", ["GET /api/quotes"]],
  R047: [web("quotes"), PAR, "R045 R046", ["GET /green_crm/quote/:id", "GET /api/quotes/:id"]],
  R048: [web("quotes"), PAR, "R045 R046", ["GET /api/quotes"]],
  R049: [web("quotes"), PAR, "R045 R046", ["GET /api/quotes/:id"]],
  R050: [route("commerce"), J05, "cria cotação com duas opções", ["POST /api/quotes"]],
  R051: [route("commerce"), J05, "cria cotação com duas opções", ["POST /api/quote-options"]],
  R052: [route("commerce"), EXTRA, "R052", ["DELETE /api/quote-options/:id"]],
  R053: [route("commerce"), J05, "seleciona a segunda", ["POST /api/quote-options/:id/select"]],
  R054: [route("commerce"), J05, "seleciona a segunda", ["POST /api/quotes/:id/send"]],
  R055: [route("commerce"), J05, "seleciona a segunda", ["POST /api/quotes/:id/accept"]],
  R056: [route("commerce"), J05, "converte a opção selecionada", ["POST /api/quotes/:id/convert"]],
  R057: [web("commissions"), PAR, "R057 R058", ["GET /green_crm/commissions"]],
  R058: [route("commerce"), J07, "gera três parcelas", ["GET /api/commissions"]],
  R059: [route("commerce"), J07, "gera três parcelas", ["GET /api/commissions/summary"]],
  R060: [web("sales"), PAR, "R027 R028", ["GET /api/sales/:id/commissions"]],
  R061: [route("commerce"), J07, "geração manual", ["POST /api/commissions/generate"]],
  R062: [web("commissions"), PAR, "R057 R058", ["GET /api/commissions"]],
  R063: [route("commerce"), J07, "baixa parcial", ["POST /api/commissions/:id/payment"]],
  R064: [route("commerce"), J07, "ajuste manual", ["POST /api/commissions/:id/cancel"]],
  R065: [route("commerce"), J07, "ajuste manual", ["POST /api/commissions/:id/reverse"]],
  R066: [route("commerce"), J07, "ajuste manual", ["POST /api/commissions/adjustment"]],
  R067: [web("grades"), PAR, "R067 R068", ["GET /green_crm/commission_grades"]],
  R068: [route("grades"), PAR, "R067 R068", ["GET /api/grades"]],
  R069: [web("grades"), PAR, "R067 R068", ["GET /api/grades"]],
  R070: [route("grades"), J06, "gerenciar exige a flag estrita", ["POST /api/grades"]],
  R071: [route("grades"), EXTRA, "R071 R080", ["POST /api/grades/:id/inactivate"]],
  R072: [web("grades"), PAR, "R067 R068", ["GET /green_crm/commission_grade/:id"]],
  R073: [route("grades"), PAR, "R067 R068", ["GET /api/grades/:id"]],
  R074: [web("grades"), PAR, "R067 R068", ["GET /api/grades/:id"]],
  R075: [route("grades"), J06, "duplica a versão", ["POST /api/grade-versions"]],
  R076: [route("grades"), J06, "duplica a versão", ["POST /api/grade-versions/:id/duplicate"]],
  R077: [route("grades"), J06, "empate de vigência", ["POST /api/grade-versions/:id/inactivate"]],
  R078: [web("grades"), PAR, "R067 R068", ["GET /green_crm/commission_grade_version/:id"]],
  R079: [route("grades"), PAR, "R067 R068", ["GET /api/grade-versions/:id"]],
  R080: [route("grades"), EXTRA, "R071 R080", ["GET /api/grade-rules/:id"]],
  R081: [route("grades"), J06, "duplica a versão", ["POST /api/grade-rules"]],
  R082: [route("grades"), EXTRA, "R071 R080", ["DELETE /api/grade-rules/:id"]],
  R083: [route("grades"), EXTRA, "R071 R080", ["POST /api/grade-rules/:id/inactivate"]],
  R084: [web("tasks"), PAR, "R084 R085", ["GET /green_crm/tasks"]],
  R085: [route("tasks"), J0409, "os mesmos IDs", ["GET /api/tasks"]],
  R086: [web("tasks"), PAR, "R084 R085", ["GET /api/tasks/options"]],
  R087: [route("tasks"), J09, "lista tarefas atrasadas", ["POST /api/tasks"]],
  R088: [route("tasks"), J0409, "os mesmos IDs", ["POST /api/tasks/:id/status"]],
  R089: [route("tasks"), EXTRA, "R089", ["DELETE /api/tasks/:id"]],
  R090: [web("passwords"), PAR, "R090 R091", ["GET /green_crm/passwords"]],
  R091: [route("passwords"), J10, "grava cifrado", ["GET /api/passwords"]],
  R092: [web("passwords"), J10, "grava cifrado", ["GET /api/passwords/:id"]],
  R093: [route("passwords"), J10, "grava cifrado", ["POST /api/passwords"]],
  R094: [route("passwords"), J10, "revela sem cache", ["POST /api/passwords/:id/reveal"]],
  R095: [route("passwords"), J10, "revela sem cache", ["POST /api/passwords/:id/copy"]],
  R096: [route("passwords"), J10, "exclui logicamente", ["DELETE /api/passwords/:id"]],
  R097: [web("ads"), PAR, "R097 R098", ["GET /green_crm/ad_campaigns"]],
  R098: [route("management"), J09, "cria, filtra, edita e exclui", ["GET /api/ads/campaign"]],
  R099: [web("ads"), PAR, "R097 R098", ["GET /green_crm/ad_sets"]],
  R100: [route("management"), J09, "cria, filtra, edita e exclui", ["GET /api/ads/adset"]],
  R101: [web("ads"), PAR, "R097 R098", ["GET /green_crm/ads"]],
  R102: [route("management"), J09, "cria, filtra, edita e exclui", ["GET /api/ads/ad"]],
  R103: [web("ads"), PAR, "R097 R098", ["GET /green_crm/roi"]],
  R104: [route("management"), J09, "ROI por venda", ["GET /api/ads/roi"]],
  R105: [web("ads"), J09, "cria, filtra, edita e exclui", ["GET /api/ads/campaign/:id"]],
  R106: [route("management"), J09, "cria, filtra, edita e exclui", ["POST /api/ads/campaign", "POST /api/ads/adset", "POST /api/ads/ad"]],
  R107: [route("management"), J09, "cria, filtra, edita e exclui", ["DELETE /api/ads/ad/:id"]],
  R108: [web("settings"), PAR, "R108 R109", ["GET /green_crm/settings/statuses"]],
  R109: [web("settings"), PAR, "R108 R109", ["GET /green_crm/settings/operators"]],
  R110: [web("settings"), PAR, "R108 R109", ["GET /green_crm/settings/plans"]],
  R111: [route("catalog"), PAR, "R108 R109", ["GET /api/settings/statuses"]],
  R112: [web("settings"), PAR, "R108 R109", ["GET /api/settings/statuses"]],
  R113: [route("catalog"), J0102, "normaliza operadoras", ["POST /api/settings/statuses"]],
  R114: [route("catalog"), PAR, "R108 R109", ["GET /api/settings/operators"]],
  R115: [web("settings"), PAR, "R108 R109", ["GET /api/settings/operators"]],
  R116: [route("catalog"), J0102, "normaliza operadoras", ["POST /api/settings/operators"]],
  R117: [route("catalog"), J0102, "normaliza operadoras", ["GET /api/settings/plans"]],
  R118: [web("settings"), PAR, "R108 R109", ["GET /api/settings/plans"]],
  R119: [route("catalog"), J0102, "normaliza operadoras", ["POST /api/settings/plans"]],
  R120: [route("meta"), J11, "verifica a assinatura do GET", ["GET /green_meta_leads/webhook"]],
  R121: [route("meta"), J11, "valida os bytes originais", ["POST /green_meta_leads/webhook"]],
  R122: [web("meta"), PAR, "R122 R123", ["GET /green_meta_leads"]],
  R123: ["apps/web/src/app.tsx", PAR, "R122 R123", ["GET /green_meta_leads/index"]],
  R124: [route("meta"), J11, "lista sem o payload", ["GET /api/meta/leads"]],
  R125: [web("meta"), J11, "lista sem o payload", ["GET /api/meta/leads/:id"]],
  R126: [route("meta"), J11, "sincroniza os formulários", ["POST /api/meta/sync"]],
  R127: [route("meta"), J11, "reprocessa um registro", ["POST /api/meta/reprocess"]],
  R128: [web("meta"), PAR, "R122 R123", ["GET /green_meta_leads/settings"]],
  R129: [route("meta"), J11, "sincroniza os formulários", ["POST /api/meta/settings"]],
};

/** Views: conteúdo conferido no navegador pelo caso de paridade que cita o ID. */
const views = {
  dashboard: ["V01", "V07", "V39"],
  "lead-record": ["V02"],
  sales: ["V03", "V19", "V22", "V36"],
  "import-modal": ["V04", "V05", "V06"],
  kanban: ["V08"],
  ads: ["V09", "V10", "V11", "V21", "V45"],
  grades: ["V12", "V23", "V24", "V26", "V49", "V50"],
  commissions: ["V13", "V25"],
  "data-quality": ["V14"],
  leads: ["V15"],
  passwords: ["V16", "V32"],
  quotes: ["V17", "V34", "V35", "V44"],
  renewals: ["V18"],
  tasks: ["V20", "V38"],
  "lead-modals": ["V27", "V28", "V29", "V30"],
  settings: ["V31", "V33", "V37", "V46", "V47", "V48"],
  users: ["V43", "V53"],
  meta: ["V51", "V52", "V54"],
};
export const VIEWS = Object.fromEntries(Object.entries(views).flatMap(([page, ids]) => ids.map((id) => [id, [web(page), PAR, id, []]])));

/**
 * Fora do escopo por decisão do responsável (12/12/2026): o legado nunca renderiza estes arquivos.
 * Ficam com status "dispensado" e não contam como implementados.
 */
export const DISPENSADOS = Object.fromEntries(
  [["V40", "pending_commissions"], ["V41", "recent_leads"], ["V42", "recent_sales"]].map(([id, name]) => [
    id,
    `Dispensado por decisão de escopo do responsável em 2026-12-12, sem implementação: referencia/plugins/Green_crm/Views/partials/${name}.php ` +
      "não é incluído por nenhum controller ou view do legado (código morto).",
  ]),
);

/** Jornadas: [destino, teste principal, [[arquivo, trecho], …], ressalva]. Todos os casos casados precisam passar. */
export const JORNADAS = {
  J01: ["apps/api/src/auth.ts", nav("j01-acesso"), [[nav("j01-acesso"), "J01"], [J0102, "J01 · acesso"], [api("j01-usuarios"), "J01"]], "Autenticação local; o login pelo Supabase Auth não foi exercitado."],
  J02: [web("lead-record"), nav("j02-ficha"), [[nav("j02-ficha"), "J02"], [J0102, "J02 · cadastro"]]],
  J03: [web("kanban"), nav("j03-funil"), [[nav("j03-funil"), "J03"]]],
  J04: ["packages/db/src/services/tasks.ts", J0409, [[J0409, "J04 ·"], [nav("j09-gestao"), "J04 e J09"]]],
  J05: ["packages/db/src/services/quotes.ts", J05, [[J05, "J05 ·"], [nav("j05-cotacao-venda"), "J05"]]],
  J06: ["packages/db/src/services/grades.ts", J06, [[J06, "J06 ·"], [nav("j07-comissoes"), "J06/J07"]]],
  J07: ["packages/db/src/services/commissions.ts", J07, [[J07, "J07 ·"], [nav("j07-comissoes"), "J06/J07"]], "Recalcular mantém as recebidas, mas recria a agenda inteira (D-007)."],
  J08: ["packages/db/src/services/imports.ts", J08, [[J08, "J08 ·"], [nav("j08-importacao"), "J08"]]],
  J09: ["packages/db/src/services/quality.ts", J0409, [[J0409, "J09 ·"], [J09, "J09 · dados pendentes"], [J09, "J09 · anúncios"], [nav("j09-gestao"), "J09 · pendências"]]],
  J10: ["packages/db/src/services/passwords.ts", J10, [[J10, "J10 ·"], [nav("j10-cofre"), "J10"]]],
  J11: ["packages/db/src/services/meta.ts", J11, [[J11, "J11 ·"], [nav("j11-meta"), "J11"]], "Graph API simulada localmente; nenhuma chamada à Meta real."],
  J12: ["packages/db/src/migration/legacy.ts", api("j12-migracao"), [[api("j12-migracao"), "J12 ·"]], "Base sintética; uma exportação real do sistema antigo ainda não foi ensaiada."],
};
