/** Ficha do lead (Green_leads::view, R016 / V02). Cada conjunto é autorizado por si. */
import { can, firstContactDue } from "@green/domain";
import type { Db, Row } from "../db";
import { notFound } from "../errors";
import type { Viewer } from "../viewer";
import { getCalendar, localNow } from "./calendar";
import { getLead } from "./leads";
import { commissionsByLead, listQuotes, listSales } from "./queries";
import { listLeadTasks } from "./tasks";

/** Conjuntos da ficha, um por aba. "summary" e "needs" usam só a oportunidade. */
type RecordSet = "client" | "contacts" | "lives" | "quotes" | "sales" | "commissions" | "history" | "tasks" | "audit";

/** Sem `tab`, a ficha inteira; com `tab`, só o conjunto daquela aba. */
export async function leadRecord(db: Db, viewer: Viewer, id: number, { history = false, tab = "" } = {}) {
  // Oportunidade excluída segue "não encontrada"; o histórico é um pedido explícito de quem vê a auditoria.
  const lead = await getLead(db, viewer, id, { archived: history && can(viewer, "green_crm_view_audit") });
  if (!lead) throw notFound("Lead não encontrado.");
  const access = {
    commissions: can(viewer, "green_crm_view_commissions") && viewer.scopes.financeiro !== "none",
    audit: can(viewer, "green_crm_view_audit"),
    sales: viewer.scopes.vendas !== "none",
  };
  const want = (set: RecordSet) => !tab || tab === set;
  const [summary, client, contacts, lives, quotes, sales, commissions, interactions, tasks, audit] = await Promise.all([
    leadSummary(db, lead, access.commissions),
    want("client") ? db.one("select * from green.clients where id=$1 and not deleted", [lead.client_id]) : null,
    want("contacts") ? db.query("select * from green.client_contacts where client_id=$1 and not deleted order by is_primary desc, id", [lead.client_id]) : [],
    want("lives") ? db.query("select * from green.lead_lives where lead_id=$1 and not deleted order by id", [id]) : [],
    want("quotes") ? listQuotes(db, viewer, { lead_id: id }) : [],
    want("sales") ? listSales(db, viewer, { lead_id: id }) : [],
    want("commissions") && access.commissions ? commissionsByLead(db, viewer, id) : [],
    want("history")
      ? db.query(
          // Os lançamentos de baixa trazem valores de comissão.
          `select i.*, nullif(trim(u.first_name || ' ' || u.last_name), '') as user_name from green.interactions i
             left join green.profiles u on u.id=i.created_by and not u.deleted
            where not i.deleted and i.lead_id=$1 and ($2 or i.subject <> 'Baixa de comissão') order by i.id desc`,
          [id, access.commissions],
        )
      : [],
    want("tasks") ? listLeadTasks(db, id) : [],
    want("audit") && access.audit
      ? db.query(
          `select a.*, nullif(trim(u.first_name || ' ' || u.last_name), '') as user_name from green.audit_logs a
             left join green.profiles u on u.id=a.user_id and not u.deleted
            where not a.deleted and ((a.entity_type='lead' and a.entity_id=$1) or (a.entity_type='client' and a.entity_id=$2))
            order by a.id desc`,
          [id, lead.client_id],
        )
      : [],
  ]);
  // G31: de qual contrato esta oportunidade é renovação, para quem alcança a venda.
  const renewalOf = lead.renewal_of_sale_id && access.sales ? ((await listSales(db, viewer, { id: lead.renewal_of_sale_id }))[0] ?? null) : null;
  return {
    lead, summary, client, contacts, lives, quotes, sales, commissions, interactions, tasks, audit, access, tab, archived: !!lead.deleted,
    renewal_of: renewalOf ? { id: renewalOf.id, sale_code: renewalOf.sale_code, fidelity_until: renewalOf.fidelity_until } : null,
  };
}

/** Última conversa registrada por uma pessoa e o que vem a seguir: a tarefa aberta ou, sem ela, o retorno marcado. */
async function leadSummary(db: Db, lead: Row, commissions: boolean) {
  const last = await db.one(
    `select i.created_at, i.subject, nullif(trim(u.first_name || ' ' || u.last_name), '') as user_name from green.interactions i
       left join green.profiles u on u.id=i.created_by and not u.deleted
      where not i.deleted and i.lead_id=$1 and i.interaction_type not in ('system','nota_interna') and ($2 or i.subject <> 'Baixa de comissão')
      order by i.created_at desc, i.id desc limit 1`,
    [lead.id, commissions],
  );
  const task = await db.one(
    `select title, due_date as due, due_date < now() as overdue from green.tasks
      where lead_id=$1 and not deleted and status in ('aberta','em_andamento') and purpose <> 'interna' order by due_date nulls last, id limit 1`,
    [lead.id],
  );
  const followup = task || !lead.next_followup_at ? null : await db.one("select $1::timestamptz as due, $1::timestamptz < now() as overdue", [lead.next_followup_at]);
  const due = lead.first_contact_at || !lead.created_at ? null : firstContactDue(lead.created_at, await getCalendar(db)) || null;
  return {
    last_interaction: last,
    next_action: task ?? (followup ? { title: "Retorno marcado", ...followup } : null),
    first_contact: { at: lead.first_contact_at, due, overdue: !!due && due < (await localNow(db)) },
  };
}
