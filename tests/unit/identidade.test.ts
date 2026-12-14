import { describe, expect, it } from "vitest";
import { compatibleNames, maskDocument, maskEmail, maskPhone } from "@green/domain";

describe("G21 · nomes que podem ser da mesma pessoa", () => {
  it("aceita acento, caixa, partículas, nome do meio e só o primeiro nome", () => {
    for (const [a, b] of [
      ["Maria Sintética", "MARIA SINTETICA"],
      ["José Carlos de Souza", "Jose Souza"],
      ["Maria", "Maria Aparecida Prado"],
      ["Ana Paula", "Ana Paula Ferreira"],
      ["João Prado Jr.", "João Prado Junior"],
      ["", "Qualquer Pessoa"],
    ]) expect(compatibleNames(a, b), `${a} ~ ${b}`).toBe(true);
  });

  it("separa parentes e homônimos parciais que dividem o contato", () => {
    for (const [a, b] of [
      ["Maria Prado", "João Prado"],
      ["Ana Paula", "Ana Clara"],
      ["João Prado", "João Prado Filho"],
      ["Carlos Lima Neto", "Carlos Lima"],
      ["Família Souza", "Souza"],
    ]) expect(compatibleNames(a, b), `${a} / ${b}`).toBe(false);
  });

  it("mostra só o bastante para reconhecer o contato", () => {
    expect(maskPhone("5511980000007")).toBe("•••• 0007");
    expect(maskEmail("maria.prado@example.test")).toBe("m•••@example.test");
    expect(maskDocument("11222333000181")).toBe("•••181");
    expect([maskPhone(null), maskEmail(""), maskDocument(undefined)]).toEqual([null, null, null]);
  });
});
