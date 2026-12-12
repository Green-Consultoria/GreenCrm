/**
 * Usuários e permissões: o que no legado ficava na tela de papéis e equipe do RISE
 * (green_crm/permissions.php e green_meta_leads/permissions.php). Somente administradores.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { users, type Database } from "@green/db";
import { requireAdmin } from "../auth";
import type { Config } from "../config";
import { body, done, param, saved } from "./util";

export function userRoutes(app: FastifyInstance, db: Database, config: Config) {
  const admin = async (request: FastifyRequest) => requireAdmin(request);
  app.get("/users", { preHandler: admin }, async () => ({ data: await users.listProfiles(db), password_login: config.AUTH_MODE === "local" }));
  app.post("/users", { preHandler: admin }, async (r) => {
    const input = body(r);
    // Senha só existe no modo local (desenvolvimento); em produção quem autentica é o Supabase Auth.
    const id = await users.saveProfile(db, config.AUTH_MODE === "local" ? input : { ...input, password: undefined }, r.user.id);
    return saved(id, "Usuário salvo.");
  });
  app.post("/users/:id/revoke", { preHandler: admin }, async (r) => {
    await users.revokeSessions(db, param(r), r.user.id);
    return done("Sessões encerradas.");
  });
}
