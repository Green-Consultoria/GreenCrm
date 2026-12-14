export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly data: any = null) {
    super(message);
  }
}

let tokenProvider: () => Promise<string | null> = async () => null;
let unauthorized: (message: string) => void = () => {};
let forbidden: () => void = () => {};

export function configureApi(options: { token: () => Promise<string | null>; onUnauthorized: (message: string) => void; onForbidden: () => void }) {
  tokenProvider = options.token;
  unauthorized = options.onUnauthorized;
  forbidden = options.onForbidden;
}

export async function api<T = any>(path: string, options: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const token = await tokenProvider();
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const method = options.method ?? (options.body !== undefined || options.form ? "POST" : "GET");

  let response: Response;
  try {
    response = await fetch(`/api${path}`, { method, headers, body: options.form ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined) });
  } catch {
    throw new ApiError("Sem conexão com o servidor.", 0);
  }
  const data = response.headers.get("content-type")?.includes("json") ? await response.json() : null;
  if (!response.ok || data?.success === false) {
    // 401: sessão expirada. 403 no_access: conta desativada, sem perfil ou sessão revogada.
    if (response.status === 401 || data?.code === "no_access") unauthorized(data?.code === "no_access" ? data.message : "");
    // Recusa com a sessão válida: o acesso pode ter mudado desde que a tela foi aberta.
    else if (response.status === 403) forbidden();
    throw new ApiError(data?.message ?? "Não foi possível concluir a operação.", response.status, data);
  }
  return data as T;
}

export const post = <T = any>(path: string, body: unknown = {}) => api<T>(path, { method: "POST", body });
export const del = <T = any>(path: string) => api<T>(path, { method: "DELETE" });

/** Chave de um envio: repetir o mesmo envio não faz a operação duas vezes. Vale também fora de HTTPS. */
export const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

export function qs(params: Record<string, unknown>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  const text = search.toString();
  return text ? `?${text}` : "";
}
