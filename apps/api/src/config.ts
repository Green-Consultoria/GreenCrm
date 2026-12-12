import { z } from "zod";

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
  })
  .superRefine((env, ctx) => {
    const need = (key: keyof typeof env, message: string) => {
      if (!env[key]) ctx.addIssue({ code: "custom", path: [key], message });
    };
    if (env.AUTH_MODE === "supabase") {
      need("SUPABASE_URL", "obrigatória com AUTH_MODE=supabase");
      need("SUPABASE_PUBLISHABLE_KEY", "obrigatória com AUTH_MODE=supabase");
    } else {
      if (env.NODE_ENV === "production") ctx.addIssue({ code: "custom", path: ["AUTH_MODE"], message: "local não é permitido em produção" });
      if ((env.LOCAL_AUTH_SECRET?.length ?? 0) < 32) ctx.addIssue({ code: "custom", path: ["LOCAL_AUTH_SECRET"], message: "mínimo de 32 caracteres" });
    }
  });

export type Config = z.infer<typeof schema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    // Somente nomes e motivos; nunca os valores.
    throw new Error(`Configuração inválida: ${parsed.error.issues.map((i) => `${i.path.join(".")} (${i.message})`).join("; ")}`);
  }
  return parsed.data;
}
