// Empacota os processos Node em dist/. O front-end já foi gerado em dist/web pelo Vite.
import { existsSync } from "node:fs";
import { build } from "esbuild";

const entries = {
  api: "apps/api/src/server.ts",
  worker: "apps/worker/src/main.ts",
  migrate: "packages/db/src/cli/migrate.ts",
  seed: "packages/db/src/cli/seed.ts",
  "create-user": "packages/db/src/cli/create-user.ts",
  "rotate-vault": "packages/db/src/cli/rotate-vault.ts",
  "import-legacy": "packages/db/src/cli/import-legacy.ts",
  "link-user": "packages/db/src/cli/link-user.ts",
  preflight: "apps/api/src/preflight-cli.ts",
};

await build({
  entryPoints: Object.fromEntries(Object.entries(entries).filter(([, path]) => existsSync(path))),
  outdir: "dist",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: true,
  external: ["pg-native"],
  // Dependências CommonJS empacotadas em ESM precisam de require.
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  logLevel: "info",
});
