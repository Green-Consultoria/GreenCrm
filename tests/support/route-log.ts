/** Registro opcional das chamadas feitas nos testes, usado por scripts/evidencias.mjs. */
import { appendFileSync } from "node:fs";

export function logRoute(method: string, url: string, status: number, origin: { file?: string; test?: string } = {}) {
  const file = process.env.ROUTE_LOG;
  if (file) appendFileSync(file, `${JSON.stringify({ method, path: url.split("?")[0], status, at: Date.now(), ...origin })}\n`);
}
