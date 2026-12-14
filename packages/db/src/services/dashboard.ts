/**
 * Porte de Green::index/dashboard_data e das consultas de painel dos modelos (R001–R003).
 * Cada bloco filtra o registro que ele conta:
 * - leads: data de criação; responsável, origem, operadora atual, status e temperatura;
 * - vendas: data da venda; consultor, operadora da venda e origem, status e temperatura do lead;
 * - comissões: vencimento e os mesmos filtros de vendas (o mesmo recorte da tela de comissões);
 * - tarefas: vencimento; responsável ou dono do lead e dados do lead ("hoje" não usa o período);
 * - propostas: data da cotação; Meta: data da importação; os demais filtros vêm do lead ligado.
 */
import { Decimal } from "decimal.js";
import { can, parseDate, text, toInt } from "@green/domain";
import { Where, type Db } from "../db";
import { EXPECTED_VALUE, money, OPEN, RECEIVED_VALUE } from "./commission-sql";
import { COMMISSION_FROM, commissionScope, totals } from "./commissions";
import type { Input } from "./leads";
import { paged } from "../paging";
import { renewalList } from "./renewals";
import { leadWhere, saleWhere, taskWhere } from "./scope";
import type { Viewer } from "../viewer";

export interface DashboardFilters {
  date_from: string;
  date_to: string;
  consultant_id: number;
  source_id: number;
  operator_id: number;
  status_id: number;
  temperature: string;
}

export const dashboardFilters = (input: Input): DashboardFilters => ({
  date_from: parseDate(input.date_from) ?? "",
  date_to: parseDate(input.date_to) ?? "",
  consultant_id: toInt(input.consultant_id),
  source_id: toInt(input.source_id),
  operator_id: toInt(input.operator_id),
  status_id: toInt(input.status_id),
  temperature: text(input.temperature) ?? "",
});

type Reach = (w: Where) => string;

/** O alcance entra antes dos filtros da tela: eles nunca ampliam o que a pessoa vê. */
function scope(f: DashboardFilters, reach: Reach, columns: Partial<Record<keyof DashboardFilters, string | ((p: string) => string)>>) {
  const w = new Where();
  w.add(reach(w));
  for (const [key, column] of Object.entries(columns) as [keyof DashboardFilters, string | ((p: string) => string)][]) {
    const value = f[key];
    if (!value) continue;
    const p = key === "date_from" || key === "date_to" ? `${w.param(value)}::date` : w.param(value);
    if (typeof column === "function") w.add(column(p));
    else w.add(`${column}${key === "date_from" ? ">=" : key === "date_to" ? "<=" : "="}${p}`);
  }
  return w;
}

const LEAD_COLUMNS = { consultant_id: "l.owner_id", source_id: "l.source_id", operator_id: "l.current_operator_id", status_id: "l.status_id", temperature: "l.temperature" };
const TASK_COLUMNS = { ...LEAD_COLUMNS, consultant_id: (p: string) => `t.responsible_id=${p} or l.owner_id=${p}` };

const SALES_FROM = "from green.sales s left join green.leads l on l.id=s.lead_id and not l.deleted";
export const SALES_LIVE = "not s.deleted and s.status not in ('Cancelada','Estornada')";
export const DONE = "left join green.sale_implantation_checklist done on done.sale_id=s.id and done.item_key='implantacao_concluida' and not done.deleted";
// O cartão e a lista usam a mesma condição.
export const PENDING_IMPLANTATION = `not (s.status='Implantada' or s.implantation_status='implantada')
  and case when done.status is null then s.implantation_status in ('nao_iniciada','pendente','em_andamento') else done.status<>'concluido' end`;
const TASKS_FROM = `from green.tasks t
  left join green.leads l on l.id=t.lead_id and not l.deleted
  left join green.clients c on c.id=coalesce(t.client_id, l.client_id) and not c.deleted
  left join green.profiles u on u.id=t.responsible_id and not u.deleted`;
const OPEN_TASK = "not t.deleted and t.status in ('aberta','em_andamento')";

/** As 12 competências mais recentes e o restante somado, para a tabela fechar com os cartões. */
function withOlder(rows: any[]) {
  if (rows.length <= 12) return rows;
  const sum = (key: string) => rows.slice(12).reduce((total, r) => total.plus(r[key]), new Decimal(0)).toFixed(2);
  return [...rows.slice(0, 12), { due_year: 0, due_month: 0, expected_amount: sum("expected_amount"), received_amount: sum("received_amount"), open_amount: sum("open_amount") }];
}

