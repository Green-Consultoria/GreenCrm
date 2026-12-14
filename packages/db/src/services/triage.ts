/** Triagem de cadastros e oportunidades repetidos (G21): quem distribui decide, com o mínimo de dados. */
import { can, maskDocument, maskEmail, maskPhone, toInt } from "@green/domain";
import { Where, type Database, type Db, type Row } from "../db";
import { BusinessError, notFound } from "../errors";
import { listResponse, type ListSql } from "../paging";
import type { Viewer } from "../viewer";
import { audit } from "./audit";
import { flagRepeatedOpportunity } from "./identity";
import { addSystemInteraction } from "./leads";
import { clientWhere, leadWhere, sharedBeyond } from "./scope";

const DECISIONS = { cliente: ["pessoas_diferentes", "mesma_pessoa"], oportunidade: ["outra_oportunidade", "repetida"] } as const;
const OUT_OF_REACH = "O outro cadastro está fora do seu alcance. Peça a decisão a quem tem acesso geral.";

/** A suspeita aparece para quem alcança a entrada nova; sem oportunidade, o cadastro. */
const visible = (w: Where, viewer: Viewer, { archived = false } = {}) =>
  `((r.lead_id is not null and exists (select 1 from green.leads l where l.id=r.lead_id and ${archived ? "true" : "not l.deleted"} and (${leadWhere(w, viewer, "l")})))
    or (r.lead_id is null and exists (select 1 from green.clients nc where nc.id=r.client_id and (${clientWhere(w, viewer, "nc")}))))`;

/** Contato que os dois cadastros dividem; sem um em comum, o principal. */
const sharedContact = (mine: string, theirs: string, alias: string) => `left join lateral (
  select k.phone_normalized, k.email from green.client_contacts k
   where k.client_id=${mine} and not k.deleted
   order by exists (select 1 from green.client_contacts m where m.client_id=${theirs} and not m.deleted
                      and (m.phone_normalized=k.phone_normalized or m.email=k.email)) desc, k.is_primary desc, k.id
   limit 1
) ${alias} on true`;

function pendingReviews(viewer: Viewer): ListSql {
  const w = new Where();
  const seen = visible(w, viewer);
  const otherClient = clientWhere(w, viewer, "o");
  const otherLead = leadWhere(w, viewer, "ol");
  const sql = `
    select r.id, r.kind, r.matched_on, r.origin, r.created_at, r.lead_id,
           c.name, c.document_number, ct.phone_normalized as phone, ct.email,
           l.lead_code, st.title as status_title, nullif(trim(u.first_name || ' ' || u.last_name), '') as owner_name,
           o.name as other_name, o.document_number as other_document, oct.phone_normalized as other_phone, oct.email as other_email,
           coalesce((${otherClient}), false) as other_client_reachable,
           ol.id as other_lead_id, ol.lead_code as other_lead_code, ost.title as other_status_title,
           nullif(trim(ou.first_name || ' ' || ou.last_name), '') as other_owner_name,
           coalesce((${otherLead}), false) as other_lead_reachable
      from green.duplicate_reviews r
      join green.clients c on c.id=r.client_id and not c.deleted
      join green.clients o on o.id=r.other_client_id and not o.deleted
      left join green.leads l on l.id=r.lead_id
      left join green.lead_statuses st on st.id=l.status_id
      left join green.profiles u on u.id=l.owner_id
      left join green.leads ol on ol.id=coalesce(r.other_lead_id,
        (select max(x.id) from green.leads x where x.client_id=r.other_client_id and not x.deleted))
      left join green.lead_statuses ost on ost.id=ol.status_id
      left join green.profiles ou on ou.id=ol.owner_id
      ${sharedContact("c.id", "o.id", "ct")}
      ${sharedContact("o.id", "c.id", "oct")}
     where r.status='pendente' and (r.other_lead_id is null or not ol.deleted) and ${seen}`;
  return { sql, params: w.params, order: "x.id", tiebreak: "x.id", search: ["x.name", "x.other_name", "x.lead_code"], sorts: {} };
}

