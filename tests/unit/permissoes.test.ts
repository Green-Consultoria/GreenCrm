import { describe, expect, it } from "vitest";
import { ALL_SCOPES, effectiveScopes, NO_SCOPES, preservedAccess } from "@green/domain";

describe("G07 · precedência do alcance", () => {
  it("sem configuração é nenhum; administrador é tudo, salvo alcance explícito na própria pessoa", () => {
    expect(effectiveScopes(false)).toEqual(NO_SCOPES);
    expect(effectiveScopes(true)).toEqual(ALL_SCOPES);
    expect(effectiveScopes(true, undefined, { carteira: "none" }).carteira).toBe("none");
    // O cargo não reduz o administrador: só a configuração da própria pessoa.
    expect(effectiveScopes(true, { carteira: "none" }).carteira).toBe("all");
  });

  it("conflito entre cargo, pessoa e exceção: vale o mais específico, para ampliar ou reduzir", () => {
    const role = { carteira: "teams", vendas: "teams" };
    expect(effectiveScopes(false, role)).toEqual({ carteira: "teams", vendas: "teams", financeiro: "none" });
    expect(effectiveScopes(false, role, { carteira: "own" })).toMatchObject({ carteira: "own", vendas: "teams" });
    expect(effectiveScopes(false, role, { carteira: "own" }, { carteira: "all" }).carteira).toBe("all");
    expect(effectiveScopes(false, role, { carteira: "all" }, { carteira: "none" }).carteira).toBe("none");
  });

  it("níveis e domínios desconhecidos são descartados", () => {
    expect(effectiveScopes(false, { carteira: "tudo", cofre: "all" })).toEqual(NO_SCOPES);
  });

  it("quem vem do sistema antigo mantém o que via; o que já estava negado continua negado", () => {
    const kept = preservedAccess({ green_crm_view: "1", green_crm_export: "" });
    expect(kept.scopes).toEqual(ALL_SCOPES);
    expect(kept.permissions).toMatchObject({ green_crm_view_commissions: "1", green_crm_export: "" });
    expect(preservedAccess({ green_crm_view: "" }).scopes).toEqual({});
  });
});
