import type { FastifyInstance } from "fastify";
import { decideDuplicate, duplicateList, type Database } from "@green/db";
import { body, done, param, query } from "./util";

/** G21: cadastros e oportunidades que podem ser repetidos. Permissões em ../access.ts. */
export function triageRoutes(app: FastifyInstance, db: Database) {
  app.get("/duplicates", async (r) => duplicateList(db, r.user, query(r)));
  app.post("/duplicates/:id", async (r) => {
    await decideDuplicate(db, r.user, param(r), body(r).decision);
    return done("Decisão registrada.");
  });
}
