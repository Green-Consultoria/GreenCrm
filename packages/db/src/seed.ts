import { asciiKey, distributeMultiplier, normalizeOperator } from "@green/domain";
import type { Db } from "./db";
import { IMPORTED_SETTING } from "./migration/legacy";
import { GRADE_SEED } from "./seed-grades";

// Porte de seeds.sql + seed_commission_grades.php + green_meta_leads_ensure_source.
// Idempotente e NÃO destrutivo: ao contrário do legado, nunca exclui nem sobrescreve cadastros (D-001).

const STATUSES: [string, number, boolean, boolean, boolean][] = [
  ["Novo", 1, false, false, false],
  ["Primeiro contato", 2, false, false, false],
  ["Em atendimento", 3, false, false, false],
  ["Qualificado", 4, false, false, false],
  ["Aguardando documentos", 5, false, false, false],
  ["Aguardando estudo/cotação", 6, false, false, false],
  ["Cotação enviada", 7, false, false, false],
  ["Cliente analisando", 8, false, false, false],
  ["Negociação", 9, false, false, false],
  ["Vendido", 10, true, true, false],
  ["Perdido", 11, true, false, true],
  ["Implantação pendente", 12, false, false, false],
  ["Implantado", 13, false, false, false],
];

const SOURCES: [number, string][] = [[1, "Manual"], [2, "Excel legado"], [3, "WhatsApp"], [4, "Indicação"], [5, "Meta Ads"], [6, "Site"], [7, "Outro"]];

const OPERATORS: [number, string, string, string][] = [
  [1, "AMIL", "AMIL", "AML"],
  [2, "PORTO SEGURO", "PORTO SEGURO", "PORTO,PORTOSEG"],
  [3, "BRADESCO", "BRADESCO", ""],
  [4, "ALICE", "ALICE", ""],
  [5, "SULAMÉRICA", "SULAMERICA", "SUL AMERICA,SULAMERICA,SULAMÉRICA"],
  [6, "MEDSENIOR PF", "MEDSENIOR PF", ""],
];

const PLANS: [number, string][] = [
  [1, "S750"], [1, "BRONZE SP"], [1, "PRATA"], [2, "PORTOMED"], [2, "P320"], [2, "PRATA PRO"], [3, "EFETIVO PLUS"], [3, "NACIONAL III"],
  [4, "SUPER CONFORTO"], [4, "EQUILIBRIO / CONFORTO / SUPER CONFORTO"], [5, "ESPECIAL 100"], [5, "ESPECIAL VITAL"], [6, "BLACK"],
];

async function syncSequence(db: Db, table: string) {
  await db.query(`select setval(pg_get_serial_sequence('green.${table}','id'), greatest((select coalesce(max(id),0) from green.${table}), 1))`);
}

export async function seed(database: Db): Promise<void> {
  await database.tx(async (db) => {
    await db.query("select pg_advisory_xact_lock(hashtext('green:seed'))");
    // Depois da migração do legado os cadastros são os que vieram de lá.
    if (await db.one("select 1 from green.settings where setting_name=$1", [IMPORTED_SETTING])) return;

    for (const [title, sort, isFinal, isWon, isLost] of STATUSES) {
      await db.exec(
        "insert into green.lead_statuses (title, sort, is_final, is_won, is_lost) values ($1,$2,$3,$4,$5) on conflict do nothing",
        [title, sort, isFinal, isWon, isLost],
      );
    }
    for (const [id, title] of SOURCES) {
      await db.exec("insert into green.sources (id, title) values ($1,$2) on conflict do nothing", [id, title]);
    }
    await syncSequence(db, "sources");
    await db.exec("insert into green.sources (title) values ('Facebook Lead Ads') on conflict do nothing");

    for (const [id, name, normalized, aliases] of OPERATORS) {
      await db.exec("insert into green.operators (id, name, normalized_name, aliases) values ($1,$2,$3,$4) on conflict do nothing", [id, name, normalized, aliases]);
    }
    await syncSequence(db, "operators");

    for (const [operatorId, name] of PLANS) {
      // Só semeia o plano quando a operadora do id esperado existe (base migrada pode divergir).
      await db.exec(
        `insert into green.plans (operator_id, name, normalized_name)
         select id, $2::text, $2::text from green.operators where id=$1 on conflict do nothing`,
        [operatorId, name],
      );
    }

    for (const entry of GRADE_SEED) {
      const grade = await db.one("select id from green.commission_grades where name=$1 and not deleted limit 1", [entry.grade.name]);
      const gradeId = grade?.id ?? (await db.insert("commission_grades", { ...entry.grade, status: "Ativa" }));

      const version = await db.one("select id from green.commission_grade_versions where grade_id=$1 and version_name=$2 and not deleted limit 1", [gradeId, entry.version.version_name]);
      const versionId = version?.id ?? (await db.insert("commission_grade_versions", { grade_id: gradeId, ...entry.version, status: "Ativa" }));

      for (const [operator, productName, productType, livesRange, total] of entry.rules) {
        let operatorId: number | null = null;
        let operatorText: string | null = null;
        if (operator !== "") {
          const row = await db.one("select id from green.operators where normalized_name=$1 and not deleted limit 1", [asciiKey(normalizeOperator(operator))]);
          if (row) operatorId = row.id;
          else operatorText = operator;
        }
        const exists = await db.one(
          `select id from green.commission_rules where grade_version_id=$1 and not deleted and product_name=$2
             and operator_id is not distinct from $3 and ($3::int is not null or operator_name_text is not distinct from $4) limit 1`,
          [versionId, productName, operatorId, operatorText],
        );
        if (exists) continue;
        const ruleId = await db.insert("commission_rules", {
          grade_id: gradeId, grade_version_id: versionId, operator_id: operatorId, operator_name_text: operatorText,
          product_name: productName, product_type: productType, lives_range_text: livesRange, total_multiplier: total, notes: "revisar", status: "Ativo",
        });
        for (const installment of distributeMultiplier(total)) {
          await db.insert("commission_rule_installments", { rule_id: ruleId, ...installment });
        }
      }
    }
  });
}
