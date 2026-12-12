/** R120–R129. O webhook é público (assinado); as demais rotas exigem sessão. */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { meta, metaEnv, notFound, saveSetting, BusinessError, type Database } from "@green/db";
import { isPageWebhook, toInt, webhookEvents } from "@green/domain";
import { requireAdmin, requireMeta } from "../auth";
import type { Config } from "../config";
import { body, done, param, query } from "./util";

export const WEBHOOK_PATH = "/green_meta_leads/webhook";
export const WEBHOOK_MAX_BYTES = 2_097_152;

const text = (reply: FastifyReply, status: number, message: string) => reply.status(status).type("text/plain; charset=UTF-8").send(message);
const sameText = (a: string, b: string) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
};

export async function webhookRoutes(app: FastifyInstance, db: Database, config: Config) {
  await app.register(async (scope) => {
    // A assinatura é calculada sobre os bytes originais: nenhum parser pode tocar no corpo.
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", { parseAs: "buffer" }, (_request, payload, next) => next(null, payload));
    scope.setErrorHandler((error: { statusCode?: number }, request, reply) => {
      if (error.statusCode === 413) return text(reply, 413, "Payload too large");
      request.log.error("falha no webhook");
      return text(reply, error.statusCode && error.statusCode < 500 ? error.statusCode : 500, "Temporary webhook storage failure");
    });

    scope.get(WEBHOOK_PATH, async (request, reply) => {
      const expected = config.META_WEBHOOK_VERIFY_TOKEN;
      if (!expected) return text(reply, 503, "Webhook is not configured");
      const q = request.query as Record<string, unknown>;
      const mode = q["hub.mode"] ?? q.hub_mode;
      const token = q["hub.verify_token"] ?? q.hub_verify_token;
      const challenge = q["hub.challenge"] ?? q.hub_challenge;
      if (mode !== "subscribe" || typeof token !== "string" || !sameText(expected, token) || typeof challenge !== "string" || !challenge) {
        return text(reply, 403, "Webhook verification failed");
      }
      return text(reply, 200, challenge);
    });

    scope.post(WEBHOOK_PATH, { bodyLimit: WEBHOOK_MAX_BYTES }, async (request, reply) => {
      if (!config.META_APP_SECRET) return text(reply, 503, "Webhook is not configured");
      const raw = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
      const signature = String(request.headers["x-hub-signature-256"] ?? "").trim().match(/^sha256=([a-f0-9]{64})$/i)?.[1];
      const expected = createHmac("sha256", config.META_APP_SECRET).update(raw).digest("hex");
      if (!signature || !sameText(expected, signature.toLowerCase())) return text(reply, 403, "Invalid signature");

      let payload: unknown = null;
      try {
        payload = JSON.parse(raw.toString("utf8"));
      } catch {
        /* tratado abaixo */
      }
      if (!isPageWebhook(payload)) return text(reply, 400, "Invalid webhook payload");
      if (!config.META_PAGE_ID) return text(reply, 503, "Webhook is not configured");

      const events = webhookEvents(payload, config.META_PAGE_ID);
      if (events.length) {
        try {
          await meta.enqueue(db, events);
        } catch {
          // A Meta reenvia; sem conteúdo do pedido nem detalhes da exceção nos logs.
          request.log.error("falha ao enfileirar evento da Meta");
          return text(reply, 500, "Temporary webhook storage failure");
        }
      }
      return text(reply, 200, "EVENT_RECEIVED");
    });
  });
}

export function metaRoutes(app: FastifyInstance, db: Database, config: Config) {
  const env = metaEnv(config as Record<string, unknown> as Record<string, string | undefined>);
  const view = async (request: FastifyRequest) => requireMeta(request, "view");
  const sync = (message: string) => async (request: FastifyRequest) => requireMeta(request, "sync", message);
  const admin = async (request: FastifyRequest) => requireAdmin(request);

  app.get("/meta/overview", { preHandler: view }, async () => ({ ...(await meta.overview(db)), token_configured: !!env.accessToken }));
  app.get("/meta/leads", { preHandler: view }, async (r) => ({ data: await meta.listRaw(db, query(r)) }));
  app.get("/meta/leads/:id", { preHandler: view }, async (r) => {
    const lead = await meta.getRaw(db, param(r));
    if (!lead) throw notFound("Lead não encontrado.");
    return { data: lead };
  });

  app.post("/meta/sync", { preHandler: sync("Você não tem permissão para sincronizar.") }, async (r) => {
    const result = await meta.runSync(db, env, r.user.id);
    return { success: result.success, message: `${result.success ? "Sincronização concluída. " : "Sincronização falhou. "}${result.message}`, details: result };
  });
  app.post("/meta/reprocess", { preHandler: sync("Você não tem permissão para reprocessar.") }, async (r) => {
    const id = toInt(body(r).id);
    if (!id) throw new BusinessError("Lead inválido.");
    return meta.reprocessRaw(db, id, r.user.id);
  });

  app.get("/meta/settings", { preHandler: admin }, async (r) => {
    const { formIds, sinceDays } = await meta.syncSettings(db);
    return {
      graph_version: env.graphVersion,
      form_ids: formIds,
      since_days: sinceDays,
      token_configured: !!env.accessToken,
      app_secret_configured: !!config.META_APP_SECRET,
      verify_token_configured: !!config.META_WEBHOOK_VERIFY_TOKEN,
      page_id_configured: !!env.pageId,
      webhook_url: `${r.protocol}://${r.host}${WEBHOOK_PATH}`,
      queue: await meta.queueStats(db),
    };
  });
  app.post("/meta/settings", { preHandler: admin }, async (r) => {
    const input = body(r);
    await saveSetting(db, "green_meta_form_ids", String(input.green_meta_form_ids ?? "").trim());
    await saveSetting(db, "green_meta_since_days", String(toInt(input.green_meta_since_days) || 30));
    return done("Configurações salvas.");
  });
}
