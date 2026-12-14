/** Consultas compartilhadas entre ficha, listagens e painel (get_details dos modelos). */
import { can, text, toInt, CHECKLIST_ITEMS } from "@green/domain";
import { Where, type Db, type Row } from "../db";
import { all, shownDate, type ListSql } from "../paging";
import type { Viewer } from "../viewer";
import { restrictToPanel } from "./panel";
import { financeWhere, leadWhere, saleWhere } from "./scope";

export type Filters = Record<string, unknown>;

export function quoteList(viewer: Viewer, filters: Filters = {}): ListSql {
  const w = new Where();
  w.add(leadWhere(w, viewer));
  for (const [field, column] of [["id", "q.id"], ["lead_id", "q.lead_id"]] as const) {
    const value = toInt(filters[field]);
    if (value) w.add(`${column}=${w.param(value)}`);
  }
  const status = text(filters.status);
  if (status) w.add(`q.status=${w.param(status)}`);
  restrictToPanel(w, viewer, filters, "quotes");
  return {
    sql: `select q.*, c.name as client_name, l.lead_code, l.current_paid_value, l.current_plan_name, l.owner_id, l.client_id, l.deleted as lead_archived,
            o.plan_name as selected_plan_name, o.monthly_value as selected_monthly_value, o.is_selected,
            op.name as selected_operator_name, p.name as selected_registered_plan_name
       from green.quotes q
       join green.leads l on l.id=q.lead_id
       join green.clients c on c.id=l.client_id
       left join green.quote_options o on o.id=q.selected_option_id and not o.deleted
       left join green.operators op on op.id=o.operator_id and not op.deleted
       left join green.plans p on p.id=o.plan_id and not p.deleted
      where not q.deleted${w.and()}`,
    params: w.params,
    order: "x.id desc",
    tiebreak: "x.id desc",
    search: ["x.quote_code", "'#' || x.id", "x.client_name", "x.lead_code", "'GREEN-' || x.lead_id", "x.status", shownDate("x.valid_until")],
    sorts: { code: "x.id", client_name: "green.fold(x.client_name)", lead_code: "x.lead_code", status: "x.status", valid_until: "x.valid_until" },
  };
}

export const listQuotes = (db: Db, viewer: Viewer, filters: Filters = {}) => all(db, quoteList(viewer, filters));

const COMMISSION_FIELDS = [
  "total_commission_multiplier", "bonus_amount", "legacy_total", "commission_status",
  "commission_grade_id", "commission_grade_version_id", "commission_grade_name", "commission_grade_version_name",
];
/** Linhas que o formulário de venda acrescenta às observações. */
export const COMMISSION_NOTE = /^(Multiplicador de comissao total informado|Bonus informado):/;

/**
 * Sem permissão de ver comissões, a venda sai sem os campos e sem as observações que os repetem. Quem não
 * acessa a carteira (financeiro, implantação) recebe o necessário da venda, sem as observações comerciais.
 */
export function redactSale(viewer: Viewer, sale: Row): Row {
  if (viewer.scopes.carteira === "none") sale = { ...sale, notes: null };
  if (can(viewer, "green_crm_view_commissions")) return sale;
  const clean = Object.fromEntries(Object.entries(sale).filter(([key]) => !COMMISSION_FIELDS.includes(key)));
  if (clean.notes) clean.notes = String(clean.notes).split("\n").filter((line) => !COMMISSION_NOTE.test(line)).join("\n").trim() || null;
  return clean;
}

