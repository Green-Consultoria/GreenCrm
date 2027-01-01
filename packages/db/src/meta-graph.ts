import { metaPageIds } from "@green/domain";

/**
 * Cliente mínimo da Graph API. Os erros levam apenas status HTTP e código da Graph:
 * a URL contém o token de acesso e nunca pode chegar a logs ou ao banco.
 */
/** Por que a chamada falhou, para o retorno ser compreensível sem expor URL nem token. */
export type GraphFailure = "timeout" | "unreachable" | "invalid_response" | "refused";

export class MetaGraphError extends Error {
  constructor(
    readonly httpStatus: number | null = null,
    readonly graphCode: number | null = null,
    readonly reason: GraphFailure = "refused",
  ) {
    super("Meta Graph API request failed.");
    this.name = "MetaGraphError";
  }
}

/** Texto para quem usa a tela. Só o que a pessoa pode agir: nunca a URL, o token nem o corpo da resposta. */
export function describeGraphFailure(error: MetaGraphError, timeoutMs: number): string {
  if (error.reason === "timeout") return `A Meta demorou mais de ${Math.round(timeoutMs / 1000)} s para responder. Tente de novo mais tarde; o webhook continua recebendo os leads novos.`;
  if (error.reason === "unreachable") return "Não foi possível falar com a Meta agora. Tente de novo em instantes.";
  if (error.reason === "invalid_response") return "A Meta respondeu algo que o sistema não entendeu. Tente de novo; se repetir, avise o suporte.";
  if (error.graphCode === 190 || error.httpStatus === 401) return "A Meta recusou o acesso: o token da página está inválido ou vencido. Peça a um administrador para renová-lo.";
  if (error.httpStatus === 429 || [4, 17, 32, 613].includes(error.graphCode ?? -1)) return "A Meta pediu para reduzir o ritmo de consultas. Tente de novo mais tarde.";
  return "A Meta recusou o pedido. Confira os IDs dos formulários e as permissões da página.";
}

export interface MetaEnv {
  pageIds: string[];
  /** Com uma página, o token dela; com várias, o do usuário do sistema, trocado pelo de cada página em pageEnv. */
  accessToken: string;
  /** Padrão do plugin; conferir na Meta antes da homologação. */
  graphVersion: string;
  graphBaseUrl: string;
  /** Tempo máximo de cada chamada. Passou disso, a chamada é abandonada e o evento volta para nova tentativa. */
  timeoutMs: number;
}

const DEFAULT_TIMEOUT_MS = 20_000;
const timeout = (value: string | undefined) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1_000 && parsed <= 120_000 ? parsed : DEFAULT_TIMEOUT_MS;
};

export const metaEnv = (env: Record<string, string | undefined>): MetaEnv => ({
  pageIds: metaPageIds(env.META_PAGE_ID),
  accessToken: (env.META_PAGE_ACCESS_TOKEN ?? "").trim(),
  graphVersion: (env.META_GRAPH_API_VERSION ?? "").trim() || "v27.0",
  graphBaseUrl: (env.META_GRAPH_BASE_URL ?? "").trim().replace(/\/+$/, "") || "https://graph.facebook.com",
  timeoutMs: timeout(env.META_GRAPH_TIMEOUT_MS?.trim()),
});

export function graphUrl(env: MetaEnv, path: string[], params: Record<string, string | number>): string {
  const query = new URLSearchParams(Object.entries({ ...params, access_token: env.accessToken }).map(([k, v]): [string, string] => [k, String(v)]));
  return `${env.graphBaseUrl}/${[env.graphVersion, ...path].map(encodeURIComponent).join("/")}?${query}`;
}

export async function graphGet(env: MetaEnv, url: string, timeoutMs = env.timeoutMs): Promise<Record<string, any>> {
  // O token só é enviado ao endereço configurado (inclusive em paginação).
  if (!url.startsWith(`${env.graphBaseUrl}/`)) throw new MetaGraphError();
  let status: number;
  let body: string;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: "error" });
    status = response.status;
    body = await response.text();
  } catch (error) {
    // AbortSignal.timeout rejeita com TimeoutError, tanto na espera pelos cabeçalhos quanto na leitura do corpo.
    throw new MetaGraphError(null, null, (error as Error)?.name === "TimeoutError" ? "timeout" : "unreachable");
  }
  let json: any;
  try {
    json = JSON.parse(body);
  } catch {
    throw new MetaGraphError(status, null, "invalid_response");
  }
  if (!json || typeof json !== "object") throw new MetaGraphError(status, null, "invalid_response");
  if (status >= 400 || json.error) {
    const code = Number(json.error?.code);
    throw new MetaGraphError(status || null, Number.isFinite(code) ? code : null);
  }
  return json;
}

const pageTokens = new WeakMap<MetaEnv, Map<string, string>>();

/**
 * Executa com o token da página. Com uma página só, o token configurado já é o dela. Com várias, ele é trocado pelo de
 * cada página, guardado só na memória do processo e esquecido se a Meta o recusar.
 */
export async function withPage<T>(env: MetaEnv, pageId: string, run: (page: MetaEnv) => Promise<T>): Promise<T> {
  if (env.pageIds.length < 2) return run(env);
  const tokens = pageTokens.get(env) ?? new Map<string, string>();
  pageTokens.set(env, tokens);
  let accessToken = tokens.get(pageId);
  if (!accessToken) {
    const page = await graphGet(env, graphUrl(env, [pageId], { fields: "id,access_token" }));
    if (String(page.id ?? "") !== pageId || typeof page.access_token !== "string" || !page.access_token) throw new MetaGraphError();
    accessToken = page.access_token as string;
    tokens.set(pageId, accessToken);
  }
  try {
    return await run({ ...env, accessToken });
  } catch (error) {
    if (error instanceof MetaGraphError && error.graphCode === 190) tokens.delete(pageId);
    throw error;
  }
}
