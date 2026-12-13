/**
 * Usuários e permissões: o que no legado ficava na tela de papéis e equipe do RISE
 * (green_crm/permissions.php e green_meta_leads/permissions.php). Somente administradores.
 */
import type { FastifyInstance } from "fastify";
import { roles, users, type Database } from "@green/db";
import type { Config } from "../config";
import { body, done, param, saved } from "./util";

export function userRoutes(app: FastifyInstance, db: Database, config: Config) {
  app.get("/users", async () => ({ data: await users.listProfiles(db), password_login: config.AUTH_MODE === "local" }));
  app.post("/users", async (r) => {
    const input = body(r);
    // Senha só existe no modo local (desenvolvimento); em produção quem autentica é o Supabase Auth.
    const id = await users.saveProfile(db, config.AUTH_MODE === "local" ? input : { ...input, password: undefined }, r.user.id);
    return saved(id, "Usuário salvo.");
  });
  app.get("/roles", async () => ({ data: await roles.listRoles(db) }));
  app.post("/roles", async (r) => saved(await roles.saveRole(db, body(r), r.user.id), "Cargo salvo."));
  app.delete("/roles/:id", async (r) => {
    await roles.deleteRole(db, param(r), r.user.id);
    return done("Cargo removido.");
  });
  app.post("/users/:id/revoke", async (r) => {
    await users.revokeSessions(db, param(r), r.user.id);
    return done("Sessões encerradas.");
  });
}
