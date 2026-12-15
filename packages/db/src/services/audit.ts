/** Porte de green_audit / green_log_changes. */
import type { Db } from "../db";

const isEmpty = (v: unknown) => v === null || v === undefined || (typeof v === "object" && !Object.keys(v as object).length);

export async function audit(db: Db, entityType: string, entityId: number, action: string, oldData: unknown = null, newData: unknown = null, userId = 0): Promise<void> {
  await db.exec(
    "insert into green.audit_logs (entity_type, entity_id, action, old_data, new_data, user_id) values ($1,$2,$3,$4,$5,$6)",
    [entityType, entityId, action, isEmpty(oldData) ? null : JSON.stringify(oldData), isEmpty(newData) ? null : JSON.stringify(newData), userId],
  );
}

/**
 * G42: a auditoria repete o valor dos campos que muda, então quem lê a trilha de um registro não pode ler por ela o que
 * a própria tela esconde. Tira `fields` do antes e do depois; a linha que só tinha esses campos some, porque o resto
 * dela (quem, quando, qual ação) já diria que uma observação mudou.
 */
export function withoutFields<T extends { old_data?: unknown; new_data?: unknown }>(rows: T[], fields: readonly string[]): T[] {
  const strip = (value: unknown): string | null => {
    if (typeof value !== "string" || !value) return null;
    try {
      const data = JSON.parse(value) as Record<string, unknown>;
      if (!data || typeof data !== "object" || Array.isArray(data)) return value;
      for (const field of fields) delete data[field];
      return Object.keys(data).length ? JSON.stringify(data) : null;
    } catch {
      return value;
    }
  };
  return rows.flatMap((row) => {
    const before = strip(row.old_data);
    const after = strip(row.new_data);
    return (row.old_data || row.new_data) && !before && !after ? [] : [{ ...row, old_data: before, new_data: after }];
  });
}

const comparable = (v: unknown) => {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "1" : "";
  return String(v);
};

/** Compara apenas as chaves de `next`; null e "" são iguais. Grava o de/para quando há diferença. */
export async function logChanges(db: Db, entityType: string, entityId: number, previous: Record<string, unknown>, next: Record<string, unknown>, userId = 0, action = "update") {
  const oldDiff: Record<string, unknown> = {};
  const newDiff: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(next)) {
    const before = previous[key] ?? null;
    let a = comparable(before);
    const b = comparable(value);
    // Evita diferença falsa entre "100.00" (banco) e "100" (formulário).
    if (a !== "" && b !== "" && /^-?\d+(\.\d+)?$/.test(a) && /^-?\d+(\.\d+)?$/.test(b) && Number(a) === Number(b)) a = b;
    if (a !== b) {
      oldDiff[key] = before;
      newDiff[key] = value ?? null;
    }
  }
  if (!Object.keys(newDiff).length) return {};
  await audit(db, entityType, entityId, action, oldDiff, newDiff, userId);
  return newDiff;
}
