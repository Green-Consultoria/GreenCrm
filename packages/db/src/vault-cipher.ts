/**
 * Cifra do cofre: AES-256-GCM, chave versionada vinda do ambiente (nunca do banco),
 * nonce aleatório por gravação e o ID do registro como dado autenticado.
 *
 * VAULT_KEYS="1:<base64 de 32 bytes>,2:<base64 de 32 bytes>" — a maior versão cifra os novos valores;
 * as demais continuam servindo para leitura até a rotação.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export interface VaultCipher {
  current: number;
  encrypt(plain: string, recordId: number): string;
  /** null quando falta a chave, o valor foi adulterado ou pertence a outro registro. */
  decrypt(stored: string, recordId: number): string | null;
  version(stored: string): number | null;
}

const PREFIX = "gv1";
const aad = (recordId: number) => Buffer.from(`green.password_vault:${recordId}`);

export function parseVaultKeys(value: string): Map<number, Buffer> {
  const keys = new Map<number, Buffer>();
  for (const part of value.split(",").map((p) => p.trim()).filter(Boolean)) {
    const match = part.match(/^(\d{1,4}):([A-Za-z0-9+/=_-]+)$/);
    const key = match ? Buffer.from(match[2]!, "base64") : null;
    // A mensagem não inclui o valor: ele é um segredo.
    if (!match || key?.length !== 32) throw new Error("VAULT_KEYS inválida: use versao:chave-base64-de-32-bytes, separadas por vírgula.");
    if (keys.has(Number(match[1]))) throw new Error("VAULT_KEYS inválida: versão repetida.");
    keys.set(Number(match[1]), key);
  }
  if (!keys.size) throw new Error("VAULT_KEYS inválida: nenhuma chave.");
  return keys;
}

export function createVaultCipher(value: string | undefined): VaultCipher | null {
  if (!value) return null;
  const keys = parseVaultKeys(value);
  const current = Math.max(...keys.keys());
  const version = (stored: string) => {
    const [prefix, v] = stored.split(":");
    return prefix === PREFIX && /^\d+$/.test(v ?? "") ? Number(v) : null;
  };

  return {
    current,
    version,
    encrypt(plain, recordId) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", keys.get(current)!, nonce);
      cipher.setAAD(aad(recordId));
      const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
      return [PREFIX, current, nonce.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(":");
    },
    decrypt(stored, recordId) {
      const [, , nonce, tag, data] = stored.split(":");
      const key = keys.get(version(stored) ?? -1);
      if (!key || !nonce || !tag || data === undefined) return null;
      try {
        const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(nonce, "base64"), { authTagLength: 16 });
        decipher.setAAD(aad(recordId));
        decipher.setAuthTag(Buffer.from(tag, "base64"));
        return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
      } catch {
        return null;
      }
    },
  };
}
