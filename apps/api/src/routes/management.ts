import type { FastifyInstance, FastifyRequest } from "fastify";
import { ads, dashboard, listResponse, notFound, quality, renewals, scope, type Database } from "@green/db";
import { toInt } from "@green/domain";
import { body, done, param, query, saved } from "./util";

/** R001–R008 (painel, reajustes, pendências) e R097–R107 (anúncios). Permissões em ../access.ts. */
export function managementRoutes(app: FastifyInstance, db: Database) {
  app.get("/dashboard", async (r) => dashboard(db, r.user, query(r)));

  app.get("/renewals", async (r) => listResponse(db, r.user, "renewal", renewals.renewalList(r.user, query(r)), query(r)));
  app.post("/renewals/followup", async (r) => {
    const input = body(r);
    const { id, created } = await renewals.createRenewalFollowup(db, r.user, input);
    const of = input.sale_id ? "este contrato" : "esta oportunidade";
    return saved(id, created ? "Follow-up de reajuste criado." : `Já existe um follow-up de reajuste aberto para ${of}.`, { created });
  });
  app.post("/renewals/routine", async (r) => {
    const { created, existing } = await renewals.renewalRoutine(db, r.user);
    return done(`${created} retorno(s) criado(s). ${existing} contrato(s) das janelas já tinham retorno.`, { created, existing });
  });
  app.post("/renewals/opportunity", async (r) => {
    const { id, created } = await renewals.openRenewal(db, r.user, toInt(body(r).sale_id));
    return saved(id, created ? "Oportunidade de renovação aberta." : "Este contrato já tem uma oportunidade de renovação.", { created });
  });

  app.get("/data-quality", async (r) => {
    const days = quality.pendingDays(query(r).pending_days);
    const responsible = query(r).responsible_id;
    const summary = await quality.qualitySummary(db, r.user, days, responsible);
    // Sem busca, o total da lista é a soma dos quadros: não precisa contar de novo.
    const total = String(query(r).busca ?? "").trim() ? undefined : summary.clients + summary.leads + summary.sales + summary.commissions;
    const result = await listResponse(db, r.user, "data_quality", quality.qualityList(r.user, days, responsible), query(r), quality.qualityRow, total);
    return { ...result, summary, pending_days: days, members: await scope.assignableMembers(db, r.user) };
  });

  const kind = (request: FastifyRequest) => ads.adKind((request.params as { kind: string }).kind);

  app.get("/ads/roi", async (r) => ({ data: await ads.roiBySale(db, r.user) }));
  app.get("/ads/options", async (r) => ({
    campaigns: (await ads.listAds(db, r.user, "campaign")).map((a) => ({ id: a.id, label: a.name })),
    adsets: (await ads.listAds(db, r.user, "adset")).map((a) => ({ id: a.id, label: a.name })),
  }));
  app.get("/ads/:kind", async (r) => ({
    data: await ads.listAds(db, r.user, kind(r), { ...query(r), id: undefined }),
    ...(kind(r) === "campaign" ? { unattributed: await ads.unattributedAds(db) } : {}),
  }));
  app.get("/ads/:kind/:id", async (r) => {
    const record = await ads.getAd(db, r.user, kind(r), param(r));
    if (!record) throw notFound("Registro inválido.");
    return { data: record };
  });
  app.post("/ads/:kind", async (r) => saved(await ads.saveAd(db, r.user, kind(r), body(r)), "Registro salvo."));
  app.delete("/ads/:kind/:id", async (r) => {
    await ads.deleteAd(db, kind(r), param(r), r.user.id);
    return done("Registro removido.");
  });
}
