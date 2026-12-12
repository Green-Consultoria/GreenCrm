/**
 * Cliente mínimo da Graph API. Os erros levam apenas status HTTP e código da Graph:
 * a URL contém o token de acesso e nunca pode chegar a logs ou ao banco.
 */
export class MetaGraphError extends Error {
  constructor(
    readonly httpStatus: number | null = null,
    readonly graphCode: number | null = null,
  ) {
    super("Meta Graph API request failed.");
    this.name = "MetaGraphError";
  }
}

export interface MetaEnv {
  pageId: string;
  accessToken: string;
  /** Padrão do plugin; conferir na Meta antes da homologação. */
  graphVersion: string;
  graphBaseUrl: string;
}

export const metaEnv = (env: Record<string, string | undefined>): MetaEnv => ({
  pageId: (env.META_PAGE_ID ?? "").trim(),
  accessToken: (env.META_PAGE_ACCESS_TOKEN ?? "").trim(),
  graphVersion: (env.META_GRAPH_API_VERSION ?? "").trim() || "v27.0",
  graphBaseUrl: (env.META_GRAPH_BASE_URL ?? "").trim().replace(/\/+$/, "") || "https://graph.facebook.com",
});

export function graphUrl(env: MetaEnv, path: string[], params: Record<string, string | number>): string {
  const query = new URLSearchParams(Object.entries({ ...params, access_token: env.accessToken }).map(([k, v]): [string, string] => [k, String(v)]));
  return `${env.graphBaseUrl}/${[env.graphVersion, ...path].map(encodeURIComponent).join("/")}?${query}`;
}

export async function graphGet(env: MetaEnv, url: string, timeoutMs = 60_000): Promise<Record<string, any>> {
  // O token só é enviado ao endereço configurado (inclusive em paginação).
  if (!url.startsWith(`${env.graphBaseUrl}/`)) throw new MetaGraphError();
  let status: number;
  let body: string;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: "error" });
    status = response.status;
    body = await response.text();
  } catch {
    throw new MetaGraphError();
  }
  let json: any;
  try {
    json = JSON.parse(body);
  } catch {
    throw new MetaGraphError(status);
  }
  if (!json || typeof json !== "object") throw new MetaGraphError(status);
  if (status >= 400 || json.error) {
    const code = Number(json.error?.code);
    throw new MetaGraphError(status || null, Number.isFinite(code) ? code : null);
  }
  return json;
}
