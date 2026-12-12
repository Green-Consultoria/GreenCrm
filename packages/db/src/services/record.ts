/** Ficha do lead (Green_leads::view, R016 / V02). */
import type { Db } from "../db";
import { requireLead } from "./leads";
import { commissionsByLead, listQuotes, listSales } from "./queries";
import { listLeadTasks } from "./tasks";

export async function leadRecord(db: Db, id: number) {
  const lead = await requireLead(db, id);
  const [client, contacts, lives, quotes, sales, commissions, interactions, tasks, audit] = await Promise.all([
    db.one("select * from green.clients where id=$1 and not deleted", [lead.client_id]),
    db.query("select * from green.client_contacts where client_id=$1 and not deleted order by is_primary desc, id", [lead.client_id]),
    db.query("select * from green.lead_lives where lead_id=$1 and not deleted order by id", [id]),
    listQuotes(db, { lead_id: id }),
    listSales(db, { lead_id: id }),
    commissionsByLead(db, id),
    db.query(
      `select i.*, nullif(trim(u.first_name || ' ' || u.last_name), '') as user_name from green.interactions i
         left join green.profiles u on u.id=i.created_by and not u.deleted
        where not i.deleted and i.lead_id=$1 order by i.id desc`,
      [id],
    ),
    listLeadTasks(db, id),
    db.query(
      `select a.*, nullif(trim(u.first_name || ' ' || u.last_name), '') as user_name from green.audit_logs a
         left join green.profiles u on u.id=a.user_id and not u.deleted
        where not a.deleted and ((a.entity_type='lead' and a.entity_id=$1) or (a.entity_type='client' and a.entity_id=$2))
        order by a.id desc`,
      [id, lead.client_id],
    ),
  ]);
  return { lead, client, contacts, lives, quotes, sales, commissions, interactions, tasks, audit };
}