export async function dashboard(db: Db, viewer: Viewer, input: Input) {
  const f = dashboardFilters(input);
  const commissions = can(viewer, "green_crm_view_commissions") && viewer.scopes.financeiro !== "none";
  const metaView = can(viewer, "green_meta_leads_view");

  const leadReach: Reach = (w) => leadWhere(w, viewer);
  const saleReach: Reach = (w) => saleWhere(w, viewer);
  const taskReach: Reach = (w) => taskWhere(w, viewer);
  const leadScope = () => scope(f, leadReach, { date_from: "l.created_at::date", date_to: "l.created_at::date", ...LEAD_COLUMNS });
  const saleScope = () =>
    scope(f, saleReach, { date_from: "s.sale_date", date_to: "s.sale_date", consultant_id: "s.consultant_id", operator_id: "s.operator_id", source_id: "l.source_id", status_id: "l.status_id", temperature: "l.temperature" });

  const lw = leadScope();
  const counts = (await db.one(
    `select count(*) as total_leads,
            count(*) filter (where st.title='Novo') as leads_novos,
            count(*) filter (where st.title='Qualificado') as leads_qualificados,
            count(*) filter (where l.temperature='quente') as leads_quentes,
            count(*) filter (where l.last_interaction_at is null) as leads_sem_contato,
            count(*) filter (where exists (select 1 from green.sales s where s.lead_id=l.id and ${SALES_LIVE})) as leads_convertidos
       from green.leads l left join green.lead_statuses st on st.id=l.status_id and not st.deleted
      where not l.deleted${lw.and()}`,
    lw.params,
  ))!;

  const sw = saleScope();
  const sales = (await db.one(
    `select count(*) as total_sales,
            coalesce(sum(s.sale_value), 0)::numeric(14,2) as total_sale_value,
            coalesce(avg(s.sale_value), 0)::numeric(14,2) as average_ticket,
            count(*) filter (where ${PENDING_IMPLANTATION}) as pending_implantations
       ${SALES_FROM} ${DONE} where ${SALES_LIVE}${sw.and()}`,
    sw.params,
  ))!;

  const commission = commissions ? await totals(db, viewer, { ...f }) : null;

  const qw = scope(f, leadReach, { date_from: "q.created_at::date", date_to: "q.created_at::date", ...LEAD_COLUMNS });
  const proposals = (await db.one(
    `select count(*) as total from green.quotes q join green.leads l on l.id=q.lead_id and not l.deleted
      where not q.deleted and q.status in ('Enviada','Aceita')${qw.and()}`,
    qw.params,
  ))!;

  const overdue = scope(f, taskReach, { date_from: "t.due_date::date", date_to: "t.due_date::date", ...TASK_COLUMNS });
  const overdueWhere = `where ${OPEN_TASK} and t.due_date < now()${overdue.and()}`;
  const overdueCount = (await db.one(`select count(*) as total ${TASKS_FROM} ${overdueWhere}`, overdue.params))!;
  const today = scope(f, taskReach, TASK_COLUMNS);
  const todayCount = (await db.one(`select count(*) as total ${TASKS_FROM} where ${OPEN_TASK} and t.due_date::date = current_date${today.and()}`, today.params))!;

  // Registro da Meta ainda sem oportunidade só conta para quem enxerga tudo.
  const metaReach: Reach = (w) => (viewer.scopes.carteira === "all" ? "true" : `l.id is not null and (${leadWhere(w, viewer)})`);
  const mw = scope(f, metaReach, { date_from: "m.imported_at::date", date_to: "m.imported_at::date", ...LEAD_COLUMNS });
  const meta = !metaView ? null : (await db.one(
    `select count(*) filter (where m.process_status in ('created','linked')) as processed,
            count(*) filter (where m.process_status='error') as errors
       from green.meta_raw_leads m left join green.leads l on l.id=m.green_lead_id and not l.deleted
      where not m.deleted${mw.and()}`,
    mw.params,
  ))!;

  // Contagem e os oito primeiros saem do banco: o painel não carrega a fila inteira.
  const renewals = await paged(db, renewalList(viewer, { ...f, fidelity_days: 90 }), { tamanho: 8 });

  const funnel = leadScope();
  const funnel_by_status = await db.query(
    `select coalesce(st.title, 'Sem status') as label, count(*) as total
       from green.leads l left join green.lead_statuses st on st.id=l.status_id and not st.deleted
      where not l.deleted${funnel.and()}
      group by coalesce(st.title, 'Sem status'), coalesce(st.sort, 999)
      order by coalesce(st.sort, 999), green.fold(coalesce(st.title, 'Sem status'))`,
    funnel.params,
  );

  const source = leadScope();
  const leads_by_source = await db.query(
    `select coalesce(so.title, 'Sem origem') as label, count(*) as total
       from green.leads l left join green.sources so on so.id=l.source_id
      where not l.deleted${source.and()}
      group by 1 order by total desc, green.fold(coalesce(so.title, 'Sem origem'))`,
    source.params,
  );

  const byOperator = saleScope();
  const sales_by_operator = await db.query(
    `select coalesce(o.name, 'Sem operadora') as label, count(*) as total_sales, coalesce(sum(s.sale_value), 0)::numeric(14,2) as total_value
       ${SALES_FROM} left join green.operators o on o.id=s.operator_id
      where ${SALES_LIVE}${byOperator.and()}
      group by 1 order by total_value desc, total_sales desc, green.fold(coalesce(o.name, 'Sem operadora'))`,
    byOperator.params,
  );

  // Os três quadros de comissão somam exatamente o que os cartões somam.
  const values = `${money(EXPECTED_VALUE)} as expected_amount, ${money(RECEIVED_VALUE)} as received_amount,
    ${money("i.expected_amount - i.received_amount", OPEN)} as open_amount`;
  const nonZero = `having sum(${EXPECTED_VALUE}) <> 0 or sum(${RECEIVED_VALUE}) <> 0`;
  const block = <T extends Record<string, any>>(select: string, join: string, group: string, order: string) => {
    const w = commissionScope(viewer, { ...f });
    return db.query<T>(`select ${select}, ${values} ${COMMISSION_FROM} ${join} where not i.deleted${w.and()} group by ${group} ${nonZero} order by ${order}`, w.params);
  };
  const commission_by_competence = withOlder(
    !commissions ? [] : await block("i.due_year::int as due_year, i.due_month::int as due_month", "", "i.due_year, i.due_month", "i.due_year desc, i.due_month desc"),
  );
  const commission_by_partner = !commissions ? [] : await block(
    "coalesce(g.name, 'Sem grade') as label, coalesce(g.partner_name, '') as partner_name",
    "left join green.commission_grades g on g.id=s.commission_grade_id", "1, 2", "expected_amount desc, 1",
  );
  const commission_by_operator = !commissions ? [] : await block(
    "coalesce(o.name, 'Sem operadora') as label", "left join green.operators o on o.id=s.operator_id", "1", "expected_amount desc, 1",
  );

  const pw = saleScope();
  const pending_implantations = await db.query(
    `select s.id, s.sale_code, s.sale_date, s.implantation_status, c.name as client_name, o.name as operator_name,
            coalesce(progress.total_items, 9) as total_items, coalesce(progress.completed_items, 0) as completed_items
       ${SALES_FROM}
       join green.clients c on c.id=s.client_id
       left join green.operators o on o.id=s.operator_id
       left join (select sale_id, count(*) as total_items, count(*) filter (where status='concluido') as completed_items
                    from green.sale_implantation_checklist where not deleted group by sale_id) progress on progress.sale_id=s.id
       ${DONE}
      where ${SALES_LIVE}${pw.and()} and ${PENDING_IMPLANTATION}
      order by s.sale_date, s.id limit 8`,
    pw.params,
  );

  const overdue_tasks = await db.query(
    `select t.id, t.title, t.due_date, t.lead_id, l.lead_code, c.name as client_name,
            nullif(trim(u.first_name || ' ' || u.last_name), '') as responsible_name
       ${TASKS_FROM} ${overdueWhere} order by t.due_date, t.id limit 8`,
    overdue.params,
  );

  return {
    filters: f,
    access: { commissions, meta: metaView },
    data: {
      total_leads: counts.total_leads,
      leads_novos: counts.leads_novos,
      leads_quentes: counts.leads_quentes,
      leads_sem_contato: counts.leads_sem_contato,
      leads_qualificados: counts.leads_qualificados,
      tasks_today: todayCount.total,
      meta_processed: meta?.processed ?? null,
      meta_errors: meta?.errors ?? null,
      proposals_sent: proposals.total,
      total_sales: sales.total_sales,
      total_sale_value: sales.total_sale_value,
      average_ticket: sales.average_ticket,
      pending_implantations: sales.pending_implantations,
      commission_expected: commission?.expected_amount_total ?? null,
      commission_received: commission?.received_amount_total ?? null,
      commission_open: commission?.open_amount_total ?? null,
      commission_overdue: commission?.overdue_amount_total ?? null,
      commission_difference: commission?.difference_amount_total ?? null,
      upcoming_renewals: renewals.total,
      overdue_tasks: overdueCount.total,
      // Leads do recorte que viraram venda: nunca passa de 100% nem conta venda sem lead.
      conversion_rate: counts.total_leads > 0 ? Math.round((counts.leads_convertidos / counts.total_leads) * 10000) / 100 : 0,
    },
    blocks: {
      funnel_by_status,
      leads_by_source,
      sales_by_operator,
      commission_by_competence,
      commission_by_partner,
      commission_by_operator,
      pending_implantations,
      upcoming_renewals: renewals.data,
      overdue_tasks,
    },
  };
}
