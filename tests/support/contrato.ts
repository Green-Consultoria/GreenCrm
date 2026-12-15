/**
 * Contrato da API (G43): a forma das respostas e quem pode chamar cada rota, sem nenhum dado. Dois contratos, o da versão
 * publicada e o desta, são comparados: remover rota ou campo, mudar tipo, afrouxar ou apertar permissão e abrir rota pública
 * quebram quem usa a API (a tela, um integrador, a versão anterior durante a troca). Cada quebra precisa estar aprovada, com
 * motivo, em tests/contratos/aprovacoes.json. Acrescentar rota ou campo é compatível.
 */
import { execFileSync } from "node:child_process";

export type Fields = Record<string, string>;

export interface RouteContract {
  /** Quem pode chamar: "pública" ou as permissões exigidas ("admin" quando for só administrador). */
  acesso: string;
  /** Só rotas de leitura exercitadas: situação e campos. */
  status?: number;
  campos?: Fields;
}
export type Contract = { versao: 1; rotas: Record<string, RouteContract> };

export interface Difference {
  kind: "rota_removida" | "rota_nova" | "rota_publica_nova" | "acesso_afrouxado" | "acesso_apertado" | "acesso_mudou" | "situacao_mudou" | "campo_removido" | "campo_nulo" | "tipo_mudou" | "campo_opcional" | "campo_novo";
  where: string;
  detail: string;
  /** Exige aprovação escrita. */
  breaking: boolean;
}

const typeOf = (value: unknown) => (value === null ? "null" : Array.isArray(value) ? "array" : typeof value === "object" ? "object" : typeof value === "bigint" ? "number" : typeof value);

/** Caminhos planos, como `items[].owner.name`, com os tipos vistos e, para o que nem sempre aparece, o sinal de opcional (`?`). */
export function fieldsOf(body: unknown): Fields {
  const seen = new Map<string, Map<string, number>>();
  const walk = (value: unknown, path: string) => {
    const type = typeOf(value);
    const types = seen.get(path) ?? new Map<string, number>();
    types.set(type, (types.get(type) ?? 0) + 1);
    seen.set(path, types);
    if (type === "array") for (const item of value as unknown[]) walk(item, `${path}[]`);
    else if (type === "object") for (const [key, child] of Object.entries(value as object)) walk(child, path ? `${path}.${key}` : key);
  };
  walk(body, "");
  const result: Fields = {};
  for (const [path, types] of [...seen].sort(([a], [b]) => a.localeCompare(b))) {
    if (path === "") continue;
    // Uma chave é opcional quando falta em algum dos objetos que a poderiam trazer.
    const parent = path.endsWith("[]") ? undefined : seen.get(path.slice(0, Math.max(0, path.lastIndexOf("."))));
    const objects = parent?.get("object") ?? 0;
    const present = [...types.values()].reduce((sum, count) => sum + count, 0);
    result[`${path}${objects && present < objects ? "?" : ""}`] = [...types.keys()].sort().join("|");
  }
  return result;
}

const base = (key: string) => key.replace(/\?$/, "");
/** Do mais aberto ao mais fechado: pública, qualquer pessoa autenticada, permissões, só administrador. */
const rank = (access: string) => ({
  level: access === "pública" ? 0 : access === "sessão" ? 1 : access === "admin" ? 3 : 2,
  needs: new Set(access === "pública" || access === "sessão" || access === "admin" ? [] : access.split("+")),
});
const nonNull = (types: string) => types.split("|").filter((type) => type !== "null");

export function compareContracts(older: Contract, newer: Contract): Difference[] {
  const out: Difference[] = [];
  const add = (kind: Difference["kind"], where: string, detail: string, breaking: boolean) => out.push({ kind, where, detail, breaking });

  for (const [route, before] of Object.entries(older.rotas)) {
    const after = newer.rotas[route];
    if (!after) {
      add("rota_removida", route, "a rota deixou de existir", true);
      continue;
    }
    if (before.acesso !== after.acesso) {
      const [was, is] = [rank(before.acesso), rank(after.acesso)];
      let kind: Difference["kind"] = "acesso_mudou";
      if (was.level !== is.level) kind = is.level < was.level ? "acesso_afrouxado" : "acesso_apertado";
      else if (was.needs.size || is.needs.size) {
        const removed = [...was.needs].some((need) => !is.needs.has(need));
        const added = [...is.needs].some((need) => !was.needs.has(need));
        kind = removed && !added ? "acesso_afrouxado" : added && !removed ? "acesso_apertado" : "acesso_mudou";
      }
      add(kind, route, `${before.acesso} → ${after.acesso}`, true);
    }
    if (before.status !== undefined && after.status !== undefined && before.status !== after.status) add("situacao_mudou", route, `${before.status} → ${after.status}`, true);
    if (!before.campos || !after.campos) continue;

    const afterBy = new Map(Object.entries(after.campos).map(([key, types]) => [base(key), { key, types }]));
    for (const [key, types] of Object.entries(before.campos)) {
      const now = afterBy.get(base(key));
      const where = `${route} ${base(key)}`;
      if (!now) {
        add("campo_removido", where, "o campo deixou de vir", !key.endsWith("?"));
        continue;
      }
      const added = nonNull(now.types).filter((type) => !nonNull(types).includes(type));
      if (nonNull(types).length && added.length) add("tipo_mudou", where, `${types} → ${now.types}`, true);
      else if (!types.split("|").includes("null") && now.types.split("|").includes("null")) add("campo_nulo", where, `${types} → ${now.types}`, false);
      if (!key.endsWith("?") && now.key.endsWith("?")) add("campo_opcional", where, "o campo passou a faltar em alguns casos", true);
    }
    const beforeBy = new Set(Object.keys(before.campos).map(base));
    for (const key of Object.keys(after.campos)) if (!beforeBy.has(base(key))) add("campo_novo", `${route} ${base(key)}`, after.campos[key]!, false);
  }
  for (const [route, now] of Object.entries(newer.rotas)) {
    if (older.rotas[route]) continue;
    add(now.acesso === "pública" ? "rota_publica_nova" : "rota_nova", route, now.acesso, now.acesso === "pública");
  }
  return out;
}

export interface Approval {
  id: string;
  motivo: string;
}
export const differenceId = (difference: Difference) => `${difference.kind} ${difference.where}`;

/** O que impede a versão: quebra sem aprovação com motivo. Aprovação que não casa com nada é listada para limpeza. */
export function gate(older: Contract, newer: Contract, approvals: Approval[]) {
  const differences = compareContracts(older, newer);
  const valid = new Map(approvals.filter((approval) => approval.motivo.trim().length >= 10).map((approval) => [approval.id, approval]));
  const blocking = differences.filter((difference) => difference.breaking && !valid.has(differenceId(difference)));
  const used = new Set(differences.map(differenceId));
  return { differences, blocking, stale: approvals.filter((approval) => !used.has(approval.id)).map((approval) => approval.id) };
}

/** O contrato do snapshot da versão publicada, lido do Git. `undefined` quando a versão publicada ainda não tinha contrato. */
export function publishedContract(ref: string, path: string): Contract | undefined {
  try {
    execFileSync("git", ["rev-parse", "--verify", `${ref}^{commit}`], { stdio: "pipe" });
  } catch {
    throw new Error(`A referência ${ref} não existe neste clone: sem ela nada é comparado. No CI, busque o histórico (fetch-depth: 0).`);
  }
  try {
    return JSON.parse(execFileSync("git", ["show", `${ref}:${path}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })) as Contract;
  } catch {
    return undefined;
  }
}
