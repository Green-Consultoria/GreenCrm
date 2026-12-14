/**
 * Porte de Green::index/dashboard_data e das consultas de painel dos modelos (R001–R003).
 * O que cada cartão conta está em ./panel.ts, que as listas abertas pelos cartões também usam.
 */
import { Decimal } from "decimal.js";
import { can } from "@green/domain";
import { Where, type Db } from "../db";
import type { Viewer } from "../viewer";
import { localNow } from "./calendar";
import { EXPECTED_VALUE, money, OPEN, RECEIVED_VALUE } from "./commission-sql";
import { COMMISSION_FROM, commissionScope, totals } from "./commissions";
import type { Input } from "./leads";
import { paged } from "../paging";
import {
  CARD, dashboardFilters, leadConditions, metaConditions, META_FROM, OPEN_TASK, overdueConditions, PENDING_IMPLANTATION,
  quoteConditions, QUOTES_FROM, saleConditions, SALES_FROM, SALES_LIVE, TASKS_FROM, todayConditions,
} from "./panel";
import { renewalList } from "./renewals";

export { PENDING_IMPLANTATION, SALES_LIVE };

/** As 12 competências mais recentes e o restante somado, para a tabela fechar com os cartões. */
function withOlder(rows: any[]) {
  if (rows.length <= 12) return rows;
  const sum = (key: string) => rows.slice(12).reduce((total, r) => total.plus(r[key]), new Decimal(0)).toFixed(2);
  return [...rows.slice(0, 12), { due_year: 0, due_month: 0, expected_amount: sum("expected_amount"), received_amount: sum("received_amount"), open_amount: sum("open_amount") }];
}

