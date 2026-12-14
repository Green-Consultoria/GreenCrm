/**
 * Mudança de status da oportunidade: um só caminho para a ficha, o funil e a cotação (F03).
 * Vendido só nasce de uma venda; Perdido pede motivo; venda ativa impede sair de Vendido.
 */
import { asciiKey } from "@green/domain";
import type { Db, Row } from "../db";
import { BusinessError } from "../errors";
import { audit } from "./audit";
import { statusIdByTitle } from "./catalog";

export const isWonStatus = (s: Row) => !!s.is_won || asciiKey(s.title) === "VENDIDO";
export const isLostStatus = (s: Row) => !!s.is_lost || asciiKey(s.title) === "PERDIDO";

export const getStatus = (db: Db, id: number) => db.one("select * from green.lead_statuses where id=$1 and not deleted", [id]);

export const hasActiveSale = async (db: Db, leadId: number) =>
  !!(await db.one("select 1 from green.sales where lead_id=$1 and not deleted and status not in ('Cancelada','Estornada') limit 1", [leadId]));

/** Confere as regras sem gravar. Devolve o motivo da perda já limpo. */
export async function checkTransition(db: Db, lead: Row | null, next: Row, lostReasonInput: unknown): Promise<string> {
  const oldStatusId: number = lead?.status_id ?? 0;
  const restore = { restore_status_id: oldStatusId };
  if (next.active === false) throw new BusinessError("Esta etapa está inativa.", 409, { blocked: true, ...restore });
  const lostReason = String(lostReasonInput ?? "").trim().slice(0, 255).trim();
  if (isWonStatus(next)) {
    throw new BusinessError("Lead so pode virar Vendido quando uma venda for criada. Use a acao Converter em venda.", 409, { blocked: true, ...restore });
  }
  if (isLostStatus(next) && !lostReason) {
    throw new BusinessError("Informe o motivo da perda para mover o lead para Perdido.", 422, { require_lost_reason: true, ...restore });
  }
  if (lead && oldStatusId !== next.id && (await hasActiveSale(db, lead.id))) {
    throw new BusinessError("Esta oportunidade tem uma venda ativa. Cancele a venda antes de mudar o status.", 409, { blocked: true, ...restore });
  }
  return lostReason;
}

async function record(db: Db, lead: Row, next: Row, userId: number, lostReason: string) {
  const oldStatusId: number = lead.status_id ?? 0;
  await db.exec(
    `update green.leads set status_id=$2, status_changed_at=now(), updated_by=$3, lost_reason=coalesce($4, lost_reason) where id=$1`,
    [lead.id, next.id, userId, isLostStatus(next) ? lostReason : null],
  );
  const from = (oldStatusId ? (await getStatus(db, oldStatusId))?.title : null) || "Sem status";
  let description = `Status alterado de ${from} para ${next.title || "Sem status"}`;
  if (isLostStatus(next) && lostReason) description += `. Motivo da perda: ${lostReason}`;
  await db.insert("interactions", { lead_id: lead.id, interaction_type: "system", subject: "Status alterado", description, created_by: userId });
  await audit(db, "lead", lead.id, "status_changed", { status_id: oldStatusId }, { status_id: next.id }, userId);
}

/** Deve rodar dentro de transação, com a oportunidade já autorizada e travada. */
export async function transitionLead(db: Db, lead: Row, statusId: number, lostReasonInput: unknown, userId: number): Promise<{ changed: boolean }> {
  const next = await getStatus(db, statusId);
  if (!next) throw new BusinessError("Lead ou status nao encontrado.", 404);
  if ((lead.status_id ?? 0) === statusId) return { changed: false };
  const lostReason = await checkTransition(db, lead, next, lostReasonInput);
  await record(db, lead, next, userId, lostReason);
  return { changed: true };
}

/** Caminho da venda: o único que leva a Vendido. */
export async function markLeadAsSold(db: Db, leadId: number, userId: number): Promise<void> {
  const statusId = await statusIdByTitle(db, "Vendido");
  const lead = statusId ? await db.one("select id, status_id from green.leads where id=$1", [leadId]) : null;
  if (!lead || lead.status_id === statusId) return;
  await record(db, lead, (await getStatus(db, statusId!))!, userId, "");
}
