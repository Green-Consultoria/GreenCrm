import { existsSync } from "node:fs";
import { join } from "node:path";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import compress from "@fastify/compress";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import { BusinessError, createVaultCipher, listMigrations, pendingMigrations, queueHealth, type Database } from "@green/db";
import { authorize, guardRoutes } from "./access";
import { authenticate, createVerifier, publicAuthRoutes, sessionRoutes } from "./auth";
import { apiRateLimit, heavyRateLimit, workerThresholds, type Config } from "./config";
import { databaseFailure } from "./database-errors";
import { catalogRoutes } from "./routes/catalog";
import { commerceRoutes } from "./routes/commerce";
import { gradeRoutes } from "./routes/grades";
import { importRoutes } from "./routes/imports";
import { leadRoutes } from "./routes/leads";
import { managementRoutes } from "./routes/management";
import { userRoutes } from "./routes/users";
import { metaRoutes, webhookRoutes } from "./routes/meta";
import { passwordRoutes } from "./routes/passwords";
import { taskRoutes } from "./routes/tasks";
import { triageRoutes } from "./routes/triage";

export interface AppDeps {
  db: Database;
  config: Config;
  webRoot?: string;
  logger?: boolean;
  /** Destino dos logs; o padrão é a saída do processo. */
  logStream?: { write(line: string): void };
  /** Recebe cada rota registrada; o teste usa para conferir o inventário. */
  onRoute?: (method: string, url: string) => void;
}

