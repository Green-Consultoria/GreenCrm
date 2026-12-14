import type { FastifyInstance } from "fastify";
import { listResponse, myDay, scope, tasks, notFound, type Database } from "@green/db";
import { body, done, param, query, saved } from "./util";

/** R084–R089 e funil R009–R010. Permissões em ../access.ts. */
export function taskRoutes(app: FastifyInstance, db: Database) {

  app.get("/my-day", async (r) => myDay(db, r.user, query(r)));
  app.get("/tasks", async (r) => listResponse(db, r.user, "task", tasks.taskList(r.user, query(r)), query(r)));
  app.get("/tasks/options", async (r) => ({
    members: await scope.assignableMembers(db, r.user),
    leads: await tasks.leadOptions(db, r.user, query(r).q),
  }));
  app.get("/tasks/:id", async (r) => {
    const task = await tasks.getTask(db, r.user, param(r));
    if (!task) throw notFound("Tarefa invalida.");
    return { data: task };
  });
  app.post("/tasks", async (r) => saved(await tasks.saveGeneralTask(db, r.user, body(r)), "Tarefa salva."));
  app.post("/tasks/:id/status", async (r) => {
    await tasks.updateTaskStatus(db, r.user, param(r), body(r).status);
    return done("Status atualizado.");
  });
  app.delete("/tasks/:id", async (r) => {
    await tasks.deleteTask(db, r.user, param(r));
    return done("Tarefa removida.");
  });

  app.get("/kanban", async (r) => tasks.kanban(db, r.user, query(r)));
  app.post("/kanban/move", async (r) => {
    const input = body(r);
    const result = await tasks.updateLeadStatus(db, r.user, Number(input.lead_id) || 0, Number(input.status_id) || 0, input.lost_reason, Number(input.from_status_id) || 0);
    return { success: true, ...result };
  });
}
