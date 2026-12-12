/** Consultas compartilhadas entre ficha, listagens e painel (get_details dos modelos). */
import { text, toInt } from "@green/domain";
import { Where, type Db } from "../db";

export type Filters = Record<string, unknown>;

export function listQuotes(db: Db, filters: Filters = {}) {
  const w = new Where();
  for (const [field, column] of [["id", "q.id"], ["lead_id", "q.lead_id"]] as const) {
    const value = toInt(filters[field]);
    if (value) w.add(`${column}=${w.param(value)}`);
  }
  const status = text(filters.status);
  if (status) w.add(`q.status=${w.param(status)}`);
  return db.query(
    `select q.*, c.name as client_name, l.lead_code, l.current_paid_value, l.current_plan_name, l.owner_id, l.client_id,
            o.plan_name as selected_plan_name, o.monthly_value as selected_monthly_value, o.is_selected,
            op.name as selected_operator_name, p.name as selected_registered_plan_name
       from green.quotes q
       join green.leads l on l.id=q.lead_id
       join green.clients c on c.id=l.client_id
       left join green.quote_options o on o.id=q.selected_option_id and not o.deleted
       left join green.operators op on op.id=o.operator_id and not op.deleted
       left join green.plans p on p.id=o.plan_id and not p.deleted
      where not q.deleted${w.and()} order by q.id desc`,
    w.params,
  );
}

export function listSales(db: Db, filters: Filters = {}) {
  const w = new Where();
  for (const field of ["id", "lead_id", "client_id", "operator_id", "plan_id", "consultant_id"]) {
    const value = toInt(filters[field]);
    if (value) w.add(`s.${field}=${w.param(value)}`);
  }
  for (const field of ["status", "implantation_status"]) {
    const value = text(filters[field]);
    if (value) w.add(`s.${field}=${w.param(value)}`);
  }
  const from = text(filters.date_from);
  if (from) w.add(`s.sale_date>=${w.param(from)}::date`);
  const to = text(filters.date_to);
  if (to) w.add(`s.sale_date<=${w.param(to)}::date`);
  const search = String(filters.search ?? "");
  if (search) {
    const term = w.param(search);
    w.add(`green.contains(s.sale_code,${term}) or green.contains(c.name,${term}) or green.contains(l.lead_code,${term}) or green.contains(s.contract_number,${term})`);
  }
  return db.query(
    `select s.*, c.name as client_name, l.lead_code, op.name as operator_name, p.name as plan_registered_name,
            g.name as commission_grade_name, gv.version_name as commission_grade_version_name,
            coalesce(chk.total_items, 9) as implantation_checklist_total,
            coalesce(chk.completed_items, 0) as implantation_checklist_completed,
            coalesce(chk.pending_items, 9) as implantation_checklist_pending
       from green.sales s
       join green.clients c on c.id=s.client_id
       left join green.leads l on l.id=s.lead_id
       left join green.operators op on op.id=s.operator_id
       left join green.plans p on p.id=s.plan_id
       left join green.commission_grades g on g.id=s.commission_grade_id
       left join green.commission_grade_versions gv on gv.id=s.commission_grade_version_id
       left join (
         select sale_id, count(*) as total_items,
                count(*) filter (where status='concluido') as completed_items,
                count(*) filter (where status='pendente') as pending_items
           from green.sale_implantation_checklist where not deleted group by sale_id
       ) chk on chk.sale_id=s.id
      where not s.deleted${w.and()} order by s.sale_date desc, s.id desc`,
    w.params,
  );
}

export const commissionsByLead = (db: Db, leadId: number) =>
  db.query(
    `select i.*, s.sale_code from green.commission_installments i
       join green.sales s on s.id=i.sale_id and not s.deleted
      where not i.deleted and s.lead_id=$1 order by i.due_year desc, i.due_month desc, i.installment_no`,
    [leadId],
  );
