import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTPayload } from "jose";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { abilities, can, canMetaSync, canMetaView, type PermissionKey } from "@green/domain";
import { BusinessError, findSessionUser, verifyPassword, type Database, type SessionUser, type TokenIdentity } from "@green/db";
import type { Config } from "./config";

declare module "fastify" {
  interface FastifyRequest {
    user: SessionUser;
  }
}

const LOCAL_ISSUER = "green-local";

export function createVerifier(config: Config): (token: string) => Promise<TokenIdentity | null> {
  const identity = (provider: TokenIdentity["provider"], payload: JWTPayload): TokenIdentity | null =>
    payload.sub && payload.iat ? { provider, subject: payload.sub, issuedAt: payload.iat } : null;

  if (config.AUTH_MODE === "local") {
    const secret = new TextEncoder().encode(config.LOCAL_AUTH_SECRET);
    return async (token) => {
      try {
        const { payload } = await jwtVerify(token, secret, { issuer: LOCAL_ISSUER, algorithms: ["HS256"] });
        return identity("local", payload);
      } catch {
        return null;
      }
    };
  }

  const base = config.SUPABASE_URL!.replace(/\/$/, "");
  const options = { issuer: `${base}/auth/v1`, audience: "authenticated" };
  const jwks = config.SUPABASE_JWT_SECRET ? null : createRemoteJWKSet(new URL(`${base}/auth/v1/.well-known/jwks.json`));
  const secret = config.SUPABASE_JWT_SECRET ? new TextEncoder().encode(config.SUPABASE_JWT_SECRET) : null;
  return async (token) => {
    try {
      const { payload } = secret
        ? await jwtVerify(token, secret, { ...options, algorithms: ["HS256"] })
        : await jwtVerify(token, jwks!, { ...options, algorithms: ["RS256", "ES256"] });
      return identity("supabase", payload);
    } catch {
      return null;
    }
  };
}

export async function authenticate(request: FastifyRequest, db: Database, verify: ReturnType<typeof createVerifier>) {
  const header = request.headers.authorization ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const identity = token ? await verify(token) : null;
  if (!identity) throw new BusinessError("Sessão expirada. Entre novamente.", 401);
  const user = await findSessionUser(db, identity);
  if (!user) throw new BusinessError("Acesso não autorizado para este usuário.", 403, { code: "no_access" });
  request.user = user;
}

export function requirePermission(request: FastifyRequest, permission: PermissionKey, strict = false, message = "Você não tem permissão para esta ação.") {
  if (!can(request.user, permission, strict)) throw new BusinessError(message, 403);
}

export function requireMeta(request: FastifyRequest, kind: "view" | "sync", message = "Você não tem permissão para acessar os leads do Facebook.") {
  if (!(kind === "view" ? canMetaView(request.user) : canMetaSync(request.user))) throw new BusinessError(message, 403);
}

export function requireAdmin(request: FastifyRequest) {
  if (!request.user.isAdmin) throw new BusinessError("Somente administradores.", 403);
}

export function publicAuthRoutes(app: FastifyInstance, db: Database, config: Config) {
  app.get("/api/config", async () => ({
    authMode: config.AUTH_MODE,
    supabaseUrl: config.AUTH_MODE === "supabase" ? config.SUPABASE_URL : null,
    supabaseKey: config.AUTH_MODE === "supabase" ? config.SUPABASE_PUBLISHABLE_KEY : null,
    timeZone: config.APP_TIMEZONE,
  }));

  if (config.AUTH_MODE !== "local") return;
  const secret = new TextEncoder().encode(config.LOCAL_AUTH_SECRET);
  app.post("/api/auth/local-login", { config: { rateLimit: { max: config.NODE_ENV === "test" ? 1000 : 20, timeWindow: "1 minute" } } }, async (request) => {
    const { email, password } = (request.body ?? {}) as { email?: string; password?: string };
    const row = await db.one(
      `select p.id, c.password_hash from green.profiles p join green.local_credentials c on c.profile_id=p.id
        where lower(p.email)=lower($1) and p.status='active' and not p.deleted`,
      [String(email ?? "")],
    );
    if (!row || !(await verifyPassword(String(password ?? ""), row.password_hash))) throw new BusinessError("E-mail ou senha inválidos.", 401);
    const token = await new SignJWT({}).setProtectedHeader({ alg: "HS256" }).setIssuer(LOCAL_ISSUER).setSubject(String(row.id)).setIssuedAt().setExpirationTime("12h").sign(secret);
    return { token };
  });
}

export function sessionRoutes(app: FastifyInstance) {
  app.get("/me", async (request) => ({
    user: { id: request.user.id, name: request.user.name, email: request.user.email, isAdmin: request.user.isAdmin },
    abilities: abilities(request.user),
  }));
}
