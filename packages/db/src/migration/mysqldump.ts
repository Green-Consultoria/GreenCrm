/**
 * Leitor de exportação MySQL (mysqldump ou phpMyAdmin). O arquivo é tratado como dado: somente
 * CREATE TABLE (ordem das colunas) e INSERT são interpretados. Nenhum SQL do arquivo é executado.
 */
export type Value = string | null;
export interface DumpTable {
  columns: string[];
  rows: Value[][];
}

const ESCAPES: Record<string, string> = { "0": "\0", b: "\b", n: "\n", r: "\r", t: "\t", Z: "\x1a" };

export function parseDump(sql: string, wanted: (table: string) => boolean = () => true): Map<string, DumpTable> {
  const tables = new Map<string, DumpTable>();
  const declared = new Map<string, string[]>();
  let i = 0;
  const end = sql.length;

  const fail = (message: string): never => {
    const line = sql.slice(0, i).split("\n").length;
    throw new Error(`Exportação inválida na linha ${line}: ${message}.`);
  };

  const skipBlank = () => {
    for (;;) {
      while (i < end && /\s/.test(sql[i]!)) i++;
      if (sql.startsWith("--", i) || sql[i] === "#") {
        const next = sql.indexOf("\n", i);
        i = next < 0 ? end : next + 1;
      } else if (sql.startsWith("/*", i)) {
        const next = sql.indexOf("*/", i + 2);
        i = next < 0 ? end : next + 2;
      } else return;
    }
  };

  const quoted = (quote: string): string => {
    i++;
    let out = "";
    let from = i;
    while (i < end) {
      const c = sql[i]!;
      if (c === "\\" && quote !== "`") {
        const next = sql[i + 1] ?? "";
        out += sql.slice(from, i) + (next === "%" || next === "_" ? `\\${next}` : (ESCAPES[next] ?? next));
        i += 2;
        from = i;
      } else if (c === quote) {
        if (sql[i + 1] === quote) {
          out += sql.slice(from, i + 1);
          i += 2;
          from = i;
        } else {
          out += sql.slice(from, i);
          i++;
          return out;
        }
      } else i++;
    }
    return fail("texto sem fechamento");
  };

  /** Avança até o ";" que encerra o comando, respeitando textos e comentários. */
  const skipStatement = () => {
    while (i < end) {
      const c = sql[i]!;
      if (c === "'" || c === '"' || c === "`") quoted(c);
      else if (sql.startsWith("/*", i) || sql.startsWith("-- ", i) || c === "#") skipBlank();
      else {
        i++;
        if (c === ";") return;
      }
    }
  };

  const match = (pattern: RegExp): RegExpExecArray | null => {
    pattern.lastIndex = i;
    const found = pattern.exec(sql);
    if (found) i = pattern.lastIndex;
    return found;
  };

  const tableName = (): string => {
    skipBlank();
    // Aceita `banco`.`tabela` e usa só a tabela.
    let name = "";
    do {
      name = sql[i] === "`" ? quoted("`") : (match(/[A-Za-z0-9_$]+/y)?.[0] ?? fail("nome de tabela ausente"));
    } while (match(/\s*\.\s*/y));
    return name;
  };

  const value = (): Value => {
    skipBlank();
    const c = sql[i];
    if (c === "'" || c === '"') return quoted(c);
    if (match(/NULL/iy)) return null;
    const hex = match(/0x([0-9a-f]*)/iy);
    if (hex) return Buffer.from(hex[1]!, "hex").toString("utf8");
    const bit = match(/b'([01]+)'/iy);
    if (bit) return String(parseInt(bit[1]!, 2));
    if (match(/_[a-z0-9]+\s*/iy)) return value();
    return match(/-?\d+(\.\d+)?(e[+-]?\d+)?/iy)?.[0] ?? fail("valor não reconhecido");
  };

  const expect = (char: string) => {
    skipBlank();
    if (sql[i] !== char) fail(`esperado "${char}"`);
    i++;
  };

  const list = <T>(item: () => T): T[] => {
    expect("(");
    const items: T[] = [];
    for (;;) {
      items.push(item());
      skipBlank();
      if (sql[i] !== ",") break;
      i++;
    }
    expect(")");
    return items;
  };

  while (i < end) {
    skipBlank();
    if (i >= end) break;

    if (match(/DELIMITER[ \t]+(?!;\s)\S+/iy)) {
      // Corpo de gatilhos e rotinas não é dado.
      const next = /^DELIMITER[ \t]+;[ \t]*$/im.exec(sql.slice(i));
      i = next ? i + next.index + next[0].length : end;
      continue;
    }

    if (match(/CREATE\s+TABLE\s+(IF\s+NOT\s+EXISTS\s+)?/iy)) {
      const name = tableName();
      const start = i;
      skipStatement();
      declared.set(name, [...sql.slice(start, i).matchAll(/^\s*`((?:[^`]|``)+)`\s/gm)].map((m) => m[1]!));
      continue;
    }

    if (match(/(INSERT(\s+IGNORE)?|REPLACE)\s+INTO\s+/iy)) {
      const name = tableName();
      if (!wanted(name)) {
        skipStatement();
        continue;
      }
      skipBlank();
      const explicit = sql[i] === "(" ? list(() => (skipBlank(), sql[i] === "`" ? quoted("`") : (match(/[A-Za-z0-9_$]+/y)?.[0] ?? fail("coluna ausente")))) : null;
      skipBlank();
      if (!match(/VALUES/iy)) fail("INSERT sem VALUES");
      const columns = explicit ?? declared.get(name) ?? fail(`INSERT em ${name} sem lista de colunas e sem CREATE TABLE anterior`);

      let table = tables.get(name);
      if (!table) tables.set(name, (table = { columns: [...columns], rows: [] }));
      for (const column of columns) {
        if (!table.columns.includes(column)) {
          table.columns.push(column);
          for (const row of table.rows) row.push(null);
        }
      }
      const positions = columns.map((c) => table.columns.indexOf(c));

      for (;;) {
        const values = list(value);
        if (values.length !== columns.length) fail(`${name}: ${values.length} valores para ${columns.length} colunas`);
        const row: Value[] = new Array(table.columns.length).fill(null);
        positions.forEach((position, n) => (row[position] = values[n]!));
        table.rows.push(row);
        skipBlank();
        if (sql[i] !== ",") break;
        i++;
      }
      skipStatement();
      continue;
    }

    skipStatement();
  }

  // Tabelas declaradas e vazias também contam como presentes.
  for (const [name, columns] of declared) if (wanted(name) && !tables.has(name)) tables.set(name, { columns, rows: [] });
  return tables;
}
