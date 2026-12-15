/**
 * Entrega controlada de um evento de lead a um ambiente de HOMOLOGAÇÃO (G45): pnpm meta:evento
 *
 *   META_APP_SECRET=<segredo do app de teste> pnpm meta:evento --url https://homologacao.exemplo/green_meta_leads/webhook \
 *     --page-id <id da página de teste> --leadgen-id <id de um lead de teste da Meta> --repeticoes 2 --confirmo-homologacao
 *
 * Reenvia, assinado como a Meta assina, o mesmo evento que a ferramenta de teste de Lead Ads gerou, para provar que a entrega
 * repetida não duplica o lead. O segredo vem só do ambiente (nunca da linha de comando) e nunca é impresso.
 *
 * Trava de segurança: sem `--confirmo-homologacao` não envia nada; recusa HTTP que não seja da própria máquina e qualquer
 * endereço listado em GREEN_PRODUCAO_HOSTS (separe por vírgula). O callback de produção não pode ser tocado por este script.
 */
import { createHmac } from "node:crypto";

export interface DeliveryOptions {
  url: string;
  secret: string;
  pageId: string;
  leadgenId: string;
  formId?: string;
  repetitions?: number;
  fetchImpl?: typeof fetch;
}

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** Devolve o motivo da recusa, ou `null` quando o endereço pode receber o evento. */
export function refuseTarget(rawUrl: string, options: { productionHosts?: string; confirmed: boolean }): string | null {
  if (!options.confirmed) return "Falta --confirmo-homologacao: este comando escreve num ambiente externo e só roda com a confirmação de quem o executa.";
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return "Endereço inválido.";
  }
  const host = url.hostname.toLowerCase();
  const production = (options.productionHosts ?? "").split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
  if (production.includes(host) || production.includes(url.host.toLowerCase())) return `O endereço ${host} está em GREEN_PRODUCAO_HOSTS: este script não entrega eventos à produção.`;
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOCAL.has(host))) return "Use https (http só para a própria máquina).";
  if (url.username || url.password) return "O endereço não pode trazer usuário ou senha.";
  if (!url.pathname.endsWith("/green_meta_leads/webhook")) return "O caminho precisa terminar em /green_meta_leads/webhook.";
  return null;
}

export const eventBody = ({ pageId, leadgenId, formId }: Pick<DeliveryOptions, "pageId" | "leadgenId" | "formId">) =>
  JSON.stringify({
    object: "page",
    entry: [{ id: pageId, changes: [{ field: "leadgen", value: { leadgen_id: leadgenId, page_id: pageId, ...(formId ? { form_id: formId } : {}) } }] }],
  });

export const signature = (secret: string, body: string) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

/** Envia o mesmo corpo assinado `repetitions` vezes, em série, e devolve a situação e o tempo de cada tentativa. */
export async function deliver(options: DeliveryOptions) {
  const body = eventBody(options);
  const send = options.fetchImpl ?? fetch;
  const attempts: { status: number; ms: number }[] = [];
  for (let i = 0; i < (options.repetitions ?? 1); i += 1) {
    const started = Date.now();
    const response = await send(options.url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-hub-signature-256": signature(options.secret, body) },
      body,
      redirect: "error",
    });
    attempts.push({ status: response.status, ms: Date.now() - started });
  }
  return attempts;
}

function flag(name: string) {
  const index = process.argv.indexOf(`--${name}`);
  return index > 0 ? process.argv[index + 1] : undefined;
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/meta-evento-teste.ts")) {
  const url = flag("url") ?? "";
  const refusal = refuseTarget(url, { productionHosts: process.env.GREEN_PRODUCAO_HOSTS, confirmed: process.argv.includes("--confirmo-homologacao") });
  const secret = process.env.META_APP_SECRET ?? "";
  const pageId = flag("page-id") ?? "";
  const leadgenId = flag("leadgen-id") ?? "";
  const missing = [!secret && "META_APP_SECRET (variável de ambiente)", !pageId && "--page-id", !leadgenId && "--leadgen-id"].filter(Boolean);
  if (refusal || missing.length) {
    console.error(refusal ?? `Faltam: ${missing.join(", ")}.`);
    process.exit(2);
  }
  const repetitions = Math.min(5, Math.max(1, Number(flag("repeticoes")) || 1));
  console.log(`Destino: ${new URL(url).origin} · evento ${leadgenId} · ${repetitions} entrega(s) idêntica(s)`);
  const attempts = await deliver({ url, secret, pageId, leadgenId, formId: flag("form-id"), repetitions });
  attempts.forEach((attempt, index) => console.log(`entrega ${index + 1}: HTTP ${attempt.status} em ${attempt.ms} ms`));
  process.exit(attempts.every((attempt) => attempt.status === 200) ? 0 : 1);
}
