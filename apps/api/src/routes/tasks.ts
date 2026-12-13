import type { FastifyInstance } from "fastify";
import { leads, listMembers, tasks, notFound, type Database } from "@green/db";
import { body, done, param, query, saved } from "./util";

/** R084–R089 e funil R009–R010. Permissões em ../access.ts. */
export function taskRoutes(app: FastifyInstance, db: Database) {

  app.get("/tasks", async (r) => ({ data: await tasks.listTasks(db, query(r)) }));
  app.get("/tasks/options", async () => ({
    members: await listMembers(db),
    leads: (await leads.listLeads(db)).slice(0, 500).map((l) => ({ id: l.id, label: `${l.lead_code || `GREEN-${l.id}`} - ${l.client_name}` })),
  }));
  app.get("/tasks/:id", async (r) => {
    const task = await tasks.getTask(db, param(r));
    if (!task) throw notFound("Tarefa invalida.");
    return { data: task };
  });
  app.post("/tasks", async (r) => saved(await tasks.saveGeneralTask(db, body(r), r.user.id), "Tarefa salva."));
  app.post("/tasks/:id/status", async (r) => {
    await tasks.updateTaskStatus(db, param(r), body(r).status, r.user.id);
    return done("Status atualizado.");
  });
  app.delete("/tasks/:id", async (r) => {
    await tasks.deleteTask(db, param(r), r.user.id);
    return done("Tarefa removida.");
  });

  app.get("/kanban", async () => tasks.kanban(db));
  app.post("/kanban/move", async (r) => {
    const input = body(r);
    const result = await tasks.updateLeadStatus(db, Number(input.lead_id) || 0, Number(input.status_id) || 0, input.lost_reason, r.user.id);
    return { success: true, ...result };
  });
}
