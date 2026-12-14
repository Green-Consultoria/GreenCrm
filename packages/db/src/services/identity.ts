/**
 * De quem é uma entrada nova (G21). Documento identifica; telefone e e-mail só sugerem, e um nome que não
 * combina vira cadastro separado com uma suspeita para a triagem. Nada é unido sem decisão.
 */
import { compatibleNames } from "@green/domain";
import { Where, type Db, type Row } from "../db";
import type { Viewer } from "../viewer";
import { clientWhere } from "./scope";

/** Nome dado a quem chegou sem nome: não conta como identidade. */
export const PLACEHOLDER_NAME = "Lead Facebook";

export interface Incoming {
  name: string;
  documentType?: string;
  documentNumber?: string;
  phone: string | null;
  email: string | null;
}

export type Origin = "meta" | "manual" | "venda";

/**
 * Cadastros que dividem documento, telefone ou e-mail com a entrada, nessa ordem. Com `viewer`, só os do
 * alcance de quem digita: ligar a um cadastro de fora revelaria os dados dele e deixaria alterá-los.
 */
export async function matchingClients(db: Db, incoming: Incoming, viewer?: Viewer): Promise<Row[]> {
  const found: Row[] = [];
  const search = async (matched: string, sql: (w: Where) => { contact: string; where: string }) => {
    const w = new Where();
    const { contact, where } = sql(w);
    if (viewer) w.add(clientWhere(w, viewer));
    const join = contact ? "join green.client_contacts x on x.client_id=c.id and not x.deleted" : "";
    const rows = await db.query(
      `select c.*, ${contact || "null::text"} as contact_name from green.clients c ${join}
        where not c.deleted and ${where}${w.and()} order by ${contact ? "x.is_primary desc, x.id" : "c.id"} limit 20`,
      w.params,
    );
    found.push(...rows.map((row) => ({ ...row, matched_on: matched })));
  };
  if (incoming.documentNumber) {
    await search("documento", (w) => ({ contact: "", where: `c.document_type=${w.param(incoming.documentType)} and c.document_number=${w.param(incoming.documentNumber)}` }));
  }
  if (incoming.phone) await search("telefone", (w) => ({ contact: "x.name", where: `x.phone_normalized=${w.param(incoming.phone)}` }));
  if (incoming.email) await search("email", (w) => ({ contact: "x.name", where: `x.email=${w.param(incoming.email)}` }));
  return found;
}

export function samePerson(incoming: Incoming, candidate: Row): boolean {
  if (incoming.documentNumber && candidate.document_number) {
    return incoming.documentNumber === candidate.document_number && incoming.documentType === candidate.document_type;
  }
  if (candidate.name === PLACEHOLDER_NAME) return true;
  return compatibleNames(incoming.name, candidate.name) || (!!candidate.contact_name && compatibleNames(incoming.name, candidate.contact_name));
}

export async function findExistingClient(db: Db, incoming: Incoming, viewer?: Viewer): Promise<Row | null> {
  return (await matchingClients(db, incoming, viewer)).find((candidate) => samePerson(incoming, candidate)) ?? null;
}

/** O cadastro recém-criado divide contato ou documento com outros, inclusive fora da carteira de quem digitou. */
export async function flagClientMatches(db: Db, incoming: Incoming, at: { clientId: number; leadId: number | null; origin: Origin }): Promise<void> {
  const seen = new Set([at.clientId]);
  for (const other of await matchingClients(db, incoming)) {
    if (seen.has(other.id)) continue;
    seen.add(other.id);
    await db.exec(
      `insert into green.duplicate_reviews (kind, lead_id, client_id, other_client_id, matched_on, origin)
       values ('cliente', $1, $2, $3, $4, $5) on conflict do nothing`,
      [at.leadId, at.clientId, other.id, other.matched_on, at.origin],
    );
    if (seen.size > 5) break;
  }
}

/** A mesma pessoa ganhou uma oportunidade nova com outra ainda aberta: pode ser a mesma conversa. */
export async function flagRepeatedOpportunity(db: Db, at: { clientId: number; leadId: number; origin: Origin }): Promise<void> {
  await db.exec(
    `insert into green.duplicate_reviews (kind, lead_id, client_id, other_client_id, other_lead_id, matched_on, origin)
     select 'oportunidade', $1, $2, $2, l.id, 'cliente', $3
       from green.leads l left join green.lead_statuses s on s.id=l.status_id
      where l.client_id=$2 and l.id<>$1 and not l.deleted and not coalesce(s.is_final, false)
      order by l.id desc limit 1
     on conflict do nothing`,
    [at.leadId, at.clientId, at.origin],
  );
}
