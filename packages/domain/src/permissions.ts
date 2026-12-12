/** Porte de green_can (green_helper.php) e das verificações do Green Meta Leads. */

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

export interface Actor {
  id: number;
  isAdmin: boolean;
  userType: string;
  permissions: Record<string, unknown>;
}

const truthy = (v: unknown) => v === true || v === 1 || v === "1";

/**
 * admin sempre pode; strict=false libera flag NUNCA configurada e bloqueia negativa explícita;
 * strict=true exige a flag marcada.
 */
export function can(actor: Actor | null | undefined, permission: PermissionKey, strict = false): boolean {
  if (!actor) return false;
  if (actor.isAdmin) return true;
  if (!strict && !Object.prototype.hasOwnProperty.call(actor.permissions, permission)) return true;
  return truthy(actor.permissions[permission]);
}

export function canMetaView(actor: Actor): boolean {
  return actor.isAdmin || actor.userType === "staff" || truthy(actor.permissions.green_meta_leads_view);
}

export function canMetaSync(actor: Actor): boolean {
  return actor.isAdmin || truthy(actor.permissions.green_meta_leads_sync);
}

/** Perfis novos recebem todas as flags materializadas como negadas. */
export function materializePermissions(granted: Iterable<string> = []): Record<string, "1" | ""> {
  const set = new Set(granted);
  return Object.fromEntries(ALL_PERMISSION_KEYS.map((k) => [k, set.has(k) ? "1" : ""])) as Record<string, "1" | "">;
}

/** Visão consolidada enviada ao navegador (somente para montar a interface; a API revalida). */
export function abilities(actor: Actor) {
  return {
    viewCrm: can(actor, "green_crm_view"),
    manageSettings: can(actor, "green_crm_manage_settings"),
    manageCommissionGrades: can(actor, "green_crm_manage_commission_grades", true),
    recalculateCommissions: can(actor, "green_crm_recalculate_commissions", true),
    viewPasswords: can(actor, "green_crm_view_passwords"),
    managePasswords: can(actor, "green_crm_manage_passwords"),
    revealPasswords: can(actor, "green_crm_reveal_passwords", true),
    metaView: canMetaView(actor),
    metaSync: canMetaSync(actor),
    admin: actor.isAdmin,
  };
}

export type Abilities = ReturnType<typeof abilities>;
