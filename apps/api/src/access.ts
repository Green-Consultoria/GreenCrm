/**
 * Quem pode chamar cada rota autenticada. É o único lugar onde isso é decidido, e vale o que não está
 * escrito: rota sem regra impede a API de subir.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { can, type PermissionKey } from "@green/domain";
import { BusinessError } from "@green/db";

interface Rule {
  needs: readonly PermissionKey[];
  admin?: boolean;
  /** A ação atinge registros de qualquer carteira: exige alcance total nos três domínios. */
  allScopes?: boolean;
  message?: string;
}

const CRM: PermissionKey = "green_crm_view";
const crm = (...extra: PermissionKey[]): Rule => ({ needs: [CRM, ...extra] });
const say = (rule: Rule, message: string): Rule => ({ ...rule, message });

const SESSION: Rule = { needs: [] };
const ADMIN: Rule = { needs: [], admin: true };
const VIEW = crm();
const LEADS = crm("green_crm_manage_leads");
const SALES = crm("green_crm_manage_sales");
const TRANSFER = crm("green_crm_transfer_leads");
const VIEW_COMMISSIONS = crm("green_crm_view_commissions");
const COMMISSIONS = crm("green_crm_view_commissions", "green_crm_manage_commissions");
const GRADES = crm("green_crm_view_commissions", "green_crm_manage_commission_grades");
const RECALCULATE = crm("green_crm_view_commissions", "green_crm_recalculate_commissions");
const MARKETING = crm("green_crm_view_marketing");
const EXPORT = crm("green_crm_export");
const SETTINGS = say(crm("green_crm_manage_settings"), "Sem permissão.");
const VAULT = crm("green_crm_view_passwords");
const VAULT_MANAGE = crm("green_crm_view_passwords", "green_crm_manage_passwords");
const VAULT_REVEAL = crm("green_crm_view_passwords", "green_crm_reveal_passwords");
/** A importação cria clientes, leads, vendas e parcelas. */
const IMPORT: Rule = { ...crm("green_crm_manage_leads", "green_crm_manage_sales", "green_crm_view_commissions", "green_crm_manage_commissions"), allScopes: true };
const META: Rule = { needs: ["green_meta_leads_view"] };
const META_SYNC: Rule = { needs: ["green_meta_leads_sync"] };

const MESSAGES: Partial<Record<PermissionKey, string>> = {
  green_crm_manage_leads: "Sem permissão para gerenciar leads e tarefas.",
  green_crm_manage_sales: "Sem permissão para gerenciar vendas.",
  green_crm_manage_commissions: "Sem permissão para gerenciar comissões.",
  green_crm_view_commissions: "Sem permissão para ver comissões.",
  green_crm_transfer_leads: "Sem permissão para transferir oportunidades.",
  green_crm_view_marketing: "Sem permissão para ver o desempenho de campanhas.",
  green_crm_export: "Sem permissão para exportar.",
  green_crm_manage_commission_grades: "Sem permissão para gerenciar grades de comissão.",
  green_crm_recalculate_commissions: "Sem permissão para recalcular comissões.",
  green_crm_manage_passwords: "Sem permissão para gerenciar senhas.",
  green_crm_reveal_passwords: "Sem permissão para revelar senha.",
  green_meta_leads_view: "Você não tem permissão para acessar os leads do Facebook.",
  green_meta_leads_sync: "Você não tem permissão para sincronizar.",
};

