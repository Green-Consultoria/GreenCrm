/**
 * Porte de green_can (green_helper.php). Todas as permissões são conferidas pela API; o navegador só usa
 * o resultado para montar a interface. O cargo dá a base e cada pessoa pode ter exceções.
 *
 * Permissão diz o que a pessoa faz. Alcance diz sobre quais registros. Os dois precisam permitir.
 */

export const GREEN_PERMISSIONS = {
  green_crm_view: "Acessar o Green CRM",
  green_crm_manage_leads: "Gerenciar leads e tarefas",
  green_crm_manage_sales: "Gerenciar vendas",
  green_crm_view_commissions: "Ver comissões, grades e valores recebidos",
  green_crm_manage_commissions: "Gerenciar comissões",
  green_crm_manage_commission_grades: "Gerenciar grades de comissão (criar/editar/versionar)",
  green_crm_recalculate_commissions: "Recalcular comissões de vendas",
  green_crm_transfer_leads: "Distribuir e transferir oportunidades",
  green_crm_view_audit: "Ver a auditoria dos registros",
  green_crm_view_marketing: "Ver desempenho de campanhas",
  green_crm_export: "Exportar listas",
  green_crm_manage_settings: "Gerenciar configurações (operadoras, planos, status)",
  green_crm_view_passwords: "Ver banco de senhas",
  green_crm_manage_passwords: "Criar/editar senhas",
  green_crm_reveal_passwords: "Revelar/copiar senha",
} as const;

export const META_PERMISSIONS = {
  green_meta_leads_view: "Visualizar leads do Facebook",
  green_meta_leads_contacts: "Ver nomes e contatos dos leads do Facebook",
  green_meta_leads_sync: "Executar sincronização",
} as const;

export type PermissionKey = keyof typeof GREEN_PERMISSIONS | keyof typeof META_PERMISSIONS;

export const ALL_PERMISSION_KEYS = [...Object.keys(GREEN_PERMISSIONS), ...Object.keys(META_PERMISSIONS)] as PermissionKey[];

/**
 * Só valem marcadas. As demais, se nunca configuradas, ficam liberadas, como no sistema antigo.
 * Toda chave criada depois da migração é estrita: ausência de regra nova nega.
 */
export const STRICT_PERMISSIONS: ReadonlySet<PermissionKey> = new Set([
  "green_crm_manage_commission_grades",
  "green_crm_recalculate_commissions",
  "green_crm_reveal_passwords",
  "green_meta_leads_sync",
  "green_crm_view_commissions",
  "green_crm_transfer_leads",
  "green_crm_view_audit",
  "green_crm_view_marketing",
  "green_crm_export",
  "green_meta_leads_contacts",
]);

// ---- Alcance ----

export const SCOPE_LEVELS = { none: "Nenhum", own: "Somente os próprios", teams: "Equipes que gerencia", all: "Todos" } as const;
export type ScopeLevel = keyof typeof SCOPE_LEVELS;

export const SCOPE_DOMAINS = {
  carteira: "Oportunidades, clientes, cotações e tarefas",
  vendas: "Vendas e implantação",
  financeiro: "Comissões e recebimentos",
} as const;
export type ScopeDomain = keyof typeof SCOPE_DOMAINS;
export type Scopes = Record<ScopeDomain, ScopeLevel>;

export const NO_SCOPES: Scopes = { carteira: "none", vendas: "none", financeiro: "none" };
export const ALL_SCOPES: Scopes = { carteira: "all", vendas: "all", financeiro: "all" };

/** Descarta domínios e níveis desconhecidos. */
export const knownScopes = (value: unknown): Partial<Scopes> =>
  Object.fromEntries(
    Object.entries((value ?? {}) as Record<string, unknown>).filter(
      ([domain, level]) => Object.hasOwn(SCOPE_DOMAINS, domain) && typeof level === "string" && Object.hasOwn(SCOPE_LEVELS, level),
    ),
  ) as Partial<Scopes>;

/**
 * Cargo, depois a pessoa, depois a exceção vigente. Sem configuração o alcance é nenhum; administrador
 * enxerga tudo, a menos que a própria pessoa tenha um alcance explícito (administrador só técnico).
 */
export const effectiveScopes = (isAdmin: boolean, role?: unknown, own?: unknown, exceptions?: unknown): Scopes => ({
  ...(isAdmin ? ALL_SCOPES : { ...NO_SCOPES, ...knownScopes(role) }),
  ...knownScopes(own),
  ...knownScopes(exceptions),
});

