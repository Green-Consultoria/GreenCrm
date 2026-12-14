/** Distribuição e transferência de oportunidades: com motivo, impacto à vista e versão conferida. */
import { toInt } from "@green/domain";
import type { Db, Row } from "../db";
import { BusinessError } from "../errors";
import type { Viewer } from "../viewer";
import { audit } from "./audit";
import { addSystemInteraction, requireLead } from "./leads";
import { assignableMembers, requireAssignee, teamOf } from "./scope";

const OPEN_TASKS = "lead_id=$1 and not deleted and status in ('aberta','em_andamento')";

const versionOf = async (db: Db, leadId: number) => (await db.one("select updated_at::text as v from green.leads where id=$1", [leadId]))!.v as string;

/** O que a troca de responsável mexe, antes de confirmar. */
export async function preview(db: Db, viewer: Viewer, leadId: number) {
  const lead = await requireLead(db, viewer, leadId);
  const count = async (sql: string) => (await db.one(sql, [leadId]))!.total as number;
  return {
    lead: { id: lead.id, lead_code: lead.lead_code, client_name: lead.client_name, owner_id: lead.owner_id, owner_name: lead.owner_name },
    version: await versionOf(db, leadId),
    members: await assignableMembers(db, viewer),
    impact: {
      open_tasks: await count(`select count(*) as total from green.tasks where ${OPEN_TASKS}`),
      quotes: await count("select count(*) as total from green.quotes where lead_id=$1 and not deleted"),
      // Vendas continuam com quem vendeu.
      sales: await count("select count(*) as total from green.sales where lead_id=$1 and not deleted"),
    },
  };
}

export async function transfer(database: Db, viewer: Viewer, leadId: number, input: Record<string, unknown>) {
  const ownerId = toInt(input.owner_id);
  const reason = String(input.reason ?? "").trim().slice(0, 500);
  if (!ownerId) throw new BusinessError("Escolha o novo responsável.");
  if (!reason) throw new BusinessError("Informe o motivo da transferência.");

  return database.tx(async (db) => {
    const lead = await requireLead(db, viewer, leadId, { lock: true });
    if (input.version && String(input.version) !== (await versionOf(db, leadId))) {
      throw new BusinessError("Esta oportunidade mudou enquanto a janela estava aberta. Confira e confirme de novo.", 409);
    }
    if (lead.owner_id === ownerId) return { changed: false, moved_tasks: 0 };
    await requireAssignee(db, viewer, ownerId);

    // Se a pessoa está em várias equipes, prevalece a que quem transfere gerencia.
    const managed = await db.one(
      `select team_id from green.team_members where profile_id=$1 and team_id = any($2::int[]) and valid_from <= now() and (valid_until is null or valid_until > now()) order by team_id limit 1`,
      [ownerId, viewer.teams],
    );
    const moved = await assign(db, viewer, lead, ownerId, managed?.team_id ?? (await teamOf(db, ownerId)), reason);
    return { changed: true, moved_tasks: moved };
  });
}

/** Troca o responsável de uma oportunidade já travada: tarefas, histórico e auditoria vão junto. */
export async function assign(db: Db, viewer: Viewer, lead: Row, ownerId: number, teamId: number | null, reason: string): Promise<number> {
  await db.exec("update green.leads set owner_id=$2, team_id=$3, assigned_at=now(), updated_by=$4 where id=$1", [lead.id, ownerId, teamId, viewer.id]);
  const moved = await db.exec(
    `update green.tasks set responsible_id=$2, updated_by=$3 where ${OPEN_TASKS} and (responsible_id is null or responsible_id=$4)`,
    [lead.id, ownerId, viewer.id, lead.owner_id ?? 0],
  );
  await db.insert("lead_transfers", { lead_id: lead.id, from_user_id: lead.owner_id ?? null, to_user_id: ownerId, from_team_id: lead.team_id ?? null, to_team_id: teamId, reason, created_by: viewer.id });
  const to = (await db.one("select trim(first_name || ' ' || last_name) as name from green.profiles where id=$1", [ownerId]))!.name as string;
  await addSystemInteraction(db, lead.id, "Oportunidade transferida", `De ${lead.owner_name || "sem responsável"} para ${to}. Motivo: ${reason}`, viewer.id);
  await audit(db, "lead", lead.id, "owner_changed", { owner_id: lead.owner_id ?? 0 }, { owner_id: ownerId, reason }, viewer.id);
  return moved;
}
