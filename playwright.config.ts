import { defineConfig } from "@playwright/test";
import { E2E } from "./tests/e2e/env";

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "*.spec.ts",
  globalSetup: "tests/e2e/global-setup.ts",
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  outputDir: "test-results",
  use: { baseURL: `http://127.0.0.1:${E2E.port}`, locale: "pt-BR", timezoneId: "America/Sao_Paulo", screenshot: "only-on-failure", trace: "retain-on-failure" },
  // As duas dimensões exigidas pelo PLANO.md.
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
    { name: "mobile", use: { viewport: { width: 390, height: 844 }, hasTouch: true } },
  ],
});
