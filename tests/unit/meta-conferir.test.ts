/** Conferidor da Meta (pnpm meta:conferir): só lê, diz o que falta e nunca mostra token nem segredo. */
import { describe, expect, it } from "vitest";
import { conferirMeta, readEnvFile, REQUIRED_SCOPES } from "../../scripts/meta-conferir";

const ENV = {
  META_APP_ID: "111",
  META_APP_SECRET: "segredo-do-app-que-nao-pode-vazar",
  META_WEBHOOK_VERIFY_TOKEN: "v".repeat(48),
  META_PAGE_ID: "222",
  META_PAGE_ACCESS_TOKEN: "token-da-pagina-que-nao-pode-vazar",
  META_GRAPH_API_VERSION: "v27.0",
};

type Answer = { status?: number; body: unknown };

/** Graph simulada: responde pelo caminho e guarda as chamadas. */
function graph(answers: Record<string, Answer | ((url: URL) => Answer)>) {
  const calls: URL[] = [];
  const fetchImpl = (async (input: string | URL) => {
    const url = new URL(String(input));
    calls.push(url);
    const key = Object.keys(answers).find((path) => url.pathname.endsWith(path));
    const found = key ? answers[key] : { status: 404, body: { error: { code: 803, message: "não encontrado" } } };
    const answer = typeof found === "function" ? found(url) : found;
    const text = typeof answer.body === "string" ? answer.body : JSON.stringify(answer.body);
    return new Response(text, { status: answer.status ?? 200 });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const healthy = {
  "/me": { body: { id: "222", name: "Green Consultoria" } },
  "/debug_token": { body: { data: { is_valid: true, expires_at: 0, app_id: "111", scopes: [...REQUIRED_SCOPES, "pages_manage_ads"] } } },
  "/222/subscribed_apps": { body: { data: [{ id: "111", subscribed_fields: ["leadgen"] }] } },
  "/222/leadgen_forms": { body: { data: [{ id: "900", name: "Plano saúde", status: "ACTIVE" }] } },
  "/green_meta_leads/webhook": (url: URL) => ({ body: url.searchParams.get("hub.verify_token") === ENV.META_WEBHOOK_VERIFY_TOKEN ? url.searchParams.get("hub.challenge")! : "x" }),
};
const failures = (checks: { level: string; item: string }[]) => checks.filter((check) => check.level === "falha").map((check) => check.item);

describe("meta:conferir", () => {
  it("tudo certo: página, app, validade, permissões, assinatura, formulários e aperto de mão do webhook", async () => {
    const { fetchImpl, calls } = graph(healthy);
    const checks = await conferirMeta(ENV, { fetchImpl, webhook: "https://crm.exemplo/green_meta_leads/webhook" });
    expect(failures(checks)).toEqual([]);
    expect(checks.filter((check) => check.level === "aviso")).toEqual([]);
    expect(checks.map((check) => check.detail).join("\n")).toContain("900 · Plano saúde · ACTIVE");
    expect(checks.find((check) => check.item === "Webhook")?.level).toBe("ok");
    // Só leitura: todas as chamadas são GET (o fetch simulado não recebe método, que por padrão é GET).
    expect(calls.every((url) => url.pathname.startsWith("/v27.0/") || url.pathname.endsWith("/webhook"))).toBe(true);
    // Token e segredo nunca vão para a saída.
    const output = JSON.stringify(checks);
    expect(output).not.toContain(ENV.META_PAGE_ACCESS_TOKEN);
    expect(output).not.toContain(ENV.META_APP_SECRET);
    expect(output).not.toContain(ENV.META_WEBHOOK_VERIFY_TOKEN);
  });

  it("aponta token de usuário em vez do da página, app trocado, permissão faltando e assinatura ausente", async () => {
    const { fetchImpl } = graph({
      ...healthy,
      "/me": { body: { id: "333", name: "Pessoa" } },
      "/debug_token": { body: { data: { is_valid: true, expires_at: Math.floor(Date.UTC(2027, 0, 10) / 1000), app_id: "999", scopes: ["pages_show_list"] } } },
      "/222/subscribed_apps": { body: { data: [] } },
    });
    const checks = await conferirMeta(ENV, { fetchImpl, now: new Date("2027-01-01T00:00:00Z") });
    expect(failures(checks)).toEqual(["Token da página", "App do token", "Permissões"]);
    const detail = (item: string) => checks.find((check) => check.item === item)!.detail;
    expect(detail("Token da página")).toContain("Use o token DA PÁGINA");
    expect(detail("Permissões")).toContain("leads_retrieval");
    expect(checks.find((check) => check.item === "Validade do token")?.level).toBe("aviso");
    expect(checks.find((check) => check.item === "Assinatura da página")?.level).toBe("aviso");
  });

  it("várias páginas: confere cada uma com o token dela e aponta a que não tem acesso", async () => {
    const { fetchImpl, calls } = graph({
      ...healthy,
      "/222": { body: { id: "222", name: "Uma", access_token: "token-222" } },
      "/444": { body: { id: "444", name: "Outra", access_token: "token-444" } },
      "/444/subscribed_apps": { body: { data: [] } },
      "/444/leadgen_forms": { body: { data: [{ id: "901", name: "Dental", status: "ACTIVE" }] } },
    });
    const checks = await conferirMeta({ ...ENV, META_PAGE_ID: "222,444,555" }, { fetchImpl });
    expect(failures(checks)).toEqual(["Página 555"]);
    expect(checks.find((check) => check.item === "Assinatura da página (444)")?.level).toBe("aviso");
    expect(calls.find((url) => url.pathname.endsWith("/444/leadgen_forms"))?.searchParams.get("access_token")).toBe("token-444");
    expect(JSON.stringify(checks)).not.toMatch(/token-222|token-444/);
  });

  it("variáveis vazias e webhook não configurado ou com outro token", async () => {
    const empty = await conferirMeta({}, { fetchImpl: graph({}).fetchImpl });
    expect(failures(empty)).toEqual(["META_APP_SECRET", "META_WEBHOOK_VERIFY_TOKEN", "META_PAGE_ID", "META_PAGE_ACCESS_TOKEN"]);

    const off = await conferirMeta(ENV, { fetchImpl: graph({ ...healthy, "/green_meta_leads/webhook": { status: 503, body: "Webhook is not configured" } }).fetchImpl, webhook: "https://crm.exemplo/green_meta_leads/webhook" });
    expect(off.find((check) => check.item === "Webhook")?.detail).toContain("não está configurado");
    const other = await conferirMeta(ENV, { fetchImpl: graph({ ...healthy, "/green_meta_leads/webhook": { status: 403, body: "Forbidden" } }).fetchImpl, webhook: "https://crm.exemplo/green_meta_leads/webhook" });
    expect(other.find((check) => check.item === "Webhook")?.detail).toContain("diferente");
  });

  it("erro da Graph sai com código e frase da Meta, sem a URL", async () => {
    const { fetchImpl } = graph({ ...healthy, "/me": { status: 400, body: { error: { code: 190, message: "Error validating access token" } } } });
    const checks = await conferirMeta(ENV, { fetchImpl });
    const detail = checks.find((check) => check.item === "Token da página")!.detail;
    expect(detail).toContain("código 190");
    expect(detail).not.toContain("graph.facebook.com");
  });

  it("lê arquivo .env com comentários, aspas e CRLF", () => {
    expect(readEnvFile('# comentário\r\nMETA_PAGE_ID="222"\r\nMETA_APP_ID = 111\r\nnada\r\n')).toEqual({ META_PAGE_ID: "222", META_APP_ID: "111" });
  });
});
