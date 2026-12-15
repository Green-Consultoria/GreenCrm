/**
 * Baixa a fonte Bricolage Grotesque (licença OFL 1.1) para apps/web/public/fonts, de onde a tela a serve.
 * Os arquivos não ficam no Git (são de terceiros); este script os traz e confere o hash de cada um.
 * Sem rede ou com hash diferente, o build segue e a tela usa a fonte do sistema.
 *
 * Uso: pnpm fontes
 */
/* global fetch, AbortSignal, Buffer */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const pasta = join(dirname(fileURLToPath(import.meta.url)), "..", "apps", "web", "public", "fonts");
const BASE = "https://fonts.gstatic.com/s/bricolagegrotesque/v10/";
const arquivos = [
  { nome: "bricolage-grotesque-latin.woff2", url: `${BASE}3y996as8bTXq_nANBjzKo3IeZx8z6up5L-iNGQ.woff2`, sha256: "a756882d8a7802ebd4663b4544a62ebedafc7227c1c159ab95eea61393af3f8e" },
  { nome: "bricolage-grotesque-latin-ext.woff2", url: `${BASE}3y996as8bTXq_nANBjzKo3IeZx8z6up5L-aNGe6N.woff2`, sha256: "e1a04c169c022f63ad24fc1b6fbd932dee1ded62ac08734eeb1d5d51afee38dd" },
  { nome: "OFL.txt", url: "https://raw.githubusercontent.com/google/fonts/main/ofl/bricolagegrotesque/OFL.txt", sha256: null },
];

mkdirSync(pasta, { recursive: true });
let faltou = false;
for (const arquivo of arquivos) {
  const destino = join(pasta, arquivo.nome);
  const confere = (bytes) => !arquivo.sha256 || createHash("sha256").update(bytes).digest("hex") === arquivo.sha256;
  if (existsSync(destino) && confere(readFileSync(destino))) continue;
  try {
    const resposta = await fetch(arquivo.url, { signal: AbortSignal.timeout(30_000) });
    if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`);
    const bytes = Buffer.from(await resposta.arrayBuffer());
    if (!confere(bytes)) throw new Error("o hash do arquivo baixado não confere");
    writeFileSync(destino, bytes);
    console.log(`fonte: ${arquivo.nome} baixado`);
  } catch (erro) {
    rmSync(destino, { force: true });
    faltou = true;
    console.warn(`fonte: não foi possível obter ${arquivo.nome} (${erro.message}); a tela usará a fonte do sistema`);
  }
}
if (!faltou) console.log("fonte: Bricolage Grotesque pronta em apps/web/public/fonts");
