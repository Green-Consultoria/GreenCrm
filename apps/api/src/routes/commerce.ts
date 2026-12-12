import type { FastifyInstance } from "fastify";
import { commissions, queries, quotes, sales, type Database } from "@green/db";
import { toInt } from "@green/domain";
import { requirePermission } from "../auth";
import { body, done, param, query, saved } from "./util";

/** R027–R029, R034–R066. Como no PHP, exigem só equipe; o recálculo exige permissão estrita. */
export function commerceRoutes(app: FastifyInstance, db: Database) {
  // Cotações
  app.get("/quotes", async (r) => ({ data: await queries.listQuotes(db, { status: query(r).status }) }));
  app.get("/quotes/:id", async (r) => quotes.quoteComparison(db, param(r)));
  app.post("/quotes", async (r) => saved(await quotes.saveQuote(db, body(r), r.user.id), "Cotacao salva."));
  app.get("/quote-options/:id", async (r) => ({ data: await quotes.getOption(db, param(r)) }));
  app.post("/quote-options", async (r) => saved(await quotes.saveOption(db, body(r), r.user.id), "Opcao salva."));
  app.delete("/quote-options/:id", async (r) => {
    await quotes.deleteOption(db, param(r), r.user.id);
    return done("Opcao excluida.");
  });
  app.post("/quote-options/:id/select", async (r) => {
    await quotes.selectOption(db, param(r));
    return done("Opcao selecionada.");
  });
  app.post("/quotes/:id/send", async (r) => {
    await quotes.markAsSent(db, param(r));
    return done("Proposta marcada como enviada.");
  });
  app.post("/quotes/:id/accept", async (r) => {
    await quotes.acceptQuote(db, param(r), toInt(body(r).option_id), r.user.id);
    return done("Cotação aceita. Converta a opção selecionada em venda.");
  });
  app.post("/quotes/:id/convert", async (r) =>
    saved(await quotes.convertToSale(db, param(r), r.user.id), "Venda criada a partir da opcao selecionada. Abra a venda para selecionar a grade e gerar a comissão."));

  // Vendas
  app.get("/sales", async (r) => ({ data: await queries.listSales(db, query(r)) }));
  app.get("/sales/form", async (r) => sales.saleForm(db, query(r)));
  app.route({ method: ["GET", "POST"], url: "/sales/search-leads", handler: async (r) => sales.searchLeads(db, body(r).q || query(r).q) });
  app.route({ method: ["GET", "POST"], url: "/sales/search-clients", handler: async (r) => sales.searchClients(db, body(r).q || query(r).q) });
  app.post("/sales", async (r) => {
    const result = await sales.saveSale(db, body(r), r.user.id);
    return saved(result.id, result.message);
  });
  app.post("/sales/:id/cancel", async (r) => {
    await sales.cancelSale(db, param(r), r.user.id);
    return done("Venda cancelada com sucesso.");
  });
  app.post("/sales/preview-commission", async (r) => ({ success: true, ...(await sales.previewCommission(db, body(r))) }));
  app.post("/sales/:id/recalculate", async (r) => {
    requirePermission(r, "green_crm_recalculate_commissions", true, "Sem permissão para recalcular comissões.");
    return done(await sales.recalculateCommission(db, param(r), r.user.id));
  });
  app.get("/sales/:id/checklist", async (r) => sales.checklist(db, param(r), r.user.id));
  app.post("/checklist/:id", async (r) => {
    const input = body(r);
    const saleId = await sales.updateChecklistItem(db, param(r), input.status, input.notes, r.user.id);
    return done("Checklist atualizado.", await sales.checklist(db, saleId, r.user.id));
  });

  // Comissões
  app.get("/commissions", async (r) => ({ data: await commissions.listInstallments(db, query(r)) }));
  app.get("/commissions/summary", async (r) => ({ success: true, data: await commissions.totals(db, query(r)) }));
  app.get("/sales/:id/commissions", async (r) => ({
    sale: await sales.getSale(db, param(r)),
    installments: param(r) ? await commissions.listInstallments(db, { sale_id: param(r) }) : [],
  }));
  app.post("/commissions/generate", async (r) => done(`${await commissions.generateManual(db, body(r), r.user.id)} parcela(s) gerada(s).`));
  app.get("/commissions/:id", async (r) => ({ data: await commissions.getInstallment(db, param(r)) }));
  app.post("/commissions/:id/payment", async (r) => {
    await commissions.registerPayment(db, { ...body(r), id: param(r) }, r.user.id);
    return done("Baixa registrada.");
  });
  app.post("/commissions/:id/cancel", async (r) => {
    await commissions.cancelInstallment(db, param(r), body(r).notes, r.user.id);
    return done("Comissao cancelada.");
  });
  app.post("/commissions/:id/reverse", async (r) => {
    await commissions.reverseInstallment(db, param(r), body(r).notes, r.user.id);
    return done("Comissão estornada.");
  });
  app.post("/commissions/adjustment", async (r) => saved(await commissions.createAdjustment(db, body(r), r.user.id), "Ajuste manual registrado."));
}