export async function buildApp({ db, config, webRoot, logger = false, logStream, onRoute }: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    // Um salto de proxy (a borda do provedor): o cliente não escolhe o próprio IP pelo X-Forwarded-For.
    trustProxy: (_address, hop) => hop === 0,
    bodyLimit: 1_048_576,
    logger: logger
      ? {
          ...(logStream ? { stream: logStream } : {}),
          // Logs sem query string (pode conter nome/telefone), corpo, cabeçalhos ou tokens.
          serializers: {
            req: (req) => ({ method: req.method, url: String(req.url).split("?")[0] }),
            res: (res) => ({ statusCode: res.statusCode }),
          },
        }
      : false,
  });

  if (onRoute) app.addHook("onRoute", (route) => [route.method].flat().forEach((method) => onRoute(method, route.url)));

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        "default-src": ["'self'"],
        "connect-src": ["'self'", ...(config.SUPABASE_URL ? [config.SUPABASE_URL] : [])],
        "img-src": ["'self'", "data:", "https:"],
        "style-src": ["'self'", "'unsafe-inline'"],
        "script-src": ["'self'"],
        "upgrade-insecure-requests": config.NODE_ENV === "production" ? [] : null,
      },
    },
  });
  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: (_request, context) =>
      Object.assign(new Error(`Muitas requisições em pouco tempo. Aguarde ${Math.max(1, Math.ceil(context.ttl / 1000))} s e tente de novo.`), { statusCode: context.statusCode }),
  });
  // As listas vêm inteiras, como no legado: comprimidas pesam uma fração. A sessão vai em cabeçalho, não em
  // cookie, então outro site não consegue provocar respostas autenticadas para medir o tamanho.
  // Só as respostas: pedidos comprimidos não são descompactados.
  await app.register(compress, { threshold: 1024, globalDecompression: false });

  app.setErrorHandler((error: any, request, reply) => {
    if (error instanceof BusinessError) return reply.status(error.status).send({ success: false, message: error.message, ...error.extra });
    // Erros do banco por entrada inválida (datas, números fora da faixa, textos longos).
    if (typeof error.code === "string" && /^(22|23)/.test(error.code)) {
      request.log.warn({ code: error.code }, "entrada rejeitada pelo banco");
      return reply.status(400).send({ success: false, message: "Dados inválidos. Revise os campos informados." });
    }
    // Excesso de pedidos (G41): a mensagem é a do limitador, já em português, e o Retry-After vai no cabeçalho.
    if (error.statusCode === 429) return reply.status(429).send({ success: false, message: error.message });
    if (error.statusCode && error.statusCode < 500) return reply.status(error.statusCode).send({ success: false, message: "Requisição inválida." });
    // Banco lento, ocupado ou fora do ar: 503 com o que a pessoa pode fazer. O log leva só o código.
    const failure = databaseFailure(error, request.method !== "GET");
    if (failure) {
      request.log.warn({ code: failure.code }, "banco de dados lento ou indisponível");
      return reply.header("retry-after", "5").status(503).send({ success: false, message: failure.message, code: failure.code });
    }
    request.log.error({ code: error.code, name: error.name }, "erro interno");
    return reply.status(500).send({ success: false, message: "Erro interno." });
  });

  // 503 enquanto o banco não tiver as migrações desta versão: o provedor mantém o deploy anterior no ar.
  const migrations = await listMigrations();
  const publicLimit = { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } };
  app.get("/health", publicLimit, async (_request, reply) => {
    try {
      const pending = await pendingMigrations(db, migrations);
      if (!pending.length) return { status: "ok" };
      return reply.status(503).send({ status: "outdated_database", pending: pending.length });
    } catch {
      return reply.status(503).send({ status: "unavailable" });
    }
  });

  // G40: o web saudável não prova que o consumidor da fila está vivo. Este endereço é para o monitor externo:
  // 503 quando o processador está parado ou a fila pronta está atrasada. Só estado e códigos, sem dados de lead.
  // Fica separado de /health de propósito: reiniciar o web não conserta o worker e não deve derrubar o deploy.
  app.get("/health/worker", publicLimit, async (_request, reply) => {
    reply.header("cache-control", "no-store");
    try {
      const health = await queueHealth.queueHealth(db, workerThresholds(config));
      return reply.status(health.status === "critical" ? 503 : 200).send(queueHealth.publicView(health));
    } catch {
      return reply.status(503).send({ status: "unavailable" });
    }
  });

  publicAuthRoutes(app, db, config);
  await webhookRoutes(app, db, config);

  const verify = createVerifier(config);
  await app.register(
    async (api) => {
      api.decorateRequest("user", null as never);
      // Autentica e autoriza antes de ler o corpo do pedido.
      api.addHook("onRequest", async (request, reply) => {
        reply.header("cache-control", "no-store");
        await authenticate(request, db, verify);
        authorize(request);
      });
      guardRoutes(api);
      // G41: limite por pessoa, depois de autenticar e antes de ler o corpo. Importar e exportar têm limite próprio, menor.
      const perUser = app.createRateLimit({ max: apiRateLimit(config), timeWindow: "1 minute", keyGenerator: (request) => `u:${(request as { user?: { id?: number } }).user?.id ?? request.ip}` });
      const heavy = app.createRateLimit({ max: heavyRateLimit(config), timeWindow: "1 minute", keyGenerator: (request) => `h:${(request as { user?: { id?: number } }).user?.id ?? request.ip}` });
      const isHeavy = (request: FastifyRequest) => /^\/api\/imports\/preview|^\/api\/leads\/export/.test(request.url) || /(^|[?&])exportar=1\b/.test(request.url.split("?")[1] ?? "");
      api.addHook("onRequest", async (request, reply) => {
        for (const limiter of isHeavy(request) ? [perUser, heavy] : [perUser]) {
          const result = await limiter(request);
          if (!result.isAllowed && result.isExceeded) {
            reply.header("retry-after", String(result.ttlInSeconds));
            throw new BusinessError(`Muitas requisições em pouco tempo. Aguarde ${result.ttlInSeconds} s e tente de novo.`, 429);
          }
        }
      });
      sessionRoutes(api);
      catalogRoutes(api, db);
      leadRoutes(api, db);
      taskRoutes(api, db);
      triageRoutes(api, db);
      commerceRoutes(api, db);
      gradeRoutes(api, db);
      managementRoutes(api, db);
      passwordRoutes(api, db, createVaultCipher(config.VAULT_KEYS));
      metaRoutes(api, db, config);
      userRoutes(api, db, config);
      await importRoutes(api, db);
    },
    { prefix: "/api" },
  );

  const hasWeb = !!webRoot && existsSync(join(webRoot, "index.html"));
  if (hasWeb) await app.register(fastifyStatic, { root: webRoot!, wildcard: false });
  app.setNotFoundHandler((request, reply) => {
    const path = request.url.split("?")[0]!;
    if (hasWeb && request.method === "GET" && !path.startsWith("/api/") && path !== "/green_meta_leads/webhook") {
      return reply.sendFile("index.html");
    }
    return reply.status(404).send({ success: false, message: "Não encontrado." });
  });

  return app;
}
