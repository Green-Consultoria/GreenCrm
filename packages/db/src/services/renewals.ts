/** Porte de Green_renewals (R004–R006) e Green_leads_model::get_renewal_rows. */
import { parseDate, text, toInt } from "@green/domain";
import { Where, type Db } from "../db";
import { BusinessError } from "../errors";
import { all, shownDate, type ListSql } from "../paging";
import type { Viewer } from "../viewer";
import { getLead, type Input } from "./leads";
import { leadWhere, saleWhere } from "./scope";

const clamp = (value: unknown, fallback: number, max: number) => Math.min(Math.max(toInt(value) || fallback, 1), max);

/** Meses (1–12) cobertos pelo período, como _months_between. */
export function monthsBetween(from: string, to: string): number[] {
  if (!from || !to) return [];
  const [a, b] = from <= to ? [from, to] : [to, from];
  const index = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
  const months = new Set<number>();
  for (let i = index(a); i <= index(b) && months.size < 12; i++) months.add((i % 12) + 1);
  return [...months];
}

export function renewalList(viewer: Viewer, filters: Input = {}): ListSql {
  const inactiveDays = clamp(filters.inactive_days, 30, 365);
  const fidelityDays = clamp(filters.fidelity_days, 90, 730);
  const w = new Where(); // parâmetros compartilhados pelas duas partes do UNION
  const window = `current_date and current_date + ${w.param(fidelityDays)}::int`;
  const lead: string[] = [leadWhere(w, viewer)];
  // Venda sem oportunidade, ou de oportunidade excluída, continua na lista: o cliente não perde o acompanhamento.
  const orphan = "s.lead_id is null or exists (select 1 from green.leads gone where gone.id = s.lead_id and gone.deleted)";
  const sale: string[] = [orphan, `s.fidelity_until between ${window}`, saleWhere(w, viewer)];
  // A fidelidade mostrada na linha do lead só vem de venda que a pessoa enxerga.
  const linked = saleWhere(w, viewer, "fsales");
  const excludeSales = () => sale.push("false");

  const renewalMonth = toInt(filters.renewal_month);
  if (renewalMonth) {
    lead.push(`l.renewal_month=${w.param(renewalMonth)}`);
    excludeSales();
  } else lead.push("l.renewal_month is not null or fs.id is not null");

  const operatorId = toInt(filters.operator_id);
  if (operatorId) {
    const p = w.param(operatorId);
    lead.push(`l.current_operator_id=${p} or fs.operator_id=${p}`);
    sale.push(`s.operator_id=${p}`);
  }
  for (const [field, column] of [["source_id", "l.source_id"], ["status_id", "l.status_id"]] as const) {
    const value = toInt(filters[field]);
    if (value) {
      lead.push(`${column}=${w.param(value)}`);
      excludeSales();
    }
  }
  const temperature = text(filters.temperature);
  if (temperature) {
    lead.push(`l.temperature=${w.param(temperature)}`);
    excludeSales();
  }
  const consultantId = toInt(filters.consultant_id);
  if (consultantId) {
    const p = w.param(consultantId);
    lead.push(`l.owner_id=${p} or fs.consultant_id=${p}`);
    sale.push(`s.consultant_id=${p}`);
  }

  const dateFrom = parseDate(filters.date_from);
  const dateTo = parseDate(filters.date_to);
  if (dateFrom || dateTo) {
    const months = monthsBetween(dateFrom ?? dateTo!, dateTo ?? dateFrom!);
    const fidelity = ["fs.fidelity_until is not null"];
    if (dateFrom) {
      const p = `${w.param(dateFrom)}::date`;
      fidelity.push(`fs.fidelity_until>=${p}`);
      sale.push(`s.fidelity_until>=${p}`);
    }
    if (dateTo) {
      const p = `${w.param(dateTo)}::date`;
      fidelity.push(`fs.fidelity_until<=${p}`);
      sale.push(`s.fidelity_until<=${p}`);
    }
    lead.push(`(${fidelity.join(" and ")}) or ${months.length ? `l.renewal_month = any(${w.param(months)}::int[])` : "false"}`);
  }

  const noFutureTask = "coalesce(ft.total, 0) = 0";
  const noRecentContact = `li.last_contact_at is null or li.last_contact_at < now() - make_interval(days => ${w.param(inactiveDays)}::int)`;
  if (toInt(filters.only_without_future_task)) lead.push(noFutureTask);
  if (toInt(filters.only_without_recent_contact)) lead.push(noRecentContact);

  const contact = "left join ct on ct.client_id=c.id";
  const where = (clauses: string[]) => clauses.map((c) => ` and (${c})`).join("");

  return {
    sql: `with fs as (
       select distinct on (lead_id) * from green.sales fsales
        where not deleted and lead_id is not null and status not in ('Cancelada','Estornada') and fidelity_until between ${window} and (${linked})
        order by lead_id, fidelity_until, id
     ),
     ft as (
       select lead_id, count(*) as total, min(due_date) as next_due from green.tasks
        where not deleted and status in ('aberta','em_andamento') and due_date >= now() group by lead_id
     ),
     li as (select lead_id, max(created_at) as last_contact_at from green.interactions where not deleted group by lead_id),
     ct as (
       select distinct on (client_id) client_id, phone_normalized, phone_original from green.client_contacts
        where not deleted and is_primary order by client_id, id
     )
     select * from (
       select 'lead'::text as row_source, l.id as lead_id, fs.id as sale_id, c.id as client_id, c.name as client_name,
              ct.phone_normalized, ct.phone_original, l.lead_code,
              coalesce(o.name, so.name) as operator_name,
              coalesce(l.current_plan_name, sp.name, fs.plan_name) as plan_name,
              l.current_paid_value, coalesce(l.proposed_value, fs.sale_value) as proposed_value,
              l.renewal_month::int as renewal_month, fs.fidelity_until, l.temperature, st.title::text as status_title,
              li.last_contact_at, coalesce(ft.next_due, l.next_followup_at) as next_followup_at, l.owner_id,
              nullif(trim(u.first_name || ' ' || u.last_name), '') as owner_name,
              (${noFutureTask})::int as no_future_task, (${noRecentContact})::int as no_recent_contact
         from green.leads l
         join green.clients c on c.id=l.client_id and not c.deleted
         ${contact}
         left join green.lead_statuses st on st.id=l.status_id and not st.deleted
         left join green.operators o on o.id=l.current_operator_id and not o.deleted
         left join green.profiles u on u.id=l.owner_id and not u.deleted
         left join fs on fs.lead_id=l.id
         left join green.operators so on so.id=fs.operator_id and not so.deleted
         left join green.plans sp on sp.id=fs.plan_id and not sp.deleted
         left join ft on ft.lead_id=l.id
         left join li on li.lead_id=l.id
        where not l.deleted${where(lead)}
       union all
       select 'sale', null, s.id, c.id, c.name, ct.phone_normalized, ct.phone_original, null,
              o.name, coalesce(p.name, s.plan_name), null, s.sale_value, null, s.fidelity_until, null, s.status,
              null, null, s.consultant_id, nullif(trim(u.first_name || ' ' || u.last_name), ''), 1, 1
         from green.sales s
         join green.clients c on c.id=s.client_id and not c.deleted
         ${contact}
         left join green.operators o on o.id=s.operator_id and not o.deleted
         left join green.plans p on p.id=s.plan_id and not p.deleted
         left join green.profiles u on u.id=s.consultant_id and not u.deleted
        where not s.deleted and s.status not in ('Cancelada','Estornada')${where(sale)}
     ) rows`,
    params: w.params,
    order: "x.fidelity_until asc nulls last, x.renewal_month asc nulls first, green.fold(x.client_name), x.lead_id, x.sale_id",
    tiebreak: "x.lead_id, x.sale_id",
    costly: true,
    search: [
      "x.client_name", "x.phone_normalized", "x.phone_original", "x.lead_code", "x.operator_name", "x.plan_name", shownDate("x.fidelity_until"),
      "x.temperature", "x.status_title", "x.owner_name",
    ],
    sorts: {
      client_name: "green.fold(x.client_name)", phone: "x.phone_normalized", lead_code: "x.lead_code", operator_name: "green.fold(x.operator_name)",
      plan_name: "green.fold(x.plan_name)", current_paid_value: "x.current_paid_value", proposed_value: "x.proposed_value",
      renewal_month: "x.renewal_month", fidelity_until: "x.fidelity_until", temperature: "x.temperature", status_title: "x.status_title",
      last_contact_at: "x.last_contact_at", next_followup_at: "x.next_followup_at", owner_name: "green.fold(x.owner_name)",
    },
  };
}

