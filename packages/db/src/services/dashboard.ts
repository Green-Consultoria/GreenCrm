/** Porte de Green::index/dashboard_data e das consultas de painel dos modelos (R001–R003). */
import { parseDate, text, toInt } from "@green/domain";
import { Where, type Db } from "../db";
import { totals } from "./commissions";
import type { Input } from "./leads";
import { listRenewals } from "./renewals";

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

/** Cada bloco aplica os filtros em colunas diferentes, como no legado. */
function scope(f: DashboardFilters, columns: Partial<Record<keyof DashboardFilters, string | ((p: string) => string)>>) {
  const w = new Where();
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
const leadScope = (f: DashboardFilters) => scope(f, { date_from: "l.created_at::date", date_to: "l.created_at::date", ...LEAD_COLUMNS });
const saleScope = (f: DashboardFilters) =>
  scope(f, { date_from: "s.sale_date", date_to: "s.sale_date", consultant_id: "s.consultant_id", operator_id: "s.operator_id", source_id: "l.source_id", status_id: "l.status_id", temperature: "l.temperature" });

const SALES_FROM = "from green.sales s left join green.leads l on l.id=s.lead_id and not l.deleted";
const SALES_LIVE = "not s.deleted and s.status not in ('Cancelada','Estornada')";
const DONE = "left join green.sale_implantation_checklist done on done.sale_id=s.id and done.item_key='implantacao_concluida' and not done.deleted";
const sum = (condition: string, value: string) => `coalesce(sum(case when ${condition} then ${value} else 0 end), 0)::numeric(14,2)`;
const EXPECTED = sum("i.status not in ('Cancelado','Estornado')", "i.expected_amount");
const received = (statuses: string) => sum(`i.status in (${statuses})`, "i.received_amount");

export async function dashboard(db: Db, input: Input) {
  const f = dashboardFilters(input);

  const lw = leadScope(f);
  const counts = (await db.one(
    `select count(*) as total_leads,
            count(*) filter (where st.title='Novo') as leads_novos,
            count(*) filter (where st.title='Qualificado') as leads_qualificados,
            count(*) filter (where l.temperature='quente') as leads_quentes,
            count(*) filter (where l.last_interaction_at is null) as leads_sem_contato
       from green.leads l left join green.lead_statuses st on st.id=l.status_id and not st.deleted
      where not l.deleted${lw.and()}`,
    lw.params,
  ))!;

  const sw = saleScope(f);
  const sales = (await db.one(
    `select count(*) as total_sales,
            coalesce(sum(s.sale_value), 0)::numeric(14,2) as total_sale_value,
            coalesce(avg(s.sale_value), 0)::numeric(14,2) as average_ticket,
            count(*) filter (where not (s.status='Implantada' or s.implantation_status='implantada')
              and case when done.status is null then s.implantation_status in ('nao_iniciada','pendente','em_andamento') else done.status<>'concluido' end) as pending_implantations
       ${SALES_FROM} ${DONE} where ${SALES_LIVE}${sw.and()}`,
    sw.params,
  ))!;

  const commission = await totals(db, { ...f });

  const qw = scope(f, { date_from: "q.created_at::date", date_to: "q.created_at::date", ...LEAD_COLUMNS });
  const proposals = (await db.one(
    `select count(*) as total from green.quotes q join green.leads l on l.id=q.lead_id and not l.deleted
      where not q.deleted and q.status in ('Enviada','Aceita')${qw.and()}`,
    qw.params,
  ))!;

  const tasks = (await db.one(
    `select count(*) filter (where status in ('aberta','em_andamento') and due_date < now()) as overdue,
            count(*) filter (where due_date::date = current_date) as today
       from green.tasks where not deleted and ($1::int = 0 or responsible_id = $1)`,
    [f.consultant_id],
  ))!;

  const meta = (await db.one(
    `select count(*) filter (where process_status in ('created','linked')) as processed,
            count(*) filter (where process_status='error') as errors
       from green.meta_raw_leads where not deleted`,
  ))!;

  const renewals = await listRenewals(db, { ...f, fidelity_days: 90 });

  const funnel = leadScope(f);
  const funnel_by_status = await db.query(
    `select coalesce(st.title, 'Sem status') as label, count(*) as total
       from green.leads l left join green.lead_statuses st on st.id=l.status_id and not st.deleted
      where not l.deleted${funnel.and()}
      group by coalesce(st.title, 'Sem status'), coalesce(st.sort, 999)
      order by coalesce(st.sort, 999), green.fold(coalesce(st.title, 'Sem status'))`,
    funnel.params,
  );

  const source = leadScope(f);
  const leads_by_source = await db.query(
    `select coalesce(so.title, 'Sem origem') as label, count(*) as total
       from green.leads l left join green.sources so on so.id=l.source_id and not so.deleted
      where not l.deleted${source.and()}
      group by 1 order by total desc, green.fold(coalesce(so.title, 'Sem origem'))`,
    source.params,
  );

  const byOperator = saleScope(f);
  const sales_by_operator = await db.query(
    `select coalesce(o.name, 'Sem operadora') as label, count(*) as total_sales, coalesce(sum(s.sale_value), 0)::numeric(14,2) as total_value
       ${SALES_FROM} left join green.operators o on o.id=s.operator_id and not o.deleted
      where ${SALES_LIVE}${byOperator.and()}
      group by 1 order by total_value desc, total_sales desc, green.fold(coalesce(o.name, 'Sem operadora'))`,
    byOperator.params,
  );

  const cw = scope(f, {
    operator_id: "s.operator_id", consultant_id: "s.consultant_id", date_from: "i.due_date", date_to: "i.due_date",
    source_id: "l.source_id", status_id: "l.status_id", temperature: "l.temperature",
  });
  const commission_by_competence = await db.query(
    `select i.due_year::int as due_year, i.due_month::int as due_month, ${EXPECTED} as expected_amount, ${received("'Recebido','Parcial'")} as received_amount
       from green.commission_installments i
       join green.sales s on s.id=i.sale_id and not s.deleted
       join green.clients c on c.id=s.client_id and not c.deleted
       left join green.leads l on l.id=s.lead_id and not l.deleted
      where not i.deleted${cw.and()}
      group by i.due_year, i.due_month order by i.due_year desc, i.due_month desc limit 12`,
    cw.params,
  );

  // Parceiro e operadora ignoram os filtros do painel, como no legado.
  const commission_by_partner = await db.query(
    `select coalesce(g.name, 'Sem grade') as label, coalesce(g.partner_name, '') as partner_name,
            ${EXPECTED} as expected_amount, ${received("'Recebido','Parcial','Divergente'")} as received_amount
       from green.commission_installments i
       join green.sales s on s.id=i.sale_id and not s.deleted
       left join green.commission_grades g on g.id=s.commission_grade_id
      where not i.deleted group by 1, 2 order by expected_amount desc, 1`,
  );
  const commission_by_operator = await db.query(
    `select coalesce(o.name, 'Sem operadora') as label, ${EXPECTED} as expected_amount, ${received("'Recebido','Parcial','Divergente'")} as received_amount
       from green.commission_installments i
       join green.sales s on s.id=i.sale_id and not s.deleted
       left join green.operators o on o.id=s.operator_id
      where not i.deleted group by 1 order by expected_amount desc, 1`,
  );

  const pw = saleScope(f);
  const pending_implantations = await db.query(
    `select s.id, s.sale_code, s.sale_date, s.implantation_status, c.name as client_name, o.name as operator_name,
            coalesce(progress.total_items, 9) as total_items, coalesce(progress.completed_items, 0) as completed_items
       from green.sales s
       join green.clients c on c.id=s.client_id and not c.deleted
       left join green.leads l on l.id=s.lead_id and not l.deleted
       left join green.operators o on o.id=s.operator_id and not o.deleted
       left join (select sale_id, count(*) as total_items, count(*) filter (where status='concluido') as completed_items
                    from green.sale_implantation_checklist where not deleted group by sale_id) progress on progress.sale_id=s.id
       ${DONE}
      where ${SALES_LIVE}${pw.and()}
        and (s.implantation_status in ('nao_iniciada','pendente','em_andamento') or done.status<>'concluido')
      order by s.sale_date, s.id limit 8`,
    pw.params,
  );

  const tw = scope(f, {
    date_from: "t.due_date::date", date_to: "t.due_date::date", consultant_id: (p) => `t.responsible_id=${p} or l.owner_id=${p}`,
    source_id: "l.source_id", operator_id: "l.current_operator_id", status_id: "l.status_id", temperature: "l.temperature",
  });
  const overdue_tasks = await db.query(
    `select t.id, t.title, t.due_date, t.lead_id, l.lead_code, c.name as client_name,
            nullif(trim(u.first_name || ' ' || u.last_name), '') as responsible_name
       from green.tasks t
       join green.leads l on l.id=t.lead_id and not l.deleted
       join green.clients c on c.id=l.client_id and not c.deleted
       left join green.profiles u on u.id=t.responsible_id and not u.deleted
      where not t.deleted and t.status in ('aberta','em_andamento') and t.due_date < now()${tw.and()}
      order by t.due_date, t.id limit 8`,
    tw.params,
  );

  return {
    filters: f,
    data: {
      total_leads: counts.total_leads,
      leads_novos: counts.leads_novos,
      leads_quentes: counts.leads_quentes,
      leads_sem_contato: counts.leads_sem_contato,
      leads_qualificados: counts.leads_qualificados,
      tasks_today: tasks.today,
      meta_processed: meta.processed,
      meta_errors: meta.errors,
      proposals_sent: proposals.total,
      total_sales: sales.total_sales,
      total_sale_value: sales.total_sale_value,
      average_ticket: sales.average_ticket,
      pending_implantations: sales.pending_implantations,
      commission_expected: commission.expected_amount_total,
      commission_received: commission.received_amount_total,
      commission_open: commission.open_amount_total,
      commission_overdue: commission.overdue_amount_total,
      commission_difference: commission.difference_amount_total,
      upcoming_renewals: renewals.length,
      overdue_tasks: tasks.overdue,
      conversion_rate: counts.total_leads > 0 ? Math.round((sales.total_sales / counts.total_leads) * 10000) / 100 : 0,
    },
    blocks: {
      funnel_by_status,
      leads_by_source,
      sales_by_operator,
      commission_by_competence,
      commission_by_partner,
      commission_by_operator,
      pending_implantations,
      upcoming_renewals: renewals.slice(0, 8),
      overdue_tasks,
    },
  };
}
