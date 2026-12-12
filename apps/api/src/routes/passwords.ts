import type { FastifyInstance, FastifyRequest } from "fastify";
import { listMembers, notFound, passwords, type Database, type VaultCipher } from "@green/db";
import { requirePermission } from "../auth";
import { body, done, param, query, saved } from "./util";

/**
 * R090–R096. Ver: green_crm_view_passwords. Gravar/excluir: green_crm_manage_passwords.
 * Revelar e registrar cópia: green_crm_reveal_passwords (estrita).
 */
export function passwordRoutes(app: FastifyInstance, db: Database, cipher: VaultCipher | null) {
  const view = async (request: FastifyRequest) => requirePermission(request, "green_crm_view_passwords");
  const manage = (message: string) => async (request: FastifyRequest) => {
    await view(request);
    requirePermission(request, "green_crm_manage_passwords", false, message);
  };
  const reveal = async (request: FastifyRequest) => {
    await view(request);
    requirePermission(request, "green_crm_reveal_passwords", true, "Sem permissão para revelar senha.");
  };

  app.get("/passwords", { preHandler: view }, async (r) => ({ data: await passwords.listPasswords(db, r.user, { ...query(r), id: undefined }) }));
  app.get("/passwords/options", { preHandler: view }, async (r) => ({ categories: await passwords.categories(db, r.user), members: await listMembers(db) }));
  app.get("/passwords/:id", { preHandler: manage("Sem permissão para gerenciar senhas.") }, async (r) => {
    const record = await passwords.getPassword(db, r.user, param(r));
    if (!record) throw notFound("Acesso não encontrado.");
    return { data: record };
  });
  app.post("/passwords", { preHandler: manage("Sem permissão para gerenciar senhas.") }, async (r) =>
    saved(await passwords.savePassword(db, cipher, body(r), r.user), "Acesso salvo."));
  app.post("/passwords/:id/reveal", { preHandler: reveal }, async (r) => ({ success: true, password: await passwords.revealPassword(db, cipher, r.user, param(r)) }));
  app.post("/passwords/:id/copy", { preHandler: reveal }, async (r) => {
    await passwords.logCopy(db, r.user, param(r));
    return { success: true };
  });
  app.delete("/passwords/:id", { preHandler: manage("Sem permissão.") }, async (r) => {
    await passwords.deletePassword(db, r.user, param(r));
    return done("Acesso removido.");
  });
}
