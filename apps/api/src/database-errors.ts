/**
 * G41 · falha do banco com retorno compreensível. Timeout, trava e conexão caída viram 503 com uma mensagem que diz
 * o que a pessoa pode fazer, sem código SQL, nome de tabela, endereço ou credencial. O detalhe técnico fica só no
 * código (`database_timeout`, `database_busy`, `database_unavailable`) e no log, que traz apenas esse código.
 */
const CONNECTION_CODES = new Set([
  "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "EPIPE", "57P01", "57P02", "57P03", "53300",
  // Rede sem rota até o banco, como a conexão direta do Supabase (só IPv6) vista de um provedor só IPv4.
  "ENETUNREACH", "EHOSTUNREACH", "ENETDOWN", "EADDRNOTAVAIL",
  // Certificado do banco não reconhecido (por exemplo, DATABASE_CA ausente): a conexão é recusada, não é erro de programa.
  "SELF_SIGNED_CERT_IN_CHAIN", "DEPTH_ZERO_SELF_SIGNED_CERT", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "ERR_TLS_CERT_ALTNAME_INVALID",
]);
const CONNECTION_PREFIXES = ["08", "CERT_", "ERR_TLS_", "ERR_SSL_"];
const CONNECTION_TEXT = /timeout exceeded when trying to connect|connection terminated|client has encountered a connection error|cannot use a pool after calling end|server closed the connection|too many clients|does not support SSL connections/i;

export interface DatabaseFailure {
  code: "database_timeout" | "database_busy" | "database_unavailable";
  message: string;
}

const codeOf = (error: unknown): string => String((error as { code?: unknown })?.code ?? "");
const isConnectionCode = (code: string) => CONNECTION_CODES.has(code) || CONNECTION_PREFIXES.some((prefix) => code.startsWith(prefix));

export function databaseFailure(error: unknown, mutating: boolean): DatabaseFailure | null {
  const code = codeOf(error);
  const text = String((error as Error)?.message ?? "");
  const check = mutating ? " Se era um cadastro ou uma baixa, confira na lista antes de repetir." : "";
  if (code === "57014" || /statement timeout/i.test(text)) {
    return { code: "database_timeout", message: `O banco de dados demorou mais que o limite para responder. Tente de novo; se continuar, avise o suporte.${check}` };
  }
  if (code === "55P03" || /lock timeout/i.test(text)) {
    return { code: "database_busy", message: `Outra operação está usando estes dados. Tente de novo em instantes.${check}` };
  }
  const inner = (error as { errors?: unknown[] })?.errors;
  const connection = isConnectionCode(code) || CONNECTION_TEXT.test(text) || (Array.isArray(inner) && inner.some((e) => isConnectionCode(codeOf(e))));
  if (connection) return { code: "database_unavailable", message: `O banco de dados está indisponível no momento. Tente de novo em instantes.${check}` };
  return null;
}
