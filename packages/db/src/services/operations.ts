/** G34: chave de operação e versão das ações financeiras. */
import { toInt } from "@green/domain";
import type { Db } from "../db";
import { BusinessError } from "../errors";
import type { Viewer } from "../viewer";

type Input = Record<string, unknown>;
export interface Outcome {
  message: string;
  id?: number;
}

const unidentified = () => new BusinessError("Recarregue a tela e tente de novo: a operação chegou sem identificação.", 422);

/**
 * A mesma chave faz a operação uma vez; repetir devolve a resposta guardada, sem refazer. Deve rodar na mesma
 * transação da operação e depois de conferido o alcance: se ela falhar, a chave não fica registrada.
 */
export async function once(db: Db, viewer: Viewer, input: Input, kind: string, targetId: number, run: () => Promise<Outcome>): Promise<Outcome> {
  const key = String(input.operation_key ?? "").trim();
  if (!/^[A-Za-z0-9-]{8,80}$/.test(key)) throw unidentified();
  const claimed = await db.one(
    `insert into green.financial_operations (operation_key, kind, target_id, user_id) values ($1,$2,$3,$4)
     on conflict (operation_key) do nothing returning id`,
    [key, kind, targetId, viewer.id],
  );
  if (!claimed) {
    const done = await db.one("select * from green.financial_operations where operation_key=$1", [key]);
    if (!done || done.kind !== kind || done.target_id !== targetId || done.user_id !== viewer.id) {
      throw new BusinessError("Esta identificação já foi usada em outra operação. Recarregue a tela.", 409);
    }
    return { message: done.message, id: done.result_id ?? undefined };
  }
  const outcome = await run();
  await db.exec("update green.financial_operations set message=$2, result_id=$3 where id=$1", [claimed.id, outcome.message, outcome.id ?? null]);
  return outcome;
}

/** Versão que a tela mostrou; sem ela não há como saber se a pessoa viu a situação atual. */
export function seenVersion(input: Input): number {
  const version = toInt(input.version);
  if (!version) throw unidentified();
  return version;
}

/** Muda quando qualquer parcela da venda muda, entra ou sai. */
export const agendaVersion = async (db: Db, saleId: number): Promise<string> =>
  (await db.one("select coalesce(sum(version), 0) || '.' || count(*) as v from green.commission_installments where sale_id=$1", [saleId]))!.v as string;

export async function checkAgenda(db: Db, saleId: number, input: Input): Promise<void> {
  const seen = String(input.agenda_version ?? "").trim();
  if (!seen) throw unidentified();
  if (seen !== (await agendaVersion(db, saleId))) {
    throw new BusinessError("As parcelas desta venda mudaram desde que a tela foi aberta. Atualize a lista e confira antes de continuar.", 409);
  }
}
