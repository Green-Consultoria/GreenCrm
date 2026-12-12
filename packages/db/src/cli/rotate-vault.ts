import { createDatabase } from "../db";
import { rotateVault } from "../services/passwords";
import { createVaultCipher } from "../vault-cipher";
import { ownerUrl, required, timeZone, useSsl } from "./env";

// Recifra o cofre com a maior versão de VAULT_KEYS. Mantenha a chave antiga até "unreadable" ser 0.
const cipher = createVaultCipher(required("VAULT_KEYS"))!;
const db = createDatabase({ connectionString: ownerUrl(), ssl: useSsl(), timeZone: timeZone(), max: 1 });
try {
  const result = await rotateVault(db, cipher);
  console.log(`Cofre: ${result.total} com senha; ${result.rotated} recifradas para a versão ${cipher.current}; ${result.current} já atuais; ${result.unreadable} sem chave.`);
  if (result.unreadable) process.exitCode = 2;
} finally {
  await db.close();
}
