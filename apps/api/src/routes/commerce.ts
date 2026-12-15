import type { FastifyInstance } from "fastify";
import { closing, commissions, implantation, listResponse, notFound, operations, queries, quotes, sales, scope, type Database } from "@green/db";
import { can, toInt } from "@green/domain";
import { body, done, param, query, saved } from "./util";

/** R027–R029, R034–R066. Permissões em ../access.ts. */
export function commerceRoutes(app: FastifyInstance, db: Database) {
  // Cotações
  app.get("/quotes", async (r) => listResponse(db, r.user, "quote", queries.quoteList(r.user, query(r)), query(r)));
  app.get("/quotes/:id", async (r) => quotes.quoteComparison(db, r.user, param(r)));
  app.post("/quotes", async (r) => saved(await quotes.saveQuote(db, r.user, body(r)), "Cotacao salva."));
  app.get("/quote-options/:id", async (r) => ({ data: await quotes.getOption(db, r.user, param(r)) }));
  app.post("/quote-options", async (r) => saved(await quotes.saveOption(db, r.user, body(r)), "Opcao salva."));
  app.delete("/quote-options/:id", async (r) => {
    await quotes.deleteOption(db, r.user, param(r));
    return done("Opcao excluida.");
  });
  app.post("/quote-options/:id/select", async (r) => {
    await quotes.selectOption(db, r.user, param(r));
    return done("Opcao selecionada.");
  });
  app.post("/quotes/:id/send", async (r) => {
    await quotes.markAsSent(db, r.user, param(r));
    return done("Proposta marcada como enviada.");
  });
  app.post("/quotes/:id/accept", async (r) => {
    await quotes.acceptQuote(db, r.user, param(r), toInt(body(r).option_id), toInt(body(r).version));
    return done("Cotação aceita. Converta a opção selecionada em venda.");
  });
  app.post("/quotes/:id/convert", async (r) => {
    const result = await quotes.convertToSale(db, r.user, param(r), body(r));
    return saved(result.id, result.message);
  });

  // Vendas
  app.get("/sales", async (r) => listResponse(db, r.user, "sale", queries.saleList(r.user, query(r)), query(r), (sale) => queries.redactSale(r.user, sale)));
  app.get("/sales/:id", async (r) => sales.saleRecord(db, r.user, param(r)));
  app.get("/sales/form", async (r) => sales.saleForm(db, r.user, query(r)));
  app.route({ method: ["GET", "POST"], url: "/sales/search-leads", handler: async (r) => sales.searchLeads(db, r.user, body(r).q || query(r).q) });
  app.route({ method: ["GET", "POST"], url: "/sales/search-clients", handler: async (r) => sales.searchClients(db, r.user, body(r).q || query(r).q) });
  app.post("/sales", async (r) => {
    const result = await sales.saveSale(db, r.user, body(r), { canRecalculate: can(r.user, "green_crm_recalculate_commissions") });
    return saved(result.id, result.message);
  });
  app.post("/sales/:id/cancel", async (r) => done(await sales.cancelSale(db, r.user, param(r))));
  app.post("/sales/preview-commission", async (r) => ({ success: true, ...(await sales.previewCommission(db, body(r))) }));
  app.post("/sales/:id/recalculate", async (r) => done((await sales.recalculateCommission(db, r.user, param(r), body(r))).message));
  app.get("/sales/:id/cancel-impact", async (r) => sales.cancelImpact(db, r.user, param(r)));
  app.get("/sales/:id/checklist", async (r) => implantation.checklist(db, r.user, param(r)));
  app.post("/checklist/:id", async (r) => {
    const { saleId, message } = await implantation.updateChecklistItem(db, r.user, param(r), body(r));
    return done(message, await implantation.checklist(db, r.user, saleId));
  });
  app.post("/sales/:id/reopen-implantation", async (r) => {
    await implantation.reopenImplantation(db, r.user, param(r), body(r).reason);
    return done("Implantação reaberta.", await implantation.checklist(db, r.user, param(r)));
  });

  // Comissões
  app.get("/commissions", async (r) => listResponse(db, r.user, "commission", commissions.installmentList(r.user, query(r)), query(r)));
  app.get("/commissions/pending-sales", async (r) => listResponse(db, r.user, "pending_sale", commissions.pendingSales(r.user), query(r)));
  app.get("/commissions/summary", async (r) => ({ success: true, data: await commissions.totals(db, r.user, query(r)) }));
  // G38: fechamento mensal, só leitura. O financeiro decide o que corrigir, pelas operações de sempre.
  app.get("/closing", async (r) => ({ success: true, data: await closing.report(db, r.user, query(r)) }));
  app.get("/closing/sales", async (r) => listResponse(db, r.user, "closing_sale", closing.salesList(r.user, query(r)), query(r)));
  app.get("/closing/occurrences", async (r) => listResponse(db, r.user, "closing_occurrence", closing.occurrencesList(r.user, query(r)), query(r)));
  app.get("/sales/:id/commissions", async (r) => {
    const sale = await scope.guardFinance(db, r.user, param(r));
    return {
      sale: await sales.getSale(db, r.user, sale.id),
      installments: await commissions.listInstallments(db, r.user, { sale_id: sale.id }),
      agenda_version: await operations.agendaVersion(db, sale.id),
    };
  });
  app.post("/commissions/generate", async (r) => done(await commissions.generateManual(db, r.user, body(r))));
  app.get("/commissions/:id", async (r) => {
    const detail = await commissions.installmentDetail(db, r.user, param(r));
    if (!detail) throw notFound("Parcela inválida.");
    return detail;
  });
  app.post("/commissions/:id/payment", async (r) => done((await commissions.registerPayment(db, r.user, { ...body(r), id: param(r) })).message));
  app.post("/commissions/:id/cancel", async (r) => done((await commissions.cancelInstallment(db, r.user, param(r), body(r))).message));
  app.post("/commissions/:id/reverse", async (r) => done((await commissions.reverseInstallment(db, r.user, param(r), body(r))).message));
  app.post("/commissions/adjustment", async (r) => {
    const outcome = await commissions.createAdjustment(db, r.user, body(r));
    return saved(outcome.id!, outcome.message);
  });
}
