/**
 * G36: o que cada cartão do painel conta. O cartão e a lista que ele abre usam a mesma condição, então os
 * números batem e não dependem de página. Os filtros do painel valem igual nos dois lados.
 *
 * Cada bloco filtra o registro que ele conta:
 * - leads: data de criação; responsável, origem, operadora atual, status e temperatura;
 * - vendas: data da venda; consultor, operadora da venda e origem, status e temperatura do lead;
 * - comissões: vencimento e os mesmos filtros de vendas (o mesmo recorte da tela de comissões);
 * - tarefas: vencimento (só as atrasadas); responsável ou dono do lead e dados do lead;
 * - propostas: data da cotação; Meta: data da importação; os demais filtros vêm do lead ligado.
 */
import { parseDate, text, toInt } from "@green/domain";
import { Where } from "../db";
import { BusinessError } from "../errors";
import type { Viewer } from "../viewer";
import { EXPECTED_VALUE, OPEN_VALUE, RECEIVED_VALUE } from "./commission-sql";
import { leadWhere, saleWhere, taskWhere } from "./scope";

export interface DashboardFilters {
  date_from: string;
  date_to: string;
  consultant_id: number;
  source_id: number;
  operator_id: number;
  status_id: number;
  temperature: string;
}

type Input = Record<string, unknown>;

export const dashboardFilters = (input: Input): DashboardFilters => ({
  date_from: parseDate(input.date_from) ?? "",
  date_to: parseDate(input.date_to) ?? "",
  consultant_id: toInt(input.consultant_id),
  source_id: toInt(input.source_id),
  operator_id: toInt(input.operator_id),
  status_id: toInt(input.status_id),
  temperature: text(input.temperature) ?? "",
});

/** A lista recebe os filtros do painel com o prefixo "p_", para não se confundirem com os filtros dela. */
export const panelFilters = (input: Input) =>
  dashboardFilters(Object.fromEntries(Object.entries(input).filter(([key]) => key.startsWith("p_")).map(([key, value]) => [key.slice(2), value])));

export const SALES_LIVE = "not s.deleted and s.status not in ('Cancelada','Estornada')";
// O cartão e a lista usam a mesma condição. F09: o item final sozinho não conclui; vale o que o checklist derivou.
export const PENDING_IMPLANTATION = `s.status<>'Implantada' and s.implantation_status in ('nao_iniciada','pendente','em_andamento')`;
export const OPEN_TASK = "not t.deleted and t.status in ('aberta','em_andamento')";
// F18: atrasadas e hoje não se cruzam. O que venceu mais cedo hoje já está atrasado.
export const TASK_OVERDUE = "t.due_date < now()";
export const TASK_TODAY = "t.due_date::date = current_date and t.due_date >= now()";

export const SALES_FROM = "from green.sales s left join green.leads l on l.id=s.lead_id and not l.deleted";
export const TASKS_FROM = `from green.tasks t
  left join green.leads l on l.id=t.lead_id and not l.deleted
  left join green.clients c on c.id=coalesce(t.client_id, l.client_id) and not c.deleted
  left join green.profiles u on u.id=t.responsible_id and not u.deleted`;
export const QUOTES_FROM = "from green.quotes q join green.leads l on l.id=q.lead_id and not l.deleted";
export const META_FROM = "from green.meta_raw_leads m left join green.leads l on l.id=m.green_lead_id and not l.deleted";

type Columns = Partial<Record<keyof DashboardFilters, string | ((p: string) => string)>>;
const LEAD_COLUMNS: Columns = { consultant_id: "l.owner_id", source_id: "l.source_id", operator_id: "l.current_operator_id", status_id: "l.status_id", temperature: "l.temperature" };
const TASK_COLUMNS: Columns = { ...LEAD_COLUMNS, consultant_id: (p) => `t.responsible_id=${p} or l.owner_id=${p}` };
const period = (column: string): Columns => ({ date_from: column, date_to: column });

/** O alcance entra antes dos filtros da tela: eles nunca ampliam o que a pessoa vê. Devolve " and (...)...". */
function narrow(w: Where, f: DashboardFilters, reach: (w: Where) => string, columns: Columns): string {
  const clauses = [reach(w)];
  for (const [key, column] of Object.entries(columns) as [keyof DashboardFilters, NonNullable<Columns[keyof DashboardFilters]>][]) {
    const value = f[key];
    if (!value) continue;
    const date = key === "date_from" || key === "date_to";
    const p = date ? `${w.param(value)}::date` : w.param(value);
    if (typeof column === "function") clauses.push(column(p));
    else clauses.push(`${column}${key === "date_from" ? ">=" : key === "date_to" ? "<=" : "="}${p}`);
  }
  return clauses.map((c) => ` and (${c})`).join("");
}

export const leadConditions = (w: Where, viewer: Viewer, f: DashboardFilters) =>
  narrow(w, f, (x) => leadWhere(x, viewer), { ...period("l.created_at::date"), ...LEAD_COLUMNS });
