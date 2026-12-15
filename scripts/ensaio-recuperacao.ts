/**
 * Ensaio de recuperação (G42), todo local e só com dado sintético: pnpm ensaio:recuperacao
 *
 * Sobe um PostgreSQL descartável, monta a base de duas equipes com três senhas no cofre, tira um backup lógico, restaura
 * num banco novo, compara as 42 tabelas, abre o cofre com a chave certa e com a errada, gira a chave só na cópia e prova
 * que o backup adulterado e o destino que já tem dado são recusados. Não lê variável de conexão do ambiente: nenhum banco
 * de desenvolvimento, homologação ou produção entra aqui. Não substitui o ensaio com o backup do provedor (docs/RECUPERACAO.md).
 */
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { createDatabase, createVaultCipher, migrate, passwords, seed } from "@green/db";
import { seedScenario } from "../tests/support/cenario";
import { startCluster } from "../tests/support/cluster";
import { dumpLogical, fingerprint, restoreLogical } from "../tests/support/recuperacao";

let failures = 0;
const check = (passed: boolean, name: string, detail: unknown = "") => {
  if (!passed) failures++;
  console.log(`${passed ? "OK   " : "FALHA"} ${name}${passed || detail === "" ? "" : `: ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
};
const refuses = async (work: () => Promise<unknown>, fragment: string) => {
  try {
    await work();
    return false;
  } catch (error) {
    return String((error as Error).message).includes(fragment);
  }
};

const work = await mkdtemp(join(tmpdir(), "green-recuperacao-"));
const cluster = await startCluster({ dir: join(work, "pg") });
const admin = new pg.Client({ connectionString: cluster.url() });
const opened: ReturnType<typeof createDatabase>[] = [];
const open = (database: string) => {
  const db = createDatabase({ connectionString: cluster.url(database), max: 2 });
  opened.push(db);
  return db;
};

try {
  await admin.connect();
  const KEY_1 = randomBytes(32).toString("base64");
  const KEY_2 = randomBytes(32).toString("base64");
  const oldKeys = createVaultCipher(`1:${KEY_1}`)!;
  const bothKeys = createVaultCipher(`1:${KEY_1},2:${KEY_2}`)!;
  const onlyNew = createVaultCipher(`2:${KEY_2}`)!;
  const wrongKey = createVaultCipher(`1:${KEY_2}`)!;

  // Origem: base sintética completa.
  await admin.query("create database origem");
  await migrate(cluster.url("origem"));
  const source = open("origem");
  await seed(source);
  const scenario = await seedScenario(source, "senha-sintetica-ensaio");
  const actor = { id: scenario.id.admin!, isAdmin: true };
  const secrets = { "Portal A": "senha-ensaio-a", "Portal B": "senha-ensaio-b" } as Record<string, string>;
  const vault: Record<string, number> = {};
  for (const [title, password] of Object.entries(secrets)) vault[title] = await passwords.savePassword(source, oldKeys, { title, password, visibility_scope: title === "Portal B" ? "team" : "private" }, actor);
  const deleted = await passwords.savePassword(source, oldKeys, { title: "Portal C", password: "senha-ensaio-c", visibility_scope: "private" }, actor);
  await passwords.deletePassword(source, actor, deleted);
  const before = await fingerprint(source);
  check(Object.keys(before).length === 43 && before.password_vault!.rows === 3, "origem sintética: 42 tabelas, 3 registros no cofre (1 excluído)");

  // Backup e restauração.
  const backup = join(work, "backup");
  const manifest = await dumpLogical(source, backup);
  const total = Object.values(manifest.tables).reduce((sum, entry) => sum + entry.rows, 0);
  check(Object.keys(manifest.tables).length === 42 && total > 0, `backup lógico: 42 arquivos, ${total} linhas, hashes no manifesto`);

  await admin.query("create database copia");
  await migrate(cluster.url("copia"));
  const copy = open("copia");
  const restored = await restoreLogical(copy, backup);
  check(restored.tables === 42 && restored.rows === total, "restauração num banco novo e migrado", restored);
  const after = await fingerprint(copy);
  const different = Object.keys(before).filter((name) => JSON.stringify(before[name]) !== JSON.stringify(after[name]));
  check(different.length === 0, "as 42 tabelas e as migrações voltaram iguais (linhas e conteúdo)", different.join(", "));
  const nextId = await copy.insert("sources", { title: "Depois da restauração" });
  const maxSource = (await source.one("select max(id)::int as id from green.sources"))!.id as number;
  check(nextId > maxSource, "a sequência segue depois do maior ID restaurado", { nextId, maxSource });

  // Cofre: chave certa, errada e rotação só na cópia.
  const reveal = (cipher: typeof oldKeys, id: number) => passwords.revealPassword(copy, cipher, actor, id).then((plain) => plain, () => null);
  check((await reveal(oldKeys, vault["Portal A"]!)) === secrets["Portal A"] && (await reveal(oldKeys, vault["Portal B"]!)) === secrets["Portal B"], "cofre restaurado abre com a chave certa");
  check((await reveal(wrongKey, vault["Portal A"]!)) === null, "outra chave com o mesmo número de versão não abre");
  const mixed = await copy.one("select count(*)::int as n from green.password_vault where encrypted_password like 'gv1:1:%'");
  check(mixed!.n === 3, "antes da rotação todas as senhas estão na versão 1 da chave");

  const rotation = await passwords.rotateVault(copy, bothKeys);
  check(rotation.total === 3 && rotation.rotated === 3 && rotation.unreadable === 0, "rotação na cópia: 3 senhas recifradas para a versão 2", rotation);
  const again = await passwords.rotateVault(copy, bothKeys);
  check(again.rotated === 0 && again.current === 3, "repetir a rotação não muda nada", again);
  check((await reveal(onlyNew, vault["Portal A"]!)) === secrets["Portal A"], "só a chave nova abre o cofre depois da rotação");
  check((await reveal(oldKeys, vault["Portal A"]!)) === null, "a chave antiga sozinha deixa de abrir (pode sair do ambiente)");
  const untouched = await fingerprint(source);
  check(JSON.stringify(untouched) === JSON.stringify(before), "a origem não mudou em nenhum momento");

  // Recusas.
  const tamperedDir = join(work, "adulterado");
  await dumpLogical(source, tamperedDir);
  const file = join(tamperedDir, "profiles.ndjson");
  const original = await readFile(file, "utf8");
  const altered = original.replace(/"first_name": "/, '"first_name": "X');
  check(altered !== original, "o arquivo do backup foi de fato alterado para o teste");
  await writeFile(file, altered);
  await admin.query("create database adulterado");
  await migrate(cluster.url("adulterado"));
  const target = open("adulterado");
  check(await refuses(() => restoreLogical(target, tamperedDir), "não confere com o manifesto"), "backup adulterado é recusado antes de gravar qualquer linha");
  check((await target.one("select 1 from green.profiles limit 1")) === null, "o banco de destino continuou vazio depois da recusa");
  check(await refuses(() => restoreLogical(copy, backup), "não está vazio"), "destino que já tem dado é recusado");

  console.log(failures ? `\n${failures} verificação(ões) falharam.` : "\nEnsaio de recuperação concluído: base sintética restaurada, cofre legível com as chaves adequadas e rotação só na cópia.");
} catch (error) {
  failures++;
  console.error("FALHA ensaio interrompido:", error);
} finally {
  await Promise.all(opened.map((db) => db.close().catch(() => {})));
  await admin.end().catch(() => {});
  await cluster.stop().catch(() => {});
  await rm(work, { recursive: true, force: true }).catch(() => {});
}
process.exitCode = failures ? 1 : 0;
