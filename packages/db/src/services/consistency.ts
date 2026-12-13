/**
 * Conferência dos dados já gravados, só leitura. Serve sobretudo depois da carga do banco antigo, que traz
 * os efeitos dos erros corrigidos no sistema novo (D-007, D-008). Nada é alterado: quem decide é a pessoa.
 */
import type { Db } from "../db";
import { OPEN } from "./commission-sql";

export interface Inconsistency {
  name: string;
  count: number;
  /** Até 20 identificadores para localizar os casos. */
  ids: number[];
}

/** Referências que o esquema, como o sistema antigo, não amarra com chave estrangeira. */
const REFERENCES: [table: string, column: string, parent: string][] = [
  ["leads", "status_id", "lead_statuses"], ["leads", "source_id", "sources"], ["leads", "current_operator_id", "operators"], ["leads", "owner_id", "profiles"],
  ["sales", "lead_id", "leads"], ["sales", "operator_id", "operators"], ["sales", "plan_id", "plans"], ["sales", "quote_id", "quotes"],
  ["sales", "commission_grade_id", "commission_grades"], ["sales", "consultant_id", "profiles"],
  ["tasks", "lead_id", "leads"], ["tasks", "client_id", "clients"], ["tasks", "sale_id", "sales"], ["tasks", "responsible_id", "profiles"],
  ["quotes", "client_id", "clients"], ["quote_options", "operator_id", "operators"], ["quote_options", "plan_id", "plans"], ["plans", "operator_id", "operators"],
  ["commission_rules", "operator_id", "operators"], ["commission_rules", "plan_id", "plans"], ["password_vault", "owner_user_id", "profiles"],
];

const FINANCIAL: [name: string, sql: string][] = [
  [
    "vendas com parcela repetida (o previsto conta em dobro)",
    `select sale_id as id from green.commission_installments
      where not deleted and status not in ('Cancelado','Estornado') and commission_type in ('comissao','bonus')
      group by sale_id, commission_type, installment_no having count(*) > 1`,
  ],
  [
    "vendas canceladas ou estornadas com parcela ainda a vencer",
    `select distinct i.sale_id as id from green.commission_installments i join green.sales s on s.id = i.sale_id
      where not i.deleted and not s.deleted and s.status in ('Cancelada','Estornada') and ${OPEN}
        and i.due_date >= current_date and i.commission_type <> 'estorno' and i.expected_amount >= 0`,
  ],
  [
    "parcelas cuja situação não combina com o valor recebido",
    `select id from green.commission_installments
      where not deleted and ((status in ('Previsto','A receber') and received_amount > 0)
         or (status = 'Recebido' and received_amount < expected_amount - 0.01)
         or (status = 'Parcial' and received_amount <= 0))`,
  ],
];

export async function consistency(db: Db): Promise<Inconsistency[]> {
  const queries: [string, string][] = [
    ...FINANCIAL,
    ...REFERENCES.map(([table, column, parent]): [string, string] => [
      `${table}.${column} aponta para registro que não existe`,
      `select c.id from green.${table} c where c.${column} > 0 and not exists (select 1 from green.${parent} p where p.id = c.${column})`,
    ]),
  ];
  const found: Inconsistency[] = [];
  for (const [name, sql] of queries) {
    const rows = await db.query<{ id: number }>(`select id from (${sql}) found order by id`);
    if (rows.length) found.push({ name, count: rows.length, ids: rows.slice(0, 20).map((r) => Number(r.id)) });
  }
  return found;
}