export const saleConditions = (w: Where, viewer: Viewer, f: DashboardFilters) =>
  narrow(w, f, (x) => saleWhere(x, viewer), { ...period("s.sale_date"), consultant_id: "s.consultant_id", operator_id: "s.operator_id", source_id: "l.source_id", status_id: "l.status_id", temperature: "l.temperature" });
export const quoteConditions = (w: Where, viewer: Viewer, f: DashboardFilters) =>
  narrow(w, f, (x) => leadWhere(x, viewer), { ...period("q.created_at::date"), ...LEAD_COLUMNS });
export const overdueConditions = (w: Where, viewer: Viewer, f: DashboardFilters) =>
  narrow(w, f, (x) => taskWhere(x, viewer), { ...period("t.due_date::date"), ...TASK_COLUMNS });
/** "Hoje" não usa o período. */
export const todayConditions = (w: Where, viewer: Viewer, f: DashboardFilters) => narrow(w, f, (x) => taskWhere(x, viewer), TASK_COLUMNS);
/** Registro da Meta ainda sem oportunidade só conta para quem enxerga tudo. */
export const metaConditions = (w: Where, viewer: Viewer, f: DashboardFilters) =>
  narrow(w, f, (x) => (viewer.scopes.carteira === "all" ? "true" : `l.id is not null and (${leadWhere(x, viewer)})`), { ...period("m.imported_at::date"), ...LEAD_COLUMNS });

const statusIs = (title: string) => `exists (select 1 from green.lead_statuses ps where ps.id=l.status_id and not ps.deleted and ps.title='${title}')`;

/** A condição de cada cartão sobre a sua população. */
export const CARD = {
  total_leads: { list: "leads", is: "true" },
  leads_novos: { list: "leads", is: statusIs("Novo") },
  leads_quentes: { list: "leads", is: "l.temperature='quente'" },
  leads_sem_contato: { list: "leads", is: "l.last_interaction_at is null" },
  leads_qualificados: { list: "leads", is: statusIs("Qualificado") },
  conversion_rate: { list: "leads", is: `exists (select 1 from green.sales s where s.lead_id=l.id and ${SALES_LIVE})` },
  tasks_today: { list: "tasks", is: TASK_TODAY },
  overdue_tasks: { list: "tasks", is: TASK_OVERDUE },
  proposals_sent: { list: "quotes", is: "q.status in ('Enviada','Aceita')" },
  total_sales: { list: "sales", is: "true" },
  total_sale_value: { list: "sales", is: "true" },
  average_ticket: { list: "sales", is: "true" },
  pending_implantations: { list: "sales", is: PENDING_IMPLANTATION },
  meta_processed: { list: "meta", is: "m.process_status in ('created','linked')" },
  meta_errors: { list: "meta", is: "m.process_status='error'" },
  // Comissões: só as parcelas que entram na soma do cartão.
  commission_expected: { list: "commissions", is: `${EXPECTED_VALUE} <> 0` },
  commission_received: { list: "commissions", is: `${RECEIVED_VALUE} <> 0` },
  commission_open: { list: "commissions", is: `${OPEN_VALUE} <> 0` },
  commission_overdue: { list: "commissions", is: `${OPEN_VALUE} <> 0 and i.due_date < current_date` },
  commission_difference: { list: "commissions", is: `${RECEIVED_VALUE} - ${EXPECTED_VALUE} <> 0` },
} as const;

export type PanelList = (typeof CARD)[keyof typeof CARD]["list"];

/** A condição do cartão pedido por uma lista; null sem recorte. */
export function panelCard(input: Input, list: PanelList): string | null {
  const key = text(input.painel);
  if (!key) return null;
  const card = Object.hasOwn(CARD, key) ? CARD[key as keyof typeof CARD] : null;
  if (card?.list !== list) throw new BusinessError("Esse recorte do painel não vale para esta lista.", 422);
  return card.is;
}

/** Restringe a lista (já com o acesso dela) aos registros que o cartão contou. Comissões tratam à parte. */
export function restrictToPanel(w: Where, viewer: Viewer, input: Input, list: Exclude<PanelList, "commissions">): void {
  const is = panelCard(input, list);
  if (!is) return;
  const f = panelFilters(input);
  if (list === "leads") w.add(`l.id in (select l.id from green.leads l where not l.deleted${leadConditions(w, viewer, f)} and (${is}))`);
  if (list === "sales") w.add(`s.id in (select s.id ${SALES_FROM} where ${SALES_LIVE}${saleConditions(w, viewer, f)} and (${is}))`);
  if (list === "quotes") w.add(`q.id in (select q.id ${QUOTES_FROM} where not q.deleted${quoteConditions(w, viewer, f)} and (${is}))`);
  if (list === "meta") w.add(`r.id in (select m.id ${META_FROM} where not m.deleted${metaConditions(w, viewer, f)} and (${is}))`);
  if (list === "tasks") {
    const conditions = is === TASK_OVERDUE ? overdueConditions(w, viewer, f) : todayConditions(w, viewer, f);
    w.add(`t.id in (select t.id ${TASKS_FROM} where ${OPEN_TASK}${conditions} and (${is}))`);
  }
}
