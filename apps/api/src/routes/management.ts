import type { FastifyInstance, FastifyRequest } from "fastify";
import { ads, dashboard, notFound, quality, renewals, type Database } from "@green/db";
import { requirePermission } from "../auth";
import { body, done, param, query, saved } from "./util";

/**
 * R001–R008 (painel, reajustes, pendências): como no PHP, basta ser da equipe.
 * R097–R107 (anúncios): ver exige green_crm_view; gravar e excluir, green_crm_manage_settings.
 */
export function managementRoutes(app: FastifyInstance, db: Database) {
  app.get("/dashboard", async (r) => dashboard(db, query(r)));

  app.get("/renewals", async (r) => ({ data: await renewals.listRenewals(db, query(r)) }));
  app.post("/renewals/followup", async (r) => saved(await renewals.createRenewalFollowup(db, body(r), r.user.id), "Follow-up de reajuste criado."));

  app.get("/data-quality", async (r) => {
    const days = quality.pendingDays(query(r).pending_days);
    const data = await quality.dataQuality(db, days);
    return { data, summary: quality.summarize(data), pending_days: days };
  });

  const view = async (request: FastifyRequest) => requirePermission(request, "green_crm_view");
  const manage = async (request: FastifyRequest) => requirePermission(request, "green_crm_manage_settings", false, "Sem permissão.");
  const kind = (request: FastifyRequest) => ads.adKind((request.params as { kind: string }).kind);

  app.get("/ads/roi", { preHandler: view }, async () => ({ data: await ads.roiBySale(db) }));
  app.get("/ads/options", { preHandler: view }, async () => ({
    campaigns: (await ads.listAds(db, "campaign")).map((a) => ({ id: a.id, label: a.name })),
    adsets: (await ads.listAds(db, "adset")).map((a) => ({ id: a.id, label: a.name })),
  }));
  app.get("/ads/:kind", { preHandler: view }, async (r) => ({ data: await ads.listAds(db, kind(r), { ...query(r), id: undefined }) }));
  app.get("/ads/:kind/:id", { preHandler: manage }, async (r) => {
    const record = await ads.getAd(db, kind(r), param(r));
    if (!record) throw notFound("Registro inválido.");
    return { data: record };
  });
  app.post("/ads/:kind", { preHandler: manage }, async (r) => saved(await ads.saveAd(db, kind(r), body(r), r.user.id), "Registro salvo."));
  app.delete("/ads/:kind/:id", { preHandler: manage }, async (r) => {
    await ads.deleteAd(db, kind(r), param(r), r.user.id);
    return done("Registro removido.");
  });
}
