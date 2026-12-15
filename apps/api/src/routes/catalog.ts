import type { FastifyInstance, FastifyRequest } from "fastify";
import { catalog, getCalendar, grades, implantation, listMembers, renewals, saveCalendar, type Database, type Row } from "@green/db";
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

  // As contagens de uso somam a empresa inteira: só para quem configura.
  const used = async (r: FastifyRequest, kind: "operators" | "plans" | "lead_statuses", rows: Promise<Row[]>) =>
    ({ data: can(r.user, "green_crm_manage_settings") ? await catalog.withUses(db, kind, await rows) : await rows });
  app.get("/settings/statuses", async (r) => used(r, "lead_statuses", catalog.listStatuses(db)));
  app.get("/settings/operators", async (r) => used(r, "operators", catalog.listOperators(db)));
  app.get("/settings/plans", async (r) => used(r, "plans", catalog.listPlans(db)));
  app.get("/settings/deadlines", async () => ({ data: await getCalendar(db) }));
  app.post("/settings/deadlines", async (r) => done("Prazos salvos.", { data: await saveCalendar(db, body(r), r.user.id) }));
  app.get("/settings/renewal-windows", async () => ({ data: await renewals.renewalWindows(db) }));
  app.post("/settings/renewal-windows", async (r) => done("Janelas de reajuste salvas.", { data: await renewals.saveRenewalWindows(db, body(r), r.user.id) }));
  app.get("/settings/implantation", async () => ({ data: await implantation.requiredItems(db) }));
  app.post("/settings/implantation", async (r) => done("Itens obrigatórios salvos.", { data: await implantation.saveRequiredItems(db, body(r), r.user.id) }));

  app.post("/settings/statuses", async (r) => {
    const { id, moved } = await catalog.saveStatus(db, body(r), r.user.id);
    return saved(id, moved ? `Status salvo. ${moved} oportunidade(s) mudaram de etapa.` : "Status salvo.", { moved });
  });
  app.post("/settings/operators", async (r) => saved(await catalog.saveOperator(db, body(r), r.user.id), "Operadora salva."));
  app.post("/settings/plans", async (r) => saved(await catalog.savePlan(db, body(r), r.user.id), "Plano salvo."));
}
