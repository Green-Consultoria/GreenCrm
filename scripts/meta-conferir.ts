/**
 * Confere, só lendo, se os dados da Meta estão prontos para ligar os leads do Facebook: pnpm meta:conferir
 *
 *   pnpm meta:conferir --env .env.green-web [--webhook https://crm.greenconsultoria.com.br/green_meta_leads/webhook]
 *
 * Lê META_APP_ID, META_APP_SECRET, META_WEBHOOK_VERIFY_TOKEN, META_PAGE_ID, META_PAGE_ACCESS_TOKEN e
 * META_GRAPH_API_VERSION do arquivo indicado (ou do ambiente). Pergunta à Graph se o token é da página certa, de qual app,
 * se vence e com quais permissões; se o app já está assinado em "leadgen" na página; e lista os formulários de Lead Ads.
 * Com --webhook, faz o mesmo aperto de mão que a Meta faz ao salvar o callback (GET com hub.challenge): não grava nada.
 *
 * Nada é escrito na Meta nem no CRM. Token e segredo vão só nas chamadas à Graph e nunca aparecem na saída.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { metaPageIds } from "@green/domain";

export type Level = "ok" | "aviso" | "falha";
export interface Check { level: Level; item: string; detail: string }

/** Permissões que o worker e o webhook usam para ler os leads da página. */
export const REQUIRED_SCOPES = ["leads_retrieval", "pages_manage_metadata", "pages_show_list", "pages_read_engagement", "ads_management"];

const GRAPH = "https://graph.facebook.com";

export function readEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    out[match[1]] = match[2].trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return out;
}

interface Options { fetchImpl?: typeof fetch; webhook?: string; now?: Date; graphBase?: string }

/** Erro da Graph sem URL nem token: só o código e a frase da Meta. */
const graphError = (json: any, status: number) => {
  const error = json?.error;
  return error ? `Meta respondeu ${status}, código ${error.code ?? "?"}: ${String(error.message ?? "").slice(0, 160)}` : `Meta respondeu ${status}.`;
};

