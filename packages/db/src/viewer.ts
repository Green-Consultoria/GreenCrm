import { ALL_SCOPES, type Scopes } from "@green/domain";

/** Quem está consultando ou gravando. Toda consulta de negócio exige um. */
export interface Viewer {
  id: number;
  isAdmin: boolean;
  permissions: Record<string, unknown>;
  scopes: Scopes;
  /** Equipes que a pessoa gerencia hoje. */
  teams: number[];
}

/** Worker, carga e rotinas internas. Nunca vem de um pedido do navegador. */
export const SYSTEM: Viewer = { id: 0, isAdmin: true, permissions: {}, scopes: ALL_SCOPES, teams: [] };
