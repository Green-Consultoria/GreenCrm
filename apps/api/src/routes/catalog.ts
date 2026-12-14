import type { FastifyInstance } from "fastify";
import { catalog, getCalendar, grades, listMembers, saveCalendar, type Database } from "@green/db";
import { can } from "@green/domain";
import { body, done, saved } from "./util";

/** R108–R119. Como no PHP, as configurações exigem apenas usuário da equipe. */
export function catalogRoutes(app: FastifyInstance, db: Database) {
  app.get("/lookups", async (r) => {
    const [statuses, sources, operators, plans, members, commissionGrades] = await Promise.all([
      catalog.listStatuses(db), catalog.listSources(db), catalog.listOperators(db), catalog.listPlans(db), listMembers(db),
      can(r.user, "green_crm_view_commissions") ? grades.gradeOptions(db) : [],
    ]);
    return { statuses, sources, operators, plans, members, grades: commissionGrades };
  });

  app.get("/settings/statuses", async () => ({ data: await catalog.listStatuses(db) }));
  app.get("/settings/operators", async () => ({ data: await catalog.listOperators(db) }));
  app.get("/settings/plans", async () => ({ data: await catalog.listPlans(db) }));
  app.get("/settings/deadlines", async () => ({ data: await getCalendar(db) }));
  app.post("/settings/deadlines", async (r) => done("Prazos salvos.", { data: await saveCalendar(db, body(r), r.user.id) }));

  app.post("/settings/statuses", async (r) => saved(await catalog.saveStatus(db, body(r)), "Status salvo."));
  app.post("/settings/operators", async (r) => saved(await catalog.saveOperator(db, body(r)), "Operadora salva."));
  app.post("/settings/plans", async (r) => saved(await catalog.savePlan(db, body(r)), "Plano salvo."));
}
