import { execSync, spawn } from "node:child_process";

export default async function globalSetup() {
  execSync("node scripts/baixar-fonte.mjs", { stdio: "inherit" });
  if (!process.env.E2E_SEM_BUILD) execSync("npx vite build apps/web", { stdio: "inherit" });
  const child = spawn(process.execPath, ["--import", "tsx", "tests/e2e/server.ts"], { stdio: ["pipe", "pipe", "inherit"] });
  await new Promise<void>((ready, fail) => {
    const timer = setTimeout(() => fail(new Error("Servidor de testes não respondeu em 120s.")), 120_000);
    child.stdout.on("data", (chunk) => {
      if (String(chunk).includes("E2E-READY")) {
        clearTimeout(timer);
        ready();
      }
    });
    child.once("exit", (code) => fail(new Error(`Servidor de testes encerrou com código ${code}.`)));
  });

  return async () => {
    const exited = new Promise<void>((done) => child.once("exit", () => done()));
    child.stdin.end();
    await Promise.race([exited, new Promise((r) => setTimeout(r, 30_000))]);
    if (child.exitCode === null) child.kill();
  };
}
