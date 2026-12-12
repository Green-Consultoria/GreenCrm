export function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Defina a variável ${name}.`);
  return value;
}
export const useSsl = () => process.env.DATABASE_SSL === "true";
export const timeZone = () => process.env.APP_TIMEZONE || "America/Sao_Paulo";
/** Migrações e seeds usam o usuário dono (MIGRATION_DATABASE_URL), separado dos processos. */
export const ownerUrl = () => process.env.MIGRATION_DATABASE_URL?.trim() || required("DATABASE_URL");
