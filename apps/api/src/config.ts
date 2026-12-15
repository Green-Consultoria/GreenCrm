import { z } from "zod";
import { parseVaultKeys } from "@green/db";

const optional = z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().trim().optional());

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(3000),
    HOST: z.string().default("0.0.0.0"),
    DATABASE_URL: z.string().min(1),
    DATABASE_SSL: z.enum(["true", "false"]).default("false"),
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
    APP_TIMEZONE: z.string().default("America/Sao_Paulo"),
    AUTH_MODE: z.enum(["supabase", "local"]).default("supabase"),
    SUPABASE_URL: optional,
    SUPABASE_PUBLISHABLE_KEY: optional,
    SUPABASE_JWT_SECRET: optional,
    LOCAL_AUTH_SECRET: optional,
    // Cofre de senhas: "1:<base64 de 32 bytes>". Sem ela o cofre lista, mas não grava nem revela senhas.
    VAULT_KEYS: optional,
    // Meta Lead Ads (somente servidor). O webhook responde 503 enquanto faltar o segredo correspondente.
    META_APP_SECRET: optional,
    META_WEBHOOK_VERIFY_TOKEN: optional,
    META_PAGE_ACCESS_TOKEN: optional,
    META_PAGE_ID: optional,
    META_GRAPH_API_VERSION: optional,
    META_GRAPH_BASE_URL: optional,
    // G40: quando o processador da fila é dado como parado e quando a fila pronta é dada como atrasada.
    // O padrão supõe o intervalo normal do worker (até 60 s); com intervalo maior, aumente os dois.
    WORKER_STALE_SECONDS: z.coerce.number().int().min(30).max(86_400).default(180),
    QUEUE_STALE_SECONDS: z.coerce.number().int().min(30).max(86_400).default(300),
  })
  .superRefine((env, ctx) => {
    const need = (key: keyof typeof env, message: string) => {
      if (!env[key]) ctx.addIssue({ code: "custom", path: [key], message });
    };
    if (env.NODE_ENV === "production" && env.META_GRAPH_BASE_URL) {
      ctx.addIssue({ code: "custom", path: ["META_GRAPH_BASE_URL"], message: "uso somente em desenvolvimento e testes" });
    }
    if (env.VAULT_KEYS) {
      try {
        parseVaultKeys(env.VAULT_KEYS);
      } catch (error) {
        ctx.addIssue({ code: "custom", path: ["VAULT_KEYS"], message: (error as Error).message });
      }
    }
    if (env.AUTH_MODE === "supabase") {
      need("SUPABASE_URL", "obrigatória com AUTH_MODE=supabase");
      need("SUPABASE_PUBLISHABLE_KEY", "obrigatória com AUTH_MODE=supabase");
    } else {
      if (env.NODE_ENV === "production") ctx.addIssue({ code: "custom", path: ["AUTH_MODE"], message: "local não é permitido em produção" });
      if ((env.LOCAL_AUTH_SECRET?.length ?? 0) < 32) ctx.addIssue({ code: "custom", path: ["LOCAL_AUTH_SECRET"], message: "mínimo de 32 caracteres" });
    }
  });

export type Config = z.infer<typeof schema>;

/** Limiares do alerta de worker parado e de fila atrasada (G40). */
export const workerThresholds = (config: Config) => ({ workerStaleSeconds: config.WORKER_STALE_SECONDS, queueStaleSeconds: config.QUEUE_STALE_SECONDS });

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    // Somente nomes e motivos; nunca os valores.
    throw new Error(`Configuração inválida: ${parsed.error.issues.map((i) => `${i.path.join(".")} (${i.message})`).join("; ")}`);
  }
  return parsed.data;
}