export async function dashboard(db: Db, viewer: Viewer, input: Input) {
  const f = dashboardFilters(input);
  // O que a pessoa não pode ver não vai na resposta: nem o indicador zerado, nem o valor.
  const seesLeads = viewer.scopes.carteira !== "none";
  const seesSales = viewer.scopes.vendas !== "none";
  const commissions = can(viewer, "green_crm_view_commissions") && viewer.scopes.financeiro !== "none";
  const metaView = can(viewer, "green_meta_leads_view");

  const count = async (from: string, live: string, conditions: (w: Where) => string, is: string) => {
    const w = new Where();
    const filtered = conditions(w);
    return (await db.one(`select count(*) as total ${from} where ${live}${filtered} and (${is})`, w.params))!.total as number;
  };

  const lw = new Where();
  const leadFilter = leadConditions(lw, viewer, f);
  const counts = !seesLeads ? null : (await db.one(
    `select count(*) as total_leads,
            count(*) filter (where ${CARD.leads_novos.is}) as leads_novos,
            count(*) filter (where ${CARD.leads_qualificados.is}) as leads_qualificados,
            count(*) filter (where ${CARD.leads_quentes.is}) as leads_quentes,
            count(*) filter (where ${CARD.leads_sem_contato.is}) as leads_sem_contato,
            count(*) filter (where ${CARD.conversion_rate.is}) as leads_convertidos
       from green.leads l where not l.deleted${leadFilter}`,
    lw.params,
  ))!;

  const sw = new Where();
  const saleFilter = saleConditions(sw, viewer, f);
  const sales = !seesSales ? null : (await db.one(
    `select count(*) as total_sales,
            count(*) filter (where s.lead_id is null) as direct_sales,
            coalesce(sum(s.sale_value), 0)::numeric(14,2) as total_sale_value,
            avg(s.sale_value)::numeric(14,2) as average_ticket,
            count(*) filter (where ${PENDING_IMPLANTATION}) as pending_implantations
       ${SALES_FROM} where ${SALES_LIVE}${saleFilter}`,
    sw.params,
  ))!;

  const commission = commissions ? await totals(db, viewer, { ...f }) : null;
  const proposals = !seesLeads ? null : await count(QUOTES_FROM, "not q.deleted", (w) => quoteConditions(w, viewer, f), CARD.proposals_sent.is);
  const overdueCount = await count(TASKS_FROM, OPEN_TASK, (w) => overdueConditions(w, viewer, f), CARD.overdue_tasks.is);
  const todayCount = await count(TASKS_FROM, OPEN_TASK, (w) => todayConditions(w, viewer, f), CARD.tasks_today.is);

  const meta = !metaView ? null : {
    processed: await count(META_FROM, "not m.deleted", (w) => metaConditions(w, viewer, f), CARD.meta_processed.is),
    errors: await count(META_FROM, "not m.deleted", (w) => metaConditions(w, viewer, f), CARD.meta_errors.is),
  };

  // Contagem e os oito primeiros saem do banco: o painel não carrega a fila inteira.
  const renewals = await paged(db, renewalList(viewer, { ...f, fidelity_days: 90 }), { tamanho: 8 });

  const leadBlock = <T extends Record<string, any>>(select: string, join: string, group: string, order: string) => {
    const w = new Where();
    const conditions = leadConditions(w, viewer, f);
    return db.query<T>(`select ${select} from green.leads l ${join} where not l.deleted${conditions} group by ${group} order by ${order}`, w.params);
  };
  const funnel_by_status = !seesLeads ? null : await leadBlock(
    "coalesce(st.title, 'Sem status') as label, count(*) as total",
    "left join green.lead_statuses st on st.id=l.status_id and not st.deleted",
    "coalesce(st.title, 'Sem status'), coalesce(st.sort, 999)", "coalesce(st.sort, 999), green.fold(coalesce(st.title, 'Sem status'))",
  );
  const leads_by_source = !seesLeads ? null : await leadBlock(
    "coalesce(so.title, 'Sem origem') as label, count(*) as total",
    "left join green.sources so on so.id=l.source_id", "1", "total desc, green.fold(coalesce(so.title, 'Sem origem'))",
  );

  const bo = new Where();
  const operatorFilter = saleConditions(bo, viewer, f);
  const sales_by_operator = !seesSales ? null : await db.query(
    `select coalesce(o.name, 'Sem operadora') as label, count(*) as total_sales, coalesce(sum(s.sale_value), 0)::numeric(14,2) as total_value
       ${SALES_FROM} left join green.operators o on o.id=s.operator_id
      where ${SALES_LIVE}${operatorFilter}
      group by 1 order by total_value desc, total_sales desc, green.fold(coalesce(o.name, 'Sem operadora'))`,
    bo.params,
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

  const pw = new Where();
  const pendingFilter = saleConditions(pw, viewer, f);
  const pending_implantations = !seesSales ? null : await db.query(
    `select s.id, s.sale_code, s.sale_date, s.implantation_status, c.name as client_name, o.name as operator_name,
            coalesce(progress.total_items, 9) as total_items, coalesce(progress.completed_items, 0) as completed_items
       ${SALES_FROM}
       join green.clients c on c.id=s.client_id
       left join green.operators o on o.id=s.operator_id
       left join (select sale_id, count(*) as total_items, count(*) filter (where status='concluido') as completed_items
                    from green.sale_implantation_checklist where not deleted group by sale_id) progress on progress.sale_id=s.id
      where ${SALES_LIVE}${pendingFilter} and ${PENDING_IMPLANTATION}
      order by s.sale_date, s.id limit 8`,
    pw.params,
  );

  const ow = new Where();
  const overdueFilter = overdueConditions(ow, viewer, f);
  const overdue_tasks = await db.query(
    `select t.id, t.title, t.due_date, t.lead_id, l.lead_code, c.name as client_name,
            nullif(trim(u.first_name || ' ' || u.last_name), '') as responsible_name
       ${TASKS_FROM} where ${OPEN_TASK}${overdueFilter} and (${CARD.overdue_tasks.is}) order by t.due_date, t.id limit 8`,
    ow.params,
  );

  // Cada chave só existe para quem pode ver o indicador.
  const only = <T extends object>(allowed: boolean, value: () => T): Partial<T> => (allowed ? value() : {});
  return {
    filters: f,
    updated_at: await localNow(db),
    access: { leads: seesLeads, sales: seesSales, commissions, meta: metaView },
    data: {
      tasks_today: todayCount,
      overdue_tasks: overdueCount,
      upcoming_renewals: renewals.total,
      ...only(seesLeads, () => ({
        total_leads: counts!.total_leads,
        leads_novos: counts!.leads_novos,
        leads_quentes: counts!.leads_quentes,
        leads_sem_contato: counts!.leads_sem_contato,
        leads_qualificados: counts!.leads_qualificados,
        converted_leads: counts!.leads_convertidos,
        // Leads do recorte que viraram venda: nunca passa de 100% nem conta venda sem lead. Sem leads, não há taxa.
        conversion_rate: counts!.total_leads > 0 ? Math.round((counts!.leads_convertidos / counts!.total_leads) * 10000) / 100 : null,
        proposals_sent: proposals!,
      })),
      ...only(seesSales, () => ({
        total_sales: sales!.total_sales,
        // Venda sem oportunidade conta na produção e fica fora da conversão: é mostrada à parte.
        direct_sales: sales!.direct_sales,
        total_sale_value: sales!.total_sale_value,
        average_ticket: sales!.average_ticket,
        pending_implantations: sales!.pending_implantations,
      })),
      ...only(metaView, () => ({ meta_processed: meta!.processed, meta_errors: meta!.errors })),
      ...only(commissions, () => ({
        commission_expected: commission!.expected_amount_total,
        commission_received: commission!.received_amount_total,
        commission_open: commission!.open_amount_total,
        commission_overdue: commission!.overdue_amount_total,
        commission_difference: commission!.difference_amount_total,
      })),
    },
    blocks: {
      upcoming_renewals: renewals.data,
      overdue_tasks,
      ...only(seesLeads, () => ({ funnel_by_status: funnel_by_status!, leads_by_source: leads_by_source! })),
      ...only(seesSales, () => ({ sales_by_operator: sales_by_operator!, pending_implantations: pending_implantations! })),
      ...only(commissions, () => ({ commission_by_competence, commission_by_partner, commission_by_operator })),
    },
  };
}
