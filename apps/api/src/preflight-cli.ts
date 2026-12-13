// pnpm deploy:check (ou node dist/preflight.js no serviço web). WORKER_DATABASE_URL confere também o worker.
import { preflight } from "./preflight";

const checks = await preflight(process.env);
for (const check of checks) console.log(`${check.level.toUpperCase().padEnd(5)} ${check.name}${check.detail ? `: ${check.detail}` : ""}`);
const failures = checks.filter((c) => c.level === "falha").length;
console.log(failures ? `${failures} falha(s): não publique assim.` : "Sem falhas.");
process.exitCode = failures ? 1 : 0;