/** Só o necessário para decidir: contato mascarado e, fora do alcance, nada além do nome e da coincidência. */
function minimal(row: Row): Row {
  const reachable = row.kind === "cliente" ? row.other_client_reachable : row.other_lead_reachable;
  const lead = row.other_lead_reachable;
  return {
    id: row.id, kind: row.kind, matched_on: row.matched_on, origin: row.origin, created_at: row.created_at,
    lead_id: row.lead_id, lead_code: row.lead_code, name: row.name, phone: maskPhone(row.phone), email: maskEmail(row.email),
    document: maskDocument(row.document_number), status_title: row.status_title, owner_name: row.owner_name,
    other: {
      name: row.other_name,
      phone: maskPhone(row.other_phone),
      email: maskEmail(row.other_email),
      document: reachable ? maskDocument(row.other_document) : null,
      lead_id: lead ? row.other_lead_id : null,
      lead_code: lead ? row.other_lead_code : null,
      status_title: lead ? row.other_status_title : null,
      owner_name: lead ? row.other_owner_name : null,
      reachable,
    },
  };
}

export const duplicateList = (db: Db, viewer: Viewer, input: Record<string, unknown>) =>
  listResponse(db, viewer, "duplicate_review", pendingReviews(viewer), input, minimal);

const reaches = async (db: Db, table: "clients" | "leads", id: number, build: (w: Where) => string): Promise<boolean> => {
  const w = new Where();
  const key = w.param(id);
  w.add(build(w));
  const alias = table === "clients" ? "c" : "l";
  return !!(await db.one(`select 1 from green.${table} ${alias} where ${alias}.id=${key} and not ${alias}.deleted${w.and()}`, w.params));
};

/** "Mesma pessoa": o cadastro novo passa o que é dele para o que já existia e deixa de aparecer. */
async function mergeClients(db: Db, viewer: Viewer, review: Row): Promise<void> {
  if (!(await reaches(db, "clients", review.other_client_id, (w) => clientWhere(w, viewer))) || (await sharedBeyond(db, viewer, review.client_id))) {
    throw new BusinessError(OUT_OF_REACH, 403);
  }
  const rows = await db.query("select * from green.clients where id = any($1::int[]) and not deleted order by id for update", [[review.client_id, review.other_client_id]]);
  const gone = rows.find((row) => row.id === review.client_id);
  const kept = rows.find((row) => row.id === review.other_client_id);
  if (!gone || !kept) throw new BusinessError("Um dos cadastros não existe mais.", 409);
  if (gone.document_number && kept.document_number && gone.document_number !== kept.document_number) {
    throw new BusinessError("Os documentos são diferentes: são cadastros de pessoas distintas.", 409);
  }
  // A venda muda só de cadastro: valores, parcelas e baixas ficam como estão. Exige quem gerencia vendas.
  const sales = (await db.query("select id from green.sales where client_id=$1 order by id", [gone.id])).map((row) => row.id as number);
  if (sales.length && !can(viewer, "green_crm_manage_sales")) throw new BusinessError("O cadastro novo já tem venda. Peça a união a quem gerencia vendas.", 403);
  if (!kept.document_number && gone.document_number) {
    await db.update("clients", kept.id, { document_type: gone.document_type, document_number: gone.document_number, updated_by: viewer.id });
  }
  for (const table of ["leads", "tasks", "quotes", "sales"]) await db.exec(`update green.${table} set client_id=$2 where client_id=$1`, [gone.id, kept.id]);
  await db.exec("update green.meta_raw_leads set green_client_id=$2 where green_client_id=$1", [gone.id, kept.id]);
  await db.exec(
    `update green.client_contacts n set client_id=$2, is_primary=false, updated_by=$3
      where n.client_id=$1 and not n.deleted and not exists (
        select 1 from green.client_contacts k where k.client_id=$2 and not k.deleted
          and coalesce(k.phone_normalized,'')=coalesce(n.phone_normalized,'') and coalesce(k.email,'')=coalesce(n.email,''))`,
    [gone.id, kept.id, viewer.id],
  );
  await db.exec("update green.clients set deleted=true, updated_by=$2 where id=$1", [gone.id, viewer.id]);
  await audit(db, "client", kept.id, "client_merged", { client_id: gone.id, client_code: gone.client_code, name: gone.name }, { client_id: kept.id, sales }, viewer.id);
  // Unidos os cadastros, resta saber se a oportunidade nova repete uma que já estava aberta.
  if (review.lead_id) await flagRepeatedOpportunity(db, { clientId: kept.id, leadId: review.lead_id, origin: review.origin });
}

