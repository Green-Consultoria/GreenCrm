import type { FastifyInstance, FastifyRequest } from "fastify";
import { grades, notFound, type Database } from "@green/db";
import { requirePermission } from "../auth";
import { body, done, param, saved } from "./util";

/** R067–R083. Ver é da equipe; gerenciar exige a permissão estrita. */
export function gradeRoutes(app: FastifyInstance, db: Database) {
  const manage = async (request: FastifyRequest) =>
    requirePermission(request, "green_crm_manage_commission_grades", true, "Sem permissão para gerenciar grades de comissão.");
  const found = <T>(row: T | null, message: string): T => {
    if (!row) throw notFound(message);
    return row;
  };

  app.get("/grades", async () => ({ data: await grades.listGrades(db) }));
  app.get("/grades/:id", async (r) => {
    const id = param(r);
    const grade = found(await grades.getGrade(db, id), "Grade não encontrada.");
    return { grade, versions: await grades.listVersions(db, { grade_id: id }) };
  });
  app.post("/grades", { preHandler: manage }, async (r) => saved(await grades.saveGrade(db, body(r), r.user.id), "Grade salva."));
  app.post("/grades/:id/inactivate", { preHandler: manage }, async (r) => {
    await grades.inactivateGrade(db, param(r), r.user.id);
    return done("Grade inativada.");
  });

  app.get("/grade-versions/:id", async (r) => {
    const id = param(r);
    const version = found(await grades.getVersion(db, id), "Versão não encontrada.");
    return { version, rules: await grades.listRules(db, { grade_version_id: id }) };
  });
  app.post("/grade-versions", { preHandler: manage }, async (r) => saved(await grades.saveVersion(db, body(r), r.user.id), "Versão salva."));
  app.post("/grade-versions/:id/duplicate", { preHandler: manage }, async (r) =>
    saved(await grades.duplicateVersion(db, param(r), body(r).version_name, r.user.id), "Versão duplicada."));
  app.post("/grade-versions/:id/inactivate", { preHandler: manage }, async (r) => {
    await grades.inactivateVersion(db, param(r), r.user.id);
    return done("Versão inativada.");
  });

  app.get("/grade-rules/:id", async (r) => {
    const id = param(r);
    const rule = found(await grades.getRule(db, id), "Regra não encontrada.");
    return { rule, installments: await grades.ruleInstallments(db, id) };
  });
  app.post("/grade-rules", { preHandler: manage }, async (r) => saved(await grades.saveRule(db, body(r), r.user.id), "Regra salva."));
  app.delete("/grade-rules/:id", { preHandler: manage }, async (r) => {
    await grades.deleteRule(db, param(r), r.user.id);
    return done("Regra removida.");
  });
  app.post("/grade-rules/:id/inactivate", { preHandler: manage }, async (r) => {
    await grades.inactivateRule(db, param(r), r.user.id);
    return done("Regra inativada.");
  });
}
