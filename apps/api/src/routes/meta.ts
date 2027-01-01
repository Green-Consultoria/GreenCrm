/** R120–R129. O webhook é público (assinado); as demais rotas exigem sessão. */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply } from "fastify";
import { listResponse, meta, metaEnv, notFound, queueHealth, BusinessError, type Database } from "@green/db";
import { isPageWebhook, metaPageIds, toInt, webhookEvents } from "@green/domain";
import { workerThresholds, type Config } from "../config";
import { body, done, param, query } from "./util";

export const WEBHOOK_PATH = "/green_meta_leads/webhook";
export const WEBHOOK_MAX_BYTES = 2_097_152;
/** Eventos aceitos por entrega. A Meta manda poucos por vez; o excedente é recuperado pela sincronização. */
export const WEBHOOK_MAX_EVENTS = 1_000;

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
      if (error.statusCode === 429) return text(reply, 429, "Too many requests");
      request.log.error("falha no webhook");
      return text(reply, error.statusCode && error.statusCode < 500 ? error.statusCode : 500, "Temporary webhook storage failure");
    });

    const limit = { config: { rateLimit: { max: config.WEBHOOK_RATE_LIMIT_PER_MINUTE, timeWindow: "1 minute" } } };
    scope.get(WEBHOOK_PATH, limit, async (request, reply) => {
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

    scope.post(WEBHOOK_PATH, { bodyLimit: WEBHOOK_MAX_BYTES, ...limit }, async (request, reply) => {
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
      const pageIds = metaPageIds(config.META_PAGE_ID);
      if (!pageIds.length) return text(reply, 503, "Webhook is not configured");

      // Lote com teto: quem passa disso é recuperado por "Sincronizar", e o log leva só a contagem.
      const all = webhookEvents(payload, pageIds);
      const events = all.slice(0, WEBHOOK_MAX_EVENTS);
      if (all.length > events.length) request.log.warn({ ignored: all.length - events.length }, "eventos do webhook acima do teto");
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
  app.get("/meta/overview", async () => ({ ...(await meta.overview(db)), token_configured: !!env.accessToken, queue_health: await queueHealth.queueHealth(db, workerThresholds(config)) }));
  app.get("/meta/leads", async (r) => listResponse(db, r.user, "meta_lead", meta.rawList(r.user, query(r)), query(r)));
  app.get("/meta/leads/:id", async (r) => {
    const lead = await meta.getRaw(db, r.user, param(r));
    if (!lead) throw notFound("Lead não encontrado.");
    return { data: lead };
  });

  // Só registra o pedido: quem busca na Meta é o worker, e a tela acompanha pelo /meta/overview.
  app.post("/meta/sync", async (r) => {
    const run = await meta.requestSync(db, r.user.id);
    return { success: true, message: run.already ? "Já há uma sincronização em andamento." : "Sincronização na fila.", run_id: run.run_id, status: run.status };
  });
  app.post("/meta/reprocess", async (r) => {
    const id = toInt(body(r).id);
    if (!id) throw new BusinessError("Lead inválido.");
    return meta.reprocessRaw(db, id, r.user.id);
  });

  app.post("/meta/requeue", async (r) => done(`${await meta.requeueFailed(db, r.user.id)} evento(s) devolvido(s) à fila.`));

  app.get("/meta/settings", async (r) => {
    const { formIds, sinceDays } = await meta.syncSettings(db);
    return {
      graph_version: env.graphVersion,
      form_ids: formIds,
      since_days: sinceDays,
      token_configured: !!env.accessToken,
      app_secret_configured: !!config.META_APP_SECRET,
      verify_token_configured: !!config.META_WEBHOOK_VERIFY_TOKEN,
      page_id_configured: !!env.pageIds.length,
      page_count: env.pageIds.length,
      webhook_url: `${r.protocol}://${r.host}${WEBHOOK_PATH}`,
      queue: await meta.queueStats(db),
      queue_health: await queueHealth.queueHealth(db, workerThresholds(config)),
    };
  });
  app.post("/meta/settings", async (r) => {
    await meta.saveSyncSettings(db, body(r), r.user.id);
    return done("Configurações salvas.");
  });
}