export const listRenewals = (db: Db, viewer: Viewer, filters: Input = {}) => all(db, renewalList(viewer, filters));

/** Um retorno de reajuste aberto por oportunidade: repetir o pedido devolve o que já existe. */
export async function createRenewalFollowup(db: Db, viewer: Viewer, input: Input): Promise<{ id: number; created: boolean }> {
  const leadId = toInt(input.lead_id);
  const due = parseDate(input.due_at);
  if (!leadId || !due) throw new BusinessError("Informe o lead e a data do follow-up.");
  return db.tx(async (tx) => {
    await tx.query("select id from green.leads where id=$1 for update", [leadId]);
    const lead = await getLead(tx, viewer, leadId);
    if (!lead) throw new BusinessError("Lead inválido.");
    const open = await tx.one("select id from green.tasks where lead_id=$1 and purpose='renovacao' and not deleted and status in ('aberta','em_andamento') order by id limit 1", [leadId]);
    if (open) return { id: open.id as number, created: false };
    const id = await tx.insert("tasks", {
      lead_id: leadId,
      client_id: lead.client_id,
      title: "Follow-up de reajuste",
      due_date: `${due} 09:00:00`,
      responsible_id: lead.owner_id || viewer.id,
      status: "aberta",
      priority: "media",
      purpose: "renovacao",
      notes: "Criado pelo módulo Green Reajustes.",
      created_by: viewer.id,
      updated_by: viewer.id,
    });
    return { id, created: true };
  });
}