export async function conferirMeta(env: Record<string, string | undefined>, options: Options = {}): Promise<Check[]> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const base = options.graphBase ?? GRAPH;
  const now = options.now ?? new Date();
  const checks: Check[] = [];
  const add = (level: Level, item: string, detail: string) => checks.push({ level, item, detail });
  const value = (name: string) => (env[name] ?? "").trim();

  const appId = value("META_APP_ID");
  const secret = value("META_APP_SECRET");
  const verify = value("META_WEBHOOK_VERIFY_TOKEN");
  const pageIds = metaPageIds(value("META_PAGE_ID"));
  const pageId = pageIds[0] ?? "";
  const many = pageIds.length > 1;
  const token = value("META_PAGE_ACCESS_TOKEN");
  const version = value("META_GRAPH_API_VERSION") || "v27.0";

  for (const [name, present, why] of [
    ["META_APP_SECRET", secret, "confere a assinatura de cada aviso do webhook"],
    ["META_WEBHOOK_VERIFY_TOKEN", verify, "a Meta o envia ao salvar o callback"],
    ["META_PAGE_ID", pageId, "só os avisos desta página são aceitos"],
    ["META_PAGE_ACCESS_TOKEN", token, "o worker busca cada lead com ele"],
  ] as const) add(present ? "ok" : "falha", name, present ? "preenchido" : `vazio: ${why}.`);
  add(appId ? "ok" : "aviso", "META_APP_ID", appId ? "preenchido" : "vazio: sem ele não dá para conferir validade, app e permissões do token (só este script usa).");
  if (verify && verify.length < 32) add("aviso", "META_WEBHOOK_VERIFY_TOKEN", "curto: use ao menos 32 caracteres aleatórios.");
  add(/^v\d+\.\d+$/.test(version) ? "ok" : "falha", "META_GRAPH_API_VERSION", /^v\d+\.\d+$/.test(version) ? version : `"${version}" não é uma versão (ex.: v27.0).`);

  const get = async (path: string, params: Record<string, string>): Promise<{ ok: boolean; status: number; json: any }> => {
    const url = `${base}/${version}/${path}?${new URLSearchParams(params)}`;
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(20_000), redirect: "error" });
      const json: any = await response.json().catch(() => null);
      return { ok: response.ok && !json?.error, status: response.status, json };
    } catch (error) {
      return { ok: false, status: 0, json: { error: { code: "rede", message: (error as Error)?.name === "TimeoutError" ? "sem resposta em 20 s" : "sem conexão com a Graph" } } };
    }
  };

  if (token && pageId) {
    /** Páginas a conferir, cada uma com o token dela. */
    const pages: { id: string; token: string; tag: string }[] = [];
    if (many) {
      for (const id of pageIds) {
        const page = await get(id, { fields: "id,name,access_token", access_token: token });
        if (page.ok && String(page.json.id) === id && page.json.access_token) {
          add("ok", `Página ${id}`, `${page.json.name ?? "sem nome"}: acesso confirmado.`);
          pages.push({ id, token: page.json.access_token, tag: ` (${id})` });
        } else add("falha", `Página ${id}`, page.ok ? "a Meta não devolveu o token dela. Com várias páginas, use o token do usuário do sistema com acesso a todas." : graphError(page.json, page.status));
      }
    } else pages.push({ id: pageId, token, tag: "" });

    const me = many ? null : await get("me", { fields: "id,name", access_token: token });
    if (!me) { /* várias páginas: conferidas acima */ }
    else if (!me.ok) add("falha", "Token da página", `${graphError(me.json, me.status)} Gere de novo o token da página.`);
    else if (String(me.json.id) !== pageId) add("falha", "Token da página", `o token é do objeto ${me.json.id} (${me.json.name ?? "sem nome"}), não da página ${pageId}. Use o token DA PÁGINA, não o do usuário.`);
    else add("ok", "Token da página", `é da página ${me.json.name ?? pageId} (${pageId}).`);

    if (appId && secret) {
      const debug = await get("debug_token", { input_token: token, access_token: `${appId}|${secret}` });
      const data = debug.json?.data;
      if (!debug.ok || !data) add("falha", "Validade do token", `${graphError(debug.json, debug.status)} Confira META_APP_ID e META_APP_SECRET.`);
      else {
        if (!data.is_valid) add("falha", "Validade do token", "a Meta diz que o token não vale mais. Gere outro.");
        else if (!data.expires_at) add("ok", "Validade do token", "não vence (token de usuário do sistema ou de página de longa duração).");
        else {
          const days = Math.floor((data.expires_at * 1000 - now.getTime()) / 86_400_000);
          add(days < 30 ? "aviso" : "ok", "Validade do token", `vence em ${new Date(data.expires_at * 1000).toISOString().slice(0, 10)} (${days} dia(s)). Prefira o token de um usuário do sistema, que não vence.`);
        }
        if (data.app_id && String(data.app_id) !== appId) add("falha", "App do token", `o token foi gerado pelo app ${data.app_id}, não pelo ${appId}: a assinatura dos avisos não vai bater com META_APP_SECRET.`);
        else add("ok", "App do token", `gerado pelo app ${appId}.`);
        const scopes: string[] = Array.isArray(data.scopes) ? data.scopes : [];
        const missing = REQUIRED_SCOPES.filter((scope) => !scopes.includes(scope));
        add(missing.length ? "falha" : "ok", "Permissões", missing.length ? `faltam: ${missing.join(", ")}. Gere o token de novo marcando essas permissões.` : REQUIRED_SCOPES.join(", "));
      }
    }

    for (const page of pages) {
      const subscribed = await get(`${page.id}/subscribed_apps`, { access_token: page.token });
      if (!subscribed.ok) add("aviso", `Assinatura da página${page.tag}`, graphError(subscribed.json, subscribed.status));
      else {
        const apps: any[] = Array.isArray(subscribed.json.data) ? subscribed.json.data : [];
        const mine = apps.find((app) => !appId || String(app.id) === appId);
        const fields: string[] = mine?.subscribed_fields ?? [];
        if (mine && fields.includes("leadgen")) add("ok", `Assinatura da página${page.tag}`, `app ${mine.id} assinado em leadgen.`);
        else add("aviso", `Assinatura da página${page.tag}`, "o app ainda não recebe leadgen desta página. Assine na janela da virada (ATIVACAO-PRODUCAO.md, seção 3).");
      }

      const forms = await get(`${page.id}/leadgen_forms`, { fields: "id,name,status", limit: "50", access_token: page.token });
      if (!forms.ok) add("falha", `Formulários${page.tag}`, `${graphError(forms.json, forms.status)} Sem leads_retrieval ou sem acesso aos anúncios da página.`);
      else {
        const list: any[] = Array.isArray(forms.json.data) ? forms.json.data : [];
        add(list.length ? "ok" : "aviso", `Formulários${page.tag}`, list.length ? `${list.length} encontrado(s). Em Leads Meta Ads → Configurações, deixe Form IDs vazio para buscar todos, ou informe os que quiser:` : "nenhum formulário de Lead Ads nesta página.");
        for (const form of list) add("ok", "  formulário", `${form.id} · ${form.name ?? "sem nome"} · ${form.status ?? "?"}`);
      }
    }
  }

  if (options.webhook && verify) {
    const challenge = randomBytes(9).toString("hex");
    const url = new URL(options.webhook);
    url.search = new URLSearchParams({ "hub.mode": "subscribe", "hub.verify_token": verify, "hub.challenge": challenge }).toString();
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(20_000), redirect: "error" });
      const body = (await response.text()).trim();
      if (response.status === 200 && body === challenge) add("ok", "Webhook", `${url.host} responde ao aperto de mão com o mesmo token.`);
      else if (response.status === 503) add("falha", "Webhook", `${url.host} diz que o webhook não está configurado: faltam META_APP_SECRET/META_WEBHOOK_VERIFY_TOKEN no Railway (serviço web).`);
      else if (response.status === 403) add("falha", "Webhook", `${url.host} recusou o token: o META_WEBHOOK_VERIFY_TOKEN do Railway é diferente deste.`);
      else add("falha", "Webhook", `${url.host} respondeu ${response.status}.`);
    } catch {
      add("falha", "Webhook", `${url.host} não respondeu.`);
    }
  }
  return checks;
}

async function main() {
  const args = process.argv.slice(2);
  const arg = (name: string) => {
    const at = args.indexOf(name);
    return at >= 0 ? args[at + 1] : undefined;
  };
  const file = arg("--env");
  const env = { ...process.env, ...(file ? readEnvFile(readFileSync(file, "utf8")) : {}) };
  const checks = await conferirMeta(env, { webhook: arg("--webhook") });
  const mark = { ok: "OK   ", aviso: "AVISO", falha: "FALHA" } as const;
  for (const check of checks) console.log(`${mark[check.level]} ${check.item}: ${check.detail}`);
  const failed = checks.filter((check) => check.level === "falha").length;
  console.log(failed ? `\n${failed} falha(s). Corrija antes de ligar.` : "\nPronto para ligar, conforme os avisos acima.");
  process.exit(failed ? 1 : 0);
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/meta-conferir.ts")) void main();
