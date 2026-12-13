import type { FastifyInstance } from "fastify";
import { listMembers, notFound, passwords, type Database, type VaultCipher } from "@green/db";
import { body, done, param, query, saved } from "./util";

/** R090–R096. Permissões em ../access.ts; a privacidade de cada acesso é conferida no serviço. */
export function passwordRoutes(app: FastifyInstance, db: Database, cipher: VaultCipher | null) {
  app.get("/passwords", async (r) => ({ data: await passwords.listPasswords(db, r.user, { ...query(r), id: undefined }) }));
  app.get("/passwords/options", async (r) => ({ categories: await passwords.categories(db, r.user), members: await listMembers(db) }));
  app.get("/passwords/:id", async (r) => {
    const record = await passwords.getPassword(db, r.user, param(r));
    if (!record) throw notFound("Acesso não encontrado.");
    return { data: record };
  });
  app.post("/passwords", async (r) =>
    saved(await passwords.savePassword(db, cipher, body(r), r.user), "Acesso salvo."));
  app.post("/passwords/:id/reveal", async (r) => ({ success: true, password: await passwords.revealPassword(db, cipher, r.user, param(r)) }));
  app.post("/passwords/:id/copy", async (r) => {
    await passwords.logCopy(db, r.user, param(r));
    return { success: true };
  });
  app.delete("/passwords/:id", async (r) => {
    await passwords.deletePassword(db, r.user, param(r));
    return done("Acesso removido.");
  });
}
