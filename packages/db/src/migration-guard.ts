/**
 * Regras que uma versão nova precisa cumprir para que o banco de quem já está no ar possa receber as migrações (G43).
 * Funções puras sobre texto: o CI as aplica comparando a pasta de migrações da versão nova com a da versão publicada.
 *
 * O que protege: migração já aplicada não pode mudar nem sumir (o `migrate` recusaria, mas só depois do deploy); migração
 * nova entra no fim da fila; nada que o código da versão anterior (que continua no ar durante a troca e na reversão) não
 * aguente: apagar ou renomear coluna, tabela ou função, mudar tipo, tornar coluna obrigatória, esvaziar tabela.
 * Quem precisar de uma mudança assim a declara no próprio arquivo, com motivo, e a revisão a vê.
 */
import { createHash } from "node:crypto";

export interface MigrationFile {
  name: string;
  sql: string;
}

export interface MigrationProblem {
  /** "erro" bloqueia a versão; "aviso" pede atenção na revisão. */
  level: "erro" | "aviso";
  rule: "nome" | "sequencia" | "imutavel" | "ordem" | "incompativel" | "transacao" | "privilegio";
  file: string;
  message: string;
}

const NAME = /^(\d{4})_[a-z0-9_]+\.sql$/;
/** A declaração que torna uma mudança incompatível aceitável: precisa de um motivo escrito. */
const APPROVAL = /^[ \t]*--[ \t]*release:[ \t]*incompativel-aprovada[ \t]*:[ \t]*(\S.{9,})$/im;

/** Mesma normalização do `migrate`: o que vale é o texto com quebra de linha LF. */
export const normalize = (sql: string) => sql.replace(/\r\n/g, "\n");
export const checksum = (sql: string) => createHash("sha256").update(normalize(sql)).digest("hex");

/** O SQL que de fato executa na migração: sem comentários, textos e corpos de função (só os blocos `do`). */
export function executable(sql: string): string {
  let text = normalize(sql);
  text = text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
  // Corpo entre $$…$$ só executa agora se for um bloco `do`; corpo de função só roda quando alguém a chamar.
  text = text.replace(/(\bdo\s+)?(\$[a-z_]*\$)([\s\S]*?)\2/gi, (_all, isDo: string | undefined, _tag: string, body: string) => (isDo ? ` ${body} ` : " "));
  text = text.replace(/'(?:[^']|'')*'/g, "''");
  return text.toLowerCase();
}

const INCOMPATIBLE: [RegExp, string][] = [
  [/\bdrop\s+(?:table|column|schema|type|view|materialized\s+view|function|role)\b/, "apaga objeto que o código anterior pode usar"],
  [/\btruncate\b/, "esvazia tabela"],
  [/\balter\s+(?:table|type|view)\b[^;]*\brename\b/, "renomeia objeto que o código anterior conhece pelo nome"],
  [/\balter\s+column\s+\S+\s+(?:set\s+data\s+)?type\b/, "muda o tipo de uma coluna existente"],
  [/\bset\s+not\s+null\b/, "torna obrigatória uma coluna que o código anterior pode deixar em branco"],
  [/\bdelete\s+from\b(?![^;]*\bwhere\b)/, "apaga todas as linhas de uma tabela"],
];

export function checkMigrations(base: MigrationFile[], head: MigrationFile[]): MigrationProblem[] {
  const problems: MigrationProblem[] = [];
  const add = (level: MigrationProblem["level"], rule: MigrationProblem["rule"], file: string, message: string) => problems.push({ level, rule, file, message });

  const numbers = new Map<number, string[]>();
  for (const file of head) {
    const match = NAME.exec(file.name);
    if (!match) {
      add("erro", "nome", file.name, "o nome precisa ser NNNN_descricao_em_minusculas.sql");
      continue;
    }
    const number = Number(match[1]);
    numbers.set(number, [...(numbers.get(number) ?? []), file.name]);
  }
  for (const [number, names] of numbers) if (names.length > 1) add("erro", "sequencia", names.join(", "), `o número ${String(number).padStart(4, "0")} está repetido`);
  const sorted = [...numbers.keys()].sort((a, b) => a - b);
  sorted.forEach((number, index) => {
    if (number !== index + 1) {
      add("erro", "sequencia", numbers.get(number)![0]!, `faltou a migração ${String(index + 1).padStart(4, "0")} antes desta`);
      sorted.length = index + 1;
    }
  });

  const published = new Map(base.map((file) => [file.name, file]));
  const current = new Map(head.map((file) => [file.name, file]));
  for (const [name, file] of published) {
    const now = current.get(name);
    if (!now) add("erro", "imutavel", name, "migração da versão publicada foi removida ou renomeada");
    else if (checksum(now.sql) !== checksum(file.sql)) add("erro", "imutavel", name, "migração da versão publicada foi alterada: acrescente uma migração nova em vez de editar esta");
  }

  const lastPublished = Math.max(0, ...base.map((file) => Number(NAME.exec(file.name)?.[1] ?? 0)));
  for (const file of head.filter((item) => !published.has(item.name))) {
    const number = Number(NAME.exec(file.name)?.[1] ?? 0);
    if (number && number <= lastPublished) add("erro", "ordem", file.name, `entra antes de uma migração já publicada (a última é ${String(lastPublished).padStart(4, "0")})`);

    const code = executable(file.sql);
    if (/^\s*(?:begin|commit|rollback|start\s+transaction)\s*;/m.test(code)) add("erro", "transacao", file.name, "o migrate já abre e fecha a transação; retire begin/commit");
    if (/\bcreate\s+(?:unique\s+)?index\s+concurrently\b/.test(code)) add("erro", "transacao", file.name, "create index concurrently não roda dentro de transação");

    const approval = APPROVAL.exec(normalize(file.sql));
    for (const [pattern, why] of INCOMPATIBLE) {
      if (!pattern.test(code)) continue;
      if (approval) add("aviso", "incompativel", file.name, `${why}; aprovada no próprio arquivo: «${approval[1]!.trim()}»`);
      else add("erro", "incompativel", file.name, `${why}. Se for mesmo necessário, declare no arquivo: -- release: incompativel-aprovada: <motivo>`);
    }
    if (/\brevoke\b/.test(code)) add("aviso", "privilegio", file.name, "retira privilégio: confira se o código da versão anterior não o usa (ele segue no ar durante a troca)");
  }
  return problems;
}

export const failures = (problems: MigrationProblem[]) => problems.filter((problem) => problem.level === "erro");
