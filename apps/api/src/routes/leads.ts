import type { FastifyInstance } from "fastify";
import { leadRecord, leads, tasks, transfers, type Database } from "@green/db";
import { body, done, param, query, saved } from "./util";

/** R011–R026. */
export function leadRoutes(app: FastifyInstance, db: Database) {
  app.get("/leads", async (r) => leads.pageLeads(db, r.user, query(r)));
  app.get("/leads/export", async (r) => ({ data: await leads.exportLeads(db, r.user, query(r)) }));
  app.get("/leads/:id", async (r) => leadRecord(db, r.user, param(r), { history: query(r).historico === "1", tab: String(query(r).aba ?? "") }));
  app.get("/leads/:id/form", async (r) => ({ data: await leads.requireLead(db, r.user, param(r)) }));
  app.post("/leads", async (r) => {
    const input = body(r);
    delete input.owner_id; // o formulário do legado não altera o responsável
    return saved(await leads.saveLead(db, r.user, input), "Lead salvo com sucesso.");
  });
  app.get("/leads/:id/archive", async (r) => leads.archivePreview(db, r.user, param(r)));
  app.delete("/leads/:id", async (r) => {
    await leads.deleteLead(db, r.user, param(r), query(r).tarefas);
    return done("Lead excluido.");
  });

  app.get("/leads/:id/transfer", async (r) => transfers.preview(db, r.user, param(r)));
  app.post("/leads/:id/transfer", async (r) => done("Oportunidade transferida.", await transfers.transfer(db, r.user, param(r), body(r))));

  app.post("/contacts", async (r) => saved(await leads.saveContact(db, r.user, body(r)), "Contato salvo."));
  app.delete("/contacts/:id", async (r) => {
    await leads.deleteContact(db, r.user, param(r));
    return done("Contato removido.");
  });

  app.post("/leads/:id/lives", async (r) => saved(await leads.saveLife(db, r.user, param(r), body(r)), "Vida salva."));
  app.post("/leads/:id/interactions", async (r) => saved(await leads.saveInteraction(db, r.user, param(r), body(r)), "Interação registrada."));
  app.post("/leads/:id/followup", async (r) => {
    await leads.recordFollowup(db, r.user, param(r), body(r));
    return done("Retorno registrado.");
  });
  app.post("/leads/:id/tasks", async (r) => saved(await leads.saveLeadTask(db, r.user, param(r), body(r)), "Tarefa criada."));
  app.post("/tasks/:id/complete", async (r) => {
    await tasks.updateTaskStatus(db, r.user, param(r), "concluida", "task_completed");
    return done("Tarefa concluida.");
  });
}
