import type { FastifyInstance } from "fastify";
import { leadRecord, leads, tasks, type Database } from "@green/db";
import { body, done, param, query, saved } from "./util";

/** R011–R026. */
export function leadRoutes(app: FastifyInstance, db: Database) {
  app.get("/leads", async (r) => ({ data: await leads.listLeads(db, query(r)) }));
  app.get("/leads/:id", async (r) => leadRecord(db, param(r)));
  app.get("/leads/:id/form", async (r) => ({ data: await leads.requireLead(db, param(r)) }));
  app.post("/leads", async (r) => {
    const input = body(r);
    delete input.owner_id; // o formulário do legado não altera o responsável
    return saved(await leads.saveLead(db, input, r.user.id), "Lead salvo com sucesso.");
  });
  app.delete("/leads/:id", async (r) => {
    await leads.deleteLead(db, param(r), r.user.id);
    return done("Lead excluido.");
  });

  app.post("/contacts", async (r) => saved(await leads.saveContact(db, body(r), r.user.id), "Contato salvo."));
  app.delete("/contacts/:id", async (r) => {
    await leads.deleteContact(db, param(r), r.user.id);
    return done("Contato removido.");
  });

  app.post("/leads/:id/lives", async (r) => saved(await leads.saveLife(db, param(r), body(r), r.user.id), "Vida salva."));
  app.post("/leads/:id/interactions", async (r) => saved(await leads.saveInteraction(db, param(r), body(r), r.user.id), "Interação registrada."));
  app.post("/leads/:id/tasks", async (r) => saved(await leads.saveLeadTask(db, param(r), body(r), r.user.id), "Tarefa criada."));
  app.post("/tasks/:id/complete", async (r) => {
    await tasks.updateTaskStatus(db, param(r), "concluida", r.user.id, "task_completed");
    return done("Tarefa concluida.");
  });
}
