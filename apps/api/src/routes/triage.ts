import type { FastifyInstance } from "fastify";
import { decideDuplicate, distribution, duplicateList, type Database } from "@green/db";
import { body, done, param, query } from "./util";

const plural = (total: number, one: string, many: string) => `${total} ${total === 1 ? one : many}`;

/** G21 (repetidos) e G22 (fila e rodízio). Permissões em ../access.ts. */
export function triageRoutes(app: FastifyInstance, db: Database) {
  app.get("/duplicates", async (r) => duplicateList(db, r.user, query(r)));
  app.post("/duplicates/:id", async (r) => {
    await decideDuplicate(db, r.user, param(r), body(r).decision);
    return done("Decisão registrada.");
  });

  app.get("/distribution", async (r) => distribution.overview(db, r.user));
  app.get("/distribution/queue", async (r) => distribution.queue(db, r.user, query(r)));
  app.post("/distribution/rotate", async (r) => {
    const result = await distribution.rotate(db, r.user);
    const left = result.waiting ? ` ${plural(result.waiting, "segue", "seguem")} na fila.` : "";
    return done(`${plural(result.assigned, "oportunidade distribuída", "oportunidades distribuídas")}.${left}`, result);
  });
  app.post("/distribution/members/:id", async (r) => {
    await distribution.setAvailability(db, r.user, param(r), body(r).available);
    return done("Disponibilidade atualizada.");
  });
}
