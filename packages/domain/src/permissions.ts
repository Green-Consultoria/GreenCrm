/**
 * Porte de green_can (green_helper.php). Todas as permissões são conferidas pela API; o navegador só usa
 * o resultado para montar a interface. O cargo dá a base e cada pessoa pode ter exceções.
 */

export const GREEN_PERMISSIONS = {
  green_crm_view: "Acessar o Green CRM",
  green_crm_manage_leads: "Gerenciar leads e tarefas",
  green_crm_manage_sales: "Gerenciar vendas",
  green_crm_manage_commissions: "Gerenciar comissões",
  green_crm_manage_commission_grades: "Gerenciar grades de comissão (criar/editar/versionar)",
  green_crm_recalculate_commissions: "Recalcular comissões de vendas",
  green_crm_manage_settings: "Gerenciar configurações (operadoras, planos, status)",
  green_crm_view_passwords: "Ver banco de senhas",
  green_crm_manage_passwords: "Criar/editar senhas",
  green_crm_reveal_passwords: "Revelar/copiar senha",
} as const;

export const META_PERMISSIONS = {
  green_meta_leads_view: "Visualizar leads do Facebook",
  green_meta_leads_sync: "Executar sincronização",
} as const;

export type PermissionKey = keyof typeof GREEN_PERMISSIONS | keyof typeof META_PERMISSIONS;

export const ALL_PERMISSION_KEYS = [...Object.keys(GREEN_PERMISSIONS), ...Object.keys(META_PERMISSIONS)] as PermissionKey[];

/** Só valem marcadas. As demais, se nunca configuradas, ficam liberadas, como no sistema antigo. */
export const STRICT_PERMISSIONS: ReadonlySet<PermissionKey> = new Set([
  "green_crm_manage_commission_grades",
  "green_crm_recalculate_commissions",
  "green_crm_reveal_passwords",
  "green_meta_leads_sync",
]);

export interface Actor {
  id: number;
  isAdmin: boolean;
  userType: string;
  /** Já resolvidas: cargo mais exceções da pessoa. */
  permissions: Record<string, unknown>;
}

const truthy = (v: unknown) => v === true || v === 1 || v === "1";

export function grants(permissions: Record<string, unknown>, permission: PermissionKey): boolean {
  if (!Object.prototype.hasOwnProperty.call(permissions, permission)) return !STRICT_PERMISSIONS.has(permission);
  return truthy(permissions[permission]);
}

/** admin sempre pode. */
export function can(actor: Actor | null | undefined, permission: PermissionKey): boolean {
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
  return {
    viewCrm,
    manageLeads: crm("green_crm_manage_leads"),
    manageSales: crm("green_crm_manage_sales"),
    manageCommissions: crm("green_crm_manage_commissions"),
    /** A importação cria leads, vendas e parcelas: pede as três permissões. */
    importSales: crm("green_crm_manage_leads") && crm("green_crm_manage_sales") && crm("green_crm_manage_commissions"),
    manageSettings: crm("green_crm_manage_settings"),
    manageCommissionGrades: crm("green_crm_manage_commission_grades"),
    recalculateCommissions: crm("green_crm_recalculate_commissions"),
    viewPasswords,
    managePasswords: viewPasswords && can(actor, "green_crm_manage_passwords"),
    revealPasswords: viewPasswords && can(actor, "green_crm_reveal_passwords"),
    metaView: can(actor, "green_meta_leads_view"),
    metaSync: can(actor, "green_meta_leads_sync"),
    admin: actor.isAdmin,
  };
}

export type Abilities = ReturnType<typeof abilities>;
