/**
 * Usuários e permissões: o que no legado ficava na tela de papéis e equipe do RISE
 * (green_crm/permissions.php e green_meta_leads/permissions.php). Somente administradores.
 */
import type { FastifyInstance } from "fastify";
import { grants, roles, teams, users, type Database } from "@green/db";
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
  app.get("/users/:id/access", async (r) => grants.effectiveAccess(db, param(r)));
  app.post("/users/simulate", async (r) => grants.simulate(db, body(r), r.user.id));
  app.post("/users/:id/exceptions", async (r) => saved(await grants.addException(db, param(r), body(r), r.user.id), "Exceção registrada."));
  app.post("/exceptions/:id/revoke", async (r) => {
    await grants.revokeException(db, param(r), r.user.id);
    return done("Exceção encerrada.");
  });
  app.get("/access/report", async () => grants.accessReport(db));
  app.get("/access/history", async () => ({ data: await grants.accessHistory(db) }));

  app.get("/teams", async () => teams.listTeams(db));
  app.post("/teams", async (r) => saved(await teams.saveTeam(db, body(r), r.user.id), "Equipe salva."));
  app.post("/teams/:id/members", async (r) => saved(await teams.addMember(db, param(r), body(r), r.user.id), "Pessoa incluída na equipe."));
  app.post("/team-members/:id/end", async (r) => {
    await teams.endMember(db, param(r), r.user.id);
    return done("Vínculo encerrado.");
  });

  app.post("/users/:id/revoke", async (r) => {
    await users.revokeSessions(db, param(r), r.user.id);
    return done("Sessões encerradas.");
  });
}
