import type { FastifyInstance, FastifyRequest } from "fastify";
import { leads, listMembers, tasks, notFound, type Database } from "@green/db";
import { requirePermission } from "../auth";
import { body, done, param, query, saved } from "./util";

/** R084–R089 (exigem green_crm_view) e funil R009–R010 (somente equipe). */
export function taskRoutes(app: FastifyInstance, db: Database) {
  const view = async (request: FastifyRequest) => requirePermission(request, "green_crm_view");

  app.get("/tasks", { preHandler: view }, async (r) => ({ data: await tasks.listTasks(db, query(r)) }));
  app.get("/tasks/options", { preHandler: view }, async () => ({
    members: await listMembers(db),
    leads: (await leads.listLeads(db)).slice(0, 500).map((l) => ({ id: l.id, label: `${l.lead_code || `GREEN-${l.id}`} - ${l.client_name}` })),
  }));
  app.get("/tasks/:id", { preHandler: view }, async (r) => {
    const task = await tasks.getTask(db, param(r));
    if (!task) throw notFound("Tarefa invalida.");
    return { data: task };
  });
  app.post("/tasks", { preHandler: view }, async (r) => saved(await tasks.saveGeneralTask(db, body(r), r.user.id), "Tarefa salva."));
  app.post("/tasks/:id/status", { preHandler: view }, async (r) => {
    await tasks.updateTaskStatus(db, param(r), body(r).status, r.user.id);
    return done("Status atualizado.");
  });
  app.delete("/tasks/:id", { preHandler: view }, async (r) => {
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
