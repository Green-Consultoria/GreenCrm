import type { FastifyInstance, FastifyRequest } from "fastify";
import { ads, dashboard, notFound, quality, renewals, type Database } from "@green/db";
import { body, done, param, query, saved } from "./util";

/** R001–R008 (painel, reajustes, pendências) e R097–R107 (anúncios). Permissões em ../access.ts. */
export function managementRoutes(app: FastifyInstance, db: Database) {
  app.get("/dashboard", async (r) => dashboard(db, query(r)));

  app.get("/renewals", async (r) => ({ data: await renewals.listRenewals(db, query(r)) }));
  app.post("/renewals/followup", async (r) => saved(await renewals.createRenewalFollowup(db, body(r), r.user.id), "Follow-up de reajuste criado."));

  app.get("/data-quality", async (r) => {
    const days = quality.pendingDays(query(r).pending_days);
    const data = await quality.dataQuality(db, days);
    return { data, summary: quality.summarize(data), pending_days: days };
  });

  const kind = (request: FastifyRequest) => ads.adKind((request.params as { kind: string }).kind);

  app.get("/ads/roi", async () => ({ data: await ads.roiBySale(db) }));
  app.get("/ads/options", async () => ({
    campaigns: (await ads.listAds(db, "campaign")).map((a) => ({ id: a.id, label: a.name })),
    adsets: (await ads.listAds(db, "adset")).map((a) => ({ id: a.id, label: a.name })),
  }));
  app.get("/ads/:kind", async (r) => ({ data: await ads.listAds(db, kind(r), { ...query(r), id: undefined }) }));
  app.get("/ads/:kind/:id", async (r) => {
    const record = await ads.getAd(db, kind(r), param(r));
    if (!record) throw notFound("Registro inválido.");
    return { data: record };
  });
  app.post("/ads/:kind", async (r) => saved(await ads.saveAd(db, kind(r), body(r), r.user.id), "Registro salvo."));
  app.delete("/ads/:kind/:id", async (r) => {
    await ads.deleteAd(db, kind(r), param(r), r.user.id);
    return done("Registro removido.");
  });
}
