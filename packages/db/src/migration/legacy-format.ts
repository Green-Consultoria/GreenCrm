/** Formatos do sistema antigo: permissões serializadas pelo PHP e cifra do CodeIgniter 4. */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

/** unserialize() do PHP, restrito a escalares e arrays. null quando o texto não é reconhecido. */
export function phpUnserialize(text: string): unknown {
  const data = Buffer.from(text, "utf8");
  let i = 0;
  const until = (char: string) => {
    const at = data.indexOf(char, i);
    if (at < 0) throw new Error("fim inesperado");
    const out = data.toString("utf8", i, at);
    i = at + 1;
    return out;
  };
  const read = (depth: number): unknown => {
    if (depth > 8) throw new Error("profundidade");
    const type = String.fromCharCode(data[i]!);
    i += 2;
    if (type === "N") return null;
    if (type === "b") return until(";") === "1";
    if (type === "i" || type === "d") return Number(until(";"));
    if (type === "s") {
      // O tamanho é contado em bytes.
      const length = Number(until(":"));
      const out = data.toString("utf8", i + 1, i + 1 + length);
      i += length + 3;
      return out;
    }
    if (type === "a") {
      const count = Number(until(":"));
      i += 1;
      const out: Record<string, unknown> = {};
      for (let n = 0; n < count; n++) out[String(read(depth + 1))] = read(depth + 1);
      i += 1;
      return out;
    }
    throw new Error("tipo");
  };
  try {
    const value = read(0);
    return i === data.length ? value : null;
  } catch {
    return null;
  }
}

// Padrões de Config\Encryption do CodeIgniter 4: AES-256-CTR, SHA512, rawData, sem "info".
// O HMAC é conferido antes: chave ou parâmetros diferentes resultam em null, nunca em lixo.
const ci4Key = (key: string): Buffer =>
  key.startsWith("hex2bin:") ? Buffer.from(key.slice(8), "hex") : key.startsWith("base64:") ? Buffer.from(key.slice(7), "base64") : Buffer.from(key, "utf8");

const derive = (key: string) => Buffer.from(hkdfSync("sha512", ci4Key(key), Buffer.alloc(0), Buffer.alloc(0), 64));

export function decryptCi4(stored: string, key: string): string | null {
  const data = Buffer.from(stored, "base64");
  if (data.length < 80) return null;
  const secret = derive(key);
  const mac = data.subarray(0, 64);
  const body = data.subarray(64);
  if (!timingSafeEqual(mac, createHmac("sha512", secret).update(body).digest())) return null;
  const decipher = createDecipheriv("aes-256-ctr", secret.subarray(0, 32), body.subarray(0, 16));
  return Buffer.concat([decipher.update(body.subarray(16)), decipher.final()]).toString("utf8");
}

/** Usado somente para gerar a massa sintética do ensaio. */
export function encryptCi4(plain: string, key: string): string {
  const secret = derive(key);
  const iv = randomBytes(16);
  const cipher = createCipheriv("aes-256-ctr", secret.subarray(0, 32), iv);
  const body = Buffer.concat([iv, cipher.update(plain, "utf8"), cipher.final()]);
  return Buffer.concat([createHmac("sha512", secret).update(body).digest(), body]).toString("base64");
}
