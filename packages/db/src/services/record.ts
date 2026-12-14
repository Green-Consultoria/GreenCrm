/** Ficha do lead (Green_leads::view, R016 / V02). Cada conjunto é autorizado por si. */
import { can } from "@green/domain";
import type { Db } from "../db";
import { notFound } from "../errors";
import type { Viewer } from "../viewer";
import { getLead } from "./leads";
import { commissionsByLead, listQuotes, listSales } from "./queries";
import { listLeadTasks } from "./tasks";

export async function leadRecord(db: Db, viewer: Viewer, id: number, { history = false } = {}) {
  // Oportunidade excluída segue "não encontrada"; o histórico é um pedido explícito de quem vê a auditoria.
  const lead = await getLead(db, viewer, id, { archived: history && can(viewer, "green_crm_view_audit") });
  if (!lead) throw notFound("Lead não encontrado.");
  const access = {
    commissions: can(viewer, "green_crm_view_commissions") && viewer.scopes.financeiro !== "none",
    audit: can(viewer, "green_crm_view_audit"),
    sales: viewer.scopes.vendas !== "none",
  };
  const [client, contacts, lives, quotes, sales, commissions, interactions, tasks, audit] = await Promise.all([
    db.one("select * from green.clients where id=$1 and not deleted", [lead.client_id]),
    db.query("select * from green.client_contacts where client_id=$1 and not deleted order by is_primary desc, id", [lead.client_id]),
    db.query("select * from green.lead_lives where lead_id=$1 and not deleted order by id", [id]),
    listQuotes(db, viewer, { lead_id: id }),
    listSales(db, viewer, { lead_id: id }),
    access.commissions ? commissionsByLead(db, viewer, id) : [],
    db.query(
      // Os lançamentos de baixa trazem valores de comissão.
      `select i.*, nullif(trim(u.first_name || ' ' || u.last_name), '') as user_name from green.interactions i
         left join green.profiles u on u.id=i.created_by and not u.deleted
        where not i.deleted and i.lead_id=$1 and ($2 or i.subject <> 'Baixa de comissão') order by i.id desc`,
      [id, access.commissions],
    ),
    listLeadTasks(db, id),
    access.audit
      ? db.query(
          `select a.*, nullif(trim(u.first_name || ' ' || u.last_name), '') as user_name from green.audit_logs a
             left join green.profiles u on u.id=a.user_id and not u.deleted
            where not a.deleted and ((a.entity_type='lead' and a.entity_id=$1) or (a.entity_type='client' and a.entity_id=$2))
            order by a.id desc`,
          [id, lead.client_id],
        )
      : [],
  ]);
  return { lead, client, contacts, lives, quotes, sales, commissions, interactions, tasks, audit, access, archived: !!lead.deleted };
}
