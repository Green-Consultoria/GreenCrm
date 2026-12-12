import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { createDatabase } from "../db";
import { migrateLegacy, type Decisions } from "../migration/legacy";
import { ownerUrl, timeZone, useSsl } from "./env";

// pnpm legacy:import --arquivo export.sql [--ensaio] [--decisoes decisoes.json] [--relatorio relatorio.json]
//                    [--prefixo rise_] [--fuso-sistema UTC] [--fuso-usuario America/Sao_Paulo]
// Chaves só por ambiente: VAULT_KEYS (nova) e LEGACY_ENCRYPTION_KEY (a do sistema antigo).
const { values } = parseArgs({
  options: {
    arquivo: { type: "string" }, ensaio: { type: "boolean", default: false }, decisoes: { type: "string" }, relatorio: { type: "string" },
    prefixo: { type: "string" }, "fuso-sistema": { type: "string" }, "fuso-usuario": { type: "string" },
  },
});
if (!values.arquivo) throw new Error("Informe --arquivo com a exportação MySQL.");
// Caminhos relativos à pasta de onde o comando foi chamado.
const from = (path: string) => resolve(process.env.INIT_CWD ?? process.cwd(), path);

const ALLOWED: Record<keyof Decisions, string> = {
  orfaos: "descartar", registros_invalidos: "descartar", valores_fora_da_lista: "usar_padrao", cofre_sem_chave: "preservar", destino_com_registros_novos: "manter",
};
const decisions: Decisions = values.decisoes ? JSON.parse(await readFile(from(values.decisoes), "utf8")) : {};
for (const [key, value] of Object.entries(decisions)) {
  if (ALLOWED[key as keyof Decisions] !== value) throw new Error(`Decisão desconhecida: ${key}=${String(value)}. Aceitas: ${JSON.stringify(ALLOWED)}`);
}

const db = createDatabase({ connectionString: ownerUrl(), ssl: useSsl(), timeZone: timeZone(), max: 1 });
try {
  const report = await migrateLegacy(db, await readFile(from(values.arquivo), "utf8"), {
    dryRun: values.ensaio, decisions, prefix: values.prefixo,
    legacyKey: process.env.LEGACY_ENCRYPTION_KEY || undefined, vaultKeys: process.env.VAULT_KEYS || undefined,
    systemTimeZone: values["fuso-sistema"], userTimeZone: values["fuso-usuario"],
  });
  if (values.relatorio) await writeFile(from(values.relatorio), JSON.stringify(report, null, 2));

  console.log(`Resultado: ${report.resultado.toUpperCase()} (prefixo "${report.prefixo}"; fusos ${report.fusos.sistema} / ${report.fusos.usuario}, conferir numa amostra)`);
  console.table(report.tabelas);
  console.log(`Usuários importados: ${report.usuarios.importados}. Cofre: ${report.cofre.convertidos} convertidas, ${report.cofre.preservados} preservadas. Fila: ${report.fila.eventos} evento(s), ${report.fila.recolocados_de_processamento} de volta a pendente.`);
  for (const sum of report.somas) console.log(`${sum.confere ? "confere" : "DIFERE "}  ${sum.nome} (${sum.grupos} grupo(s))`);
  for (const warning of report.avisos) console.log(`aviso: ${warning}`);
  for (const blocker of report.bloqueios) console.log(`BLOQUEIO: ${blocker}`);
  if (report.resultado === "bloqueado") process.exitCode = 2;
} finally {
  await db.close();
}
