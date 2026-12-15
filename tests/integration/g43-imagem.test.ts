/**
 * G43 · a imagem Docker, por inspeção. Não constrói a imagem (isso é `pnpm ensaio:imagem`, com Docker, e o job "imagem" do
 * CI), mas bloqueia o que se vê no texto: etapa final enxuta e sem root, nada de referência, segredo, teste ou dado no
 * contexto de construção, e web e worker saindo da mesma imagem com comandos próprios.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const dockerfile = read("Dockerfile");
const stages = dockerfile.split(/^FROM /m).slice(1).map((stage) => `FROM ${stage}`);
const final = stages.at(-1)!;
const lines = (text: string) => text.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));

describe("G43 · Dockerfile", () => {
  it("tem duas etapas: a de construção e uma final só com o que roda", () => {
    expect(stages).toHaveLength(2);
    expect(lines(stages[0]!)).toContain("RUN pnpm install --frozen-lockfile");
    expect(lines(stages[0]!)).toContain("RUN pnpm build");
    expect(lines(final).filter((line) => line.startsWith("COPY"))).toEqual(["COPY --from=build /app/dist ./dist", "COPY --from=build /app/supabase/migrations ./supabase/migrations"]);
  });

  it("a etapa final não instala nada, não copia o contexto, não tem segredo e não roda como administrador", () => {
    const text = lines(final).join("\n");
    expect(text).not.toMatch(/\bRUN\b/);
    expect(text).not.toMatch(/COPY\s+(?!--from)/);
    expect(text).not.toMatch(/\bADD\b/);
    expect(text).toMatch(/^USER node$/m);
    expect(text).toMatch(/^ENV NODE_ENV=production$/m);
    for (const env of lines(dockerfile).filter((line) => /^(ENV|ARG)\b/.test(line))) expect(env, env).not.toMatch(/KEY|SECRET|TOKEN|PASSWORD|DATABASE_URL|VAULT/i);
    expect(lines(final).at(-1)).toBe('CMD ["node", "dist/api.js"]');
  });

  it("as duas etapas partem da mesma versão do Node que o CI usa", () => {
    const versions = [...dockerfile.matchAll(/^FROM node:(\d+)/gm)].map((m) => m[1]);
    expect(new Set(versions)).toEqual(new Set(["22"]));
    expect(read(".github/workflows/ci.yml")).toMatch(/node-version: 22/);
  });

  it("web e worker saem da mesma imagem, cada um com o seu comando, e o worker não precisa de porta nem de segredo da API", () => {
    const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    expect(pkg.scripts["start:web"]).toBe("node dist/api.js");
    expect(pkg.scripts["start:worker"]).toBe("node dist/worker.js");
    const build = read("scripts/build.mjs");
    for (const entry of ['api: "apps/api/src/server.ts"', 'worker: "apps/worker/src/main.ts"', 'migrate: "packages/db/src/cli/migrate.ts"', 'preflight: "apps/api/src/preflight-cli.ts"', 'seed: "packages/db/src/cli/seed.ts"']) expect(build).toContain(entry);
    expect(dockerfile).toContain('Worker: comando "node dist/worker.js"');
  });
});

describe("G43 · contexto de construção (.dockerignore)", () => {
  const ignored = new Set(lines(read(".dockerignore")));
  it.each(["referencia", "node_modules", "tests", "docs", ".env*", ".pgdata", ".tmp", "*.dump", "*.sql.gz", "green.sql", "carga.json", "ensaio.json", "Green_Proxima_Fase", ".git", "progresso", "test-results"])(
    "não leva %s para a imagem",
    (item) => expect(ignored.has(item), item).toBe(true),
  );

  it("o que a construção precisa não está ignorado", () => {
    for (const needed of ["apps", "packages", "scripts", "supabase", "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"]) expect(ignored.has(needed), needed).toBe(false);
  });
});