/** "Repetida": a oportunidade nova é arquivada e o que estava em aberto passa para a que já existia. */
async function dropRepeated(db: Db, viewer: Viewer, review: Row): Promise<void> {
  if (!(await reaches(db, "leads", review.other_lead_id, (w) => leadWhere(w, viewer)))) throw new BusinessError(OUT_OF_REACH, 403);
  const rows = await db.query("select * from green.leads where id = any($1::int[]) and not deleted order by id for update", [[review.lead_id, review.other_lead_id]]);
  const gone = rows.find((row) => row.id === review.lead_id);
  const kept = rows.find((row) => row.id === review.other_lead_id);
  if (!gone || !kept) throw new BusinessError("Uma das oportunidades não existe mais.", 409);
  if (await db.one("select 1 from green.sales where lead_id=$1 and not deleted and status not in ('Cancelada','Estornada')", [gone.id])) {
    throw new BusinessError("A oportunidade nova já tem venda e não pode ser arquivada.", 409);
  }
  await db.exec(
    "update green.tasks set lead_id=$2, updated_by=$3 where lead_id=$1 and not deleted and status in ('aberta','em_andamento')",
    [gone.id, kept.id, viewer.id],
  );
  await db.exec("update green.leads set deleted=true, updated_by=$2 where id=$1", [gone.id, viewer.id]);
  await addSystemInteraction(db, kept.id, "Entrada repetida", `A oportunidade ${gone.lead_code} chegou de novo e foi arquivada.`, viewer.id);
  await audit(db, "lead", gone.id, "archived_as_duplicate", null, { kept_lead_id: kept.id }, viewer.id);
}

export async function decideDuplicate(database: Database, viewer: Viewer, id: number, decision: unknown): Promise<void> {
  await database.tx(async (db) => {
    const w = new Where();
    const key = w.param(toInt(id));
    // Entrada já arquivada ainda responde "já foi decidida" a quem chega depois.
    w.add(visible(w, viewer, { archived: true }));
    const review = await db.one(`select r.* from green.duplicate_reviews r where r.id=${key}${w.and()} for update of r`, w.params);
    if (!review) throw notFound("Suspeita não encontrada.");
    if (review.status !== "pendente") throw new BusinessError("Esta suspeita já foi decidida.", 409);
    const choice = String(decision ?? "");
    if (!(DECISIONS[review.kind as keyof typeof DECISIONS] as readonly string[]).includes(choice)) throw new BusinessError("Decisão inválida.");

    // Marcada antes de agir: a união pode levantar a pergunta seguinte sobre a mesma oportunidade.
    await db.exec("update green.duplicate_reviews set status=$2, decided_by=$3, decided_at=now() where id=$1", [review.id, choice, viewer.id]);
    if (choice === "mesma_pessoa") await mergeClients(db, viewer, review);
    if (choice === "repetida") await dropRepeated(db, viewer, review);
    await audit(db, review.lead_id ? "lead" : "client", review.lead_id ?? review.client_id, "duplicate_decided", null, { review_id: review.id, decision: choice, other_client_id: review.other_client_id }, viewer.id);
  });
}
