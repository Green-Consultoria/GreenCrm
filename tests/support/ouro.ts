/**
 * Valores fixos do financeiro (G43): o que decide se uma mudança de valor em relação à versão publicada está autorizada.
 * Mudar regra monetária é decisão de negócio: a autorização é para o conteúdo exato (hash) do arquivo novo.
 */
import { createHash } from "node:crypto";

export interface Authorization {
  hash: string;
  autorizado_por: string;
  motivo: string;
}

export const contentHash = (content: string) => createHash("sha256").update(content.replace(/\r\n/g, "\n")).digest("hex").slice(0, 16);

export const validAuthorization = (entry: Authorization) =>
  /^[0-9a-f]{16}$/.test(entry.hash) && entry.autorizado_por?.trim().length >= 5 && entry.motivo?.trim().length >= 10;

/**
 * `published` é o arquivo da versão publicada (ausente na primeira); `current` é o desta. Sem mudança, nada a exigir.
 * Com mudança, só passa com autorização válida para o hash do arquivo novo.
 */
export function goldenGate(published: unknown | undefined, current: unknown, authorizations: Authorization[]) {
  const hash = contentHash(`${JSON.stringify(current, null, 2)}\n`);
  if (published === undefined || JSON.stringify(published) === JSON.stringify(current)) return { changed: false, authorized: true, hash };
  return { changed: true, authorized: authorizations.some((entry) => validAuthorization(entry) && entry.hash === hash), hash };
}