/**
 * O que um cargo ou pessoa vindos do sistema antigo recebem para continuar vendo o que já viam. A migração
 * 0008 faz o mesmo em SQL para os dados que já estavam no banco.
 */
export function preservedAccess(permissions: Record<string, unknown>): { permissions: Record<string, unknown>; scopes: Partial<Scopes> } {
  const crm = grants(permissions, "green_crm_view");
  return {
    permissions: {
      ...(crm ? { green_crm_view_commissions: "1", green_crm_view_audit: "1", green_crm_view_marketing: "1", green_crm_export: "1" } : {}),
      ...(grants(permissions, "green_meta_leads_view") ? { green_meta_leads_contacts: "1" } : {}),
      ...permissions,
    },
    scopes: crm ? { ...ALL_SCOPES } : {},
  };
}

export interface Actor {
  id: number;
  isAdmin: boolean;
  userType: string;
  /** Já resolvidas: cargo, exceções da pessoa e exceções vigentes. */
  permissions: Record<string, unknown>;
  scopes?: Scopes;
}

const truthy = (v: unknown) => v === true || v === 1 || v === "1";

export function grants(permissions: Record<string, unknown>, permission: PermissionKey): boolean {
  if (!Object.prototype.hasOwnProperty.call(permissions, permission)) return !STRICT_PERMISSIONS.has(permission);
  return truthy(permissions[permission]);
}

/** admin sempre pode. */
export function can(actor: Pick<Actor, "isAdmin" | "permissions"> | null | undefined, permission: PermissionKey): boolean {
  if (!actor) return false;
  return actor.isAdmin || grants(actor.permissions, permission);
}

/** A exceção da pessoa vale sobre o cargo. */
export const effectivePermissions = (role: Record<string, unknown> | null | undefined, own: Record<string, unknown> | null | undefined) => ({
  ...(role ?? {}),
  ...(own ?? {}),
});

/** Perfis e cargos gravados pela tela recebem todas as flags explícitas. */
export function materializePermissions(granted: Iterable<string> = []): Record<string, "1" | ""> {
  const set = new Set(granted);
  return Object.fromEntries(ALL_PERMISSION_KEYS.map((k) => [k, set.has(k) ? "1" : ""])) as Record<string, "1" | "">;
}

/** Visão consolidada enviada ao navegador. */
export function abilities(actor: Actor) {
  const viewCrm = can(actor, "green_crm_view");
  const crm = (permission: PermissionKey) => viewCrm && can(actor, permission);
  const viewPasswords = crm("green_crm_view_passwords");
  const viewCommissions = crm("green_crm_view_commissions");
  const metaView = can(actor, "green_meta_leads_view");
  const scopes = actor.scopes ?? NO_SCOPES;
  return {
    viewCrm,
    manageLeads: crm("green_crm_manage_leads"),
    manageSales: crm("green_crm_manage_sales"),
    viewCommissions,
    manageCommissions: viewCommissions && can(actor, "green_crm_manage_commissions"),
    /** A importação cria leads, vendas e parcelas de qualquer carteira: pede as permissões e o alcance total. */
    importSales:
      crm("green_crm_manage_leads") && crm("green_crm_manage_sales") && viewCommissions && can(actor, "green_crm_manage_commissions") &&
      Object.values(scopes).every((level) => level === "all"),
    manageSettings: crm("green_crm_manage_settings"),
    manageCommissionGrades: viewCommissions && can(actor, "green_crm_manage_commission_grades"),
    recalculateCommissions: viewCommissions && can(actor, "green_crm_recalculate_commissions"),
    transferLeads: crm("green_crm_transfer_leads"),
    viewAudit: crm("green_crm_view_audit"),
    viewMarketing: crm("green_crm_view_marketing"),
    exportData: crm("green_crm_export"),
    viewPasswords,
    managePasswords: viewPasswords && can(actor, "green_crm_manage_passwords"),
    revealPasswords: viewPasswords && can(actor, "green_crm_reveal_passwords"),
    metaView,
    metaContacts: metaView && can(actor, "green_meta_leads_contacts"),
    metaSync: can(actor, "green_meta_leads_sync"),
    admin: actor.isAdmin,
    scopes,
  };
}

export type Abilities = ReturnType<typeof abilities>;