export const ACCESS: Record<string, Rule> = {
  "GET /api/me": SESSION,
  "GET /api/lookups": VIEW,

  "GET /api/users": ADMIN,
  "POST /api/users": ADMIN,
  "POST /api/users/:id/revoke": ADMIN,
  "GET /api/users/:id/access": ADMIN,
  "POST /api/users/simulate": ADMIN,
  "POST /api/users/:id/exceptions": ADMIN,
  "POST /api/exceptions/:id/revoke": ADMIN,
  "GET /api/access/report": ADMIN,
  "GET /api/access/history": ADMIN,
  "GET /api/teams": ADMIN,
  "POST /api/teams": ADMIN,
  "POST /api/teams/:id/members": ADMIN,
  "POST /api/team-members/:id/end": ADMIN,
  "GET /api/roles": ADMIN,
  "POST /api/roles": ADMIN,
  "DELETE /api/roles/:id": ADMIN,

  "GET /api/settings/statuses": VIEW,
  "GET /api/settings/operators": VIEW,
  "GET /api/settings/plans": VIEW,
  "GET /api/settings/deadlines": VIEW,
  "GET /api/settings/implantation": VIEW,
  "GET /api/settings/renewal-windows": VIEW,
  "POST /api/settings/statuses": SETTINGS,
  "POST /api/settings/operators": SETTINGS,
  "POST /api/settings/plans": SETTINGS,
  "POST /api/settings/deadlines": SETTINGS,
  "POST /api/settings/implantation": SETTINGS,
  "POST /api/settings/renewal-windows": SETTINGS,

  "GET /api/leads": VIEW,
  "GET /api/leads/export": EXPORT,
  "GET /api/leads/:id": VIEW,
  "GET /api/leads/:id/form": VIEW,
  "POST /api/leads": LEADS,
  "GET /api/leads/:id/archive": LEADS,
  "DELETE /api/leads/:id": LEADS,
  "POST /api/contacts": LEADS,
  "DELETE /api/contacts/:id": LEADS,
  "POST /api/leads/:id/lives": LEADS,
  "POST /api/leads/:id/interactions": LEADS,
  "POST /api/leads/:id/tasks": LEADS,
  "POST /api/leads/:id/followup": LEADS,
  "GET /api/my-day": VIEW,
  "GET /api/leads/:id/transfer": TRANSFER,
  "POST /api/leads/:id/transfer": TRANSFER,
  "POST /api/tasks/:id/complete": LEADS,

  "GET /api/tasks": VIEW,
  "GET /api/tasks/options": VIEW,
  "GET /api/tasks/:id": VIEW,
  "POST /api/tasks": LEADS,
  "POST /api/tasks/:id/status": LEADS,
  "DELETE /api/tasks/:id": LEADS,
  "GET /api/kanban": VIEW,
  "POST /api/kanban/move": LEADS,

  "GET /api/quotes": VIEW,
  "GET /api/quotes/:id": VIEW,
  "GET /api/quote-options/:id": VIEW,
  "POST /api/quotes": SALES,
  "POST /api/quote-options": SALES,
  "DELETE /api/quote-options/:id": SALES,
  "POST /api/quote-options/:id/select": SALES,
  "POST /api/quotes/:id/send": SALES,
  "POST /api/quotes/:id/accept": SALES,
  "POST /api/quotes/:id/convert": SALES,

  "GET /api/sales": VIEW,
  "GET /api/sales/:id": VIEW,
  "GET /api/sales/form": VIEW,
  "GET /api/sales/search-leads": VIEW,
  "POST /api/sales/search-leads": VIEW,
  "GET /api/sales/search-clients": VIEW,
  "POST /api/sales/search-clients": VIEW,
  "GET /api/sales/:id/checklist": VIEW,
  "POST /api/sales/preview-commission": VIEW_COMMISSIONS,
  "POST /api/sales": SALES,
  "POST /api/sales/:id/cancel": SALES,
  "GET /api/sales/:id/cancel-impact": SALES,
  "POST /api/sales/:id/reopen-implantation": SALES,
  "POST /api/checklist/:id": SALES,
  "POST /api/sales/:id/recalculate": RECALCULATE,

  "GET /api/commissions": VIEW_COMMISSIONS,
  "GET /api/commissions/pending-sales": VIEW_COMMISSIONS,
  "GET /api/commissions/summary": VIEW_COMMISSIONS,
  "GET /api/closing": VIEW_COMMISSIONS,
  "GET /api/closing/sales": VIEW_COMMISSIONS,
  "GET /api/closing/occurrences": VIEW_COMMISSIONS,
  "GET /api/commissions/:id": VIEW_COMMISSIONS,
  "GET /api/sales/:id/commissions": VIEW_COMMISSIONS,
  "POST /api/commissions/generate": COMMISSIONS,
  "POST /api/commissions/adjustment": COMMISSIONS,
  "POST /api/commissions/:id/payment": COMMISSIONS,
  "POST /api/commissions/:id/cancel": COMMISSIONS,
  "POST /api/commissions/:id/reverse": COMMISSIONS,

  "GET /api/grades": VIEW_COMMISSIONS,
  "GET /api/grades/:id": VIEW_COMMISSIONS,
  "GET /api/grade-versions/:id": VIEW_COMMISSIONS,
  "GET /api/grade-rules/:id": VIEW_COMMISSIONS,
  "POST /api/grades": GRADES,
  "POST /api/grades/:id/inactivate": GRADES,
  "POST /api/grade-versions": GRADES,
  "POST /api/grade-versions/:id/duplicate": GRADES,
  "POST /api/grade-versions/:id/inactivate": GRADES,
  "POST /api/grade-rules": GRADES,
  "DELETE /api/grade-rules/:id": GRADES,
  "POST /api/grade-rules/:id/inactivate": GRADES,

  "GET /api/dashboard": VIEW,
  "GET /api/renewals": VIEW,
  "POST /api/renewals/followup": LEADS,
  "POST /api/renewals/routine": LEADS,
  "POST /api/renewals/opportunity": LEADS,
  "GET /api/data-quality": VIEW,
  "GET /api/duplicates": TRANSFER,
  "POST /api/duplicates/:id": crm("green_crm_transfer_leads", "green_crm_manage_leads"),
  "GET /api/distribution": TRANSFER,
  "GET /api/distribution/queue": TRANSFER,
  "POST /api/distribution/rotate": TRANSFER,
  "POST /api/distribution/members/:id": TRANSFER,
  "GET /api/ads/roi": MARKETING,
  "GET /api/ads/options": MARKETING,
  "GET /api/ads/:kind": MARKETING,
  "GET /api/ads/:kind/:id": SETTINGS,
  "POST /api/ads/:kind": SETTINGS,
  "DELETE /api/ads/:kind/:id": SETTINGS,

  "POST /api/imports/preview": IMPORT,
  "POST /api/imports/preview/:previewId/confirm": IMPORT,
  "GET /api/imports/:id": IMPORT,

  "GET /api/passwords": VAULT,
  "GET /api/passwords/options": VAULT,
  "GET /api/passwords/:id": VAULT_MANAGE,
  "POST /api/passwords": VAULT_MANAGE,
  "DELETE /api/passwords/:id": say(VAULT_MANAGE, "Sem permissão."),
  "POST /api/passwords/:id/reveal": VAULT_REVEAL,
  "POST /api/passwords/:id/copy": VAULT_REVEAL,

  "GET /api/meta/overview": META,
  "GET /api/meta/leads": META,
  "GET /api/meta/leads/:id": META,
  "POST /api/meta/sync": META_SYNC,
  "POST /api/meta/reprocess": say(META_SYNC, "Você não tem permissão para reprocessar."),
  "GET /api/meta/settings": ADMIN,
  "POST /api/meta/settings": ADMIN,
  "POST /api/meta/requeue": ADMIN,
};

const ruleKey = (method: string, url: string) => `${method === "HEAD" ? "GET" : method} ${url}`;

/** Chamar antes de registrar as rotas do escopo. */
export function guardRoutes(scope: FastifyInstance) {
  scope.addHook("onRoute", (route) => {
    for (const method of [route.method].flat()) {
      if (!ACCESS[ruleKey(method, route.url)]) throw new Error(`Rota sem regra de acesso: ${ruleKey(method, route.url)}`);
    }
  });
}

export function authorize(request: FastifyRequest) {
  const rule = ACCESS[ruleKey(request.method, request.routeOptions.url ?? "")];
  if (!rule) throw new BusinessError("Você não tem permissão para esta ação.", 403);
  if (rule.admin && !request.user.isAdmin) throw new BusinessError("Somente administradores.", 403);
  const missing = rule.needs.find((permission) => !can(request.user, permission));
  if (missing) throw new BusinessError(rule.message ?? MESSAGES[missing] ?? "Você não tem permissão para esta ação.", 403);
  if (rule.allScopes && !Object.values(request.user.scopes).every((level) => level === "all")) {
    throw new BusinessError("Esta ação atinge todas as carteiras: peça a quem tem acesso geral.", 403);
  }
}
