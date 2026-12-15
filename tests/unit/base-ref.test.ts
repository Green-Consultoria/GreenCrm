import { describe, expect, it } from "vitest";
import { baseRef } from "../../scripts/base-ref";

describe("G43 · versão publicada que o CI compara", () => {
  it("pull request: a branch de destino", () => {
    expect(baseRef({ event: "pull_request", base: "main", before: "", ref: "13/merge" })).toBe("origin/main");
    expect(baseRef({ event: "pull_request", base: "release", ref: "x" })).toBe("origin/release");
  });

  it("push na main: o commit anterior, e na primeira vez a própria main", () => {
    expect(baseRef({ event: "push", before: "a1b2c3d", ref: "main" })).toBe("a1b2c3d");
    expect(baseRef({ event: "push", before: "0".repeat(40), ref: "main" })).toBe("origin/main");
    expect(baseRef({ event: "push", ref: "main" })).toBe("origin/main");
  });

  it("push em outra branch, ou evento desconhecido: a main", () => {
    expect(baseRef({ event: "push", before: "a1b2c3d", ref: "minha-branch" })).toBe("origin/main");
    expect(baseRef({ event: "workflow_dispatch" })).toBe("origin/main");
    expect(baseRef({})).toBe("origin/main");
  });
});
