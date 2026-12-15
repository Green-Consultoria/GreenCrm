/**
 * Compara as migrações desta versão com as da versão publicada: pnpm migracoes:compat [--base <ref do Git>]
 *
 * Sem `--base`, usa a variável GREEN_BASE_REF e, na falta dela, `origin/main`. Se a referência não existir, ou não tiver
 * a pasta supabase/migrations, todas as migrações contam como novas (primeira versão). Sai com 1 se houver erro.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { checkMigrations, failures, type MigrationFile } from "../packages/db/src/migration-guard";

const argIndex = process.argv.indexOf("--base");
const explicit = (argIndex > 0 ? process.argv[argIndex + 1] : undefined) ?? process.env.GREEN_BASE_REF;
const ref = explicit ?? "origin/main";
const dir = "supabase/migrations";

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const head: MigrationFile[] = readdirSync(dir)
  .filter((name) => !name.startsWith("."))
  .sort()
  .map((name) => ({ name, sql: readFileSync(join(dir, name), "utf8") }));

let base: MigrationFile[] = [];
let baseNote = `versão publicada: ${ref}`;
try {
  git("rev-parse", "--verify", `${ref}^{commit}`);
  base = git("ls-tree", "--name-only", ref, `${dir}/`)
    .split("\n")
    .filter(Boolean)
    .map((path) => ({ name: path.slice(dir.length + 1), sql: git("show", `${ref}:${path}`) }));
  if (!base.length) baseNote += " (sem migrações: tudo é novo)";
} catch {
  // Referência pedida e ausente (clone raso no CI, por exemplo) não pode virar aprovação: nada seria comparado.
  if (explicit) {
    console.error(`ERRO a referência ${ref} não existe neste clone: sem ela nada é comparado. No CI, busque o histórico (fetch-depth: 0).`);
    process.exit(2);
  }
  baseNote = `referência ${ref} não encontrada: todas as migrações contam como novas`;
}

const problems = checkMigrations(base, head);
console.log(`Migrações: ${head.length} nesta versão; ${base.length} na ${baseNote.startsWith("versão") ? "versão publicada" : "base"} (${baseNote}).`);
for (const problem of problems) console.log(`${problem.level === "erro" ? "ERRO " : "aviso"} [${problem.rule}] ${problem.file}: ${problem.message}`);
const errors = failures(problems);
console.log(errors.length ? `\n${errors.length} problema(s) bloqueiam a versão.` : "\nMigrações compatíveis com a versão publicada.");
process.exitCode = errors.length ? 1 : 0;