/** As observações e a grade ficam fora da busca e da ordenação: a redação acontece depois da consulta. */
export function saleList(viewer: Viewer, filters: Filters = {}): ListSql {
  const w = new Where();
  w.add(saleWhere(w, viewer));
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
  restrictToPanel(w, viewer, filters, "sales");
  return {
    sql: `select s.*, c.name as client_name, l.lead_code, op.name as operator_name, p.name as plan_registered_name,
            g.name as commission_grade_name, gv.version_name as commission_grade_version_name,
            coalesce(chk.total_items, 9) as implantation_checklist_total,
            coalesce(chk.completed_items, 0) as implantation_checklist_completed,
            coalesce(chk.pending_items, 9) as implantation_checklist_pending,
            nx.title as next_item_title, nx.due_date as next_item_due, nx.assignee as next_item_assignee,
            (select coalesce(sum(ci.version), 0) || '.' || count(*) from green.commission_installments ci where ci.sale_id=s.id) as agenda_version,
            nullif(trim(cu.first_name || ' ' || cu.last_name), '') as consultant_name,
            nullif(trim(iu.first_name || ' ' || iu.last_name), '') as implantation_owner_name
       from green.sales s
       join green.clients c on c.id=s.client_id
       left join green.leads l on l.id=s.lead_id
       left join green.operators op on op.id=s.operator_id
       left join green.plans p on p.id=s.plan_id
       left join green.profiles cu on cu.id=s.consultant_id
       left join green.profiles iu on iu.id=s.implantation_owner_id
       left join green.commission_grades g on g.id=s.commission_grade_id
       left join green.commission_grade_versions gv on gv.id=s.commission_grade_version_id
       left join (
         select sale_id, count(*) as total_items,
                count(*) filter (where status='concluido') as completed_items,
                count(*) filter (where status='pendente') as pending_items
           from green.sale_implantation_checklist where not deleted group by sale_id
       ) chk on chk.sale_id=s.id
       -- Próxima pendência: a de prazo mais próximo; sem prazo, a primeira na ordem do checklist.
       left join lateral (
         select k.title, k.due_date, nullif(trim(au.first_name || ' ' || au.last_name), '') as assignee
           from green.sale_implantation_checklist k left join green.profiles au on au.id=k.assignee_id
          where k.sale_id=s.id and not k.deleted and k.status='pendente' and s.implantation_status not in ('implantada','cancelada')
          order by k.due_date nulls last, array_position(${w.param(CHECKLIST_ITEMS.map(([key]) => key))}::text[], k.item_key::text), k.id limit 1
       ) nx on true
      where not s.deleted${w.and()}`,
    params: w.params,
    order: "x.sale_date desc, x.id desc",
    tiebreak: "x.id desc",
    search: [
      "x.sale_code", "x.id", "x.client_name", "x.lead_code", "'GREEN-' || x.lead_id", "x.operator_name", "x.plan_registered_name", "x.plan_name",
      shownDate("x.sale_date"), "x.sale_value", shownDate("x.implantation_date"), shownDate("x.fidelity_until"),
      "x.status", "replace(x.implantation_status, '_', ' ')", "x.contract_number",
    ],
    sorts: {
      code: "x.id", client_name: "green.fold(x.client_name)", lead_code: "x.lead_code", operator_name: "green.fold(x.operator_name)",
      plan: "green.fold(coalesce(x.plan_registered_name, x.plan_name))", sale_date: "x.sale_date", sale_value: "x.sale_value",
      implantation_date: "x.implantation_date", fidelity_until: "x.fidelity_until", status: "x.status",
      implantation_status: "x.implantation_status", checklist: "x.implantation_checklist_completed", contract_number: "x.contract_number",
    },
  };
}

export async function listSales(db: Db, viewer: Viewer, filters: Filters = {}) {
  return (await all(db, saleList(viewer, filters))).map((sale) => redactSale(viewer, sale));
}

export function commissionsByLead(db: Db, viewer: Viewer, leadId: number) {
  const w = new Where();
  const lead = w.param(leadId);
  w.add(financeWhere(w, viewer));
  return db.query(
    `select i.*, s.sale_code from green.commission_installments i
       join green.sales s on s.id=i.sale_id and not s.deleted
      where not i.deleted and s.lead_id=${lead}${w.and()} order by i.due_year desc, i.due_month desc, i.installment_no`,
    w.params,
  );
}
