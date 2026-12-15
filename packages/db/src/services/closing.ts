/**
 * G38 · Fechamento mensal. Só leitura: explica, por competência, venda, operadora e consultor, onde o previsto
 * vigente e o recebido não fecham. Nada é corrigido aqui, nem nos registros migrados: cada ocorrência aponta a
 * operação que o financeiro já tem (baixa, cancelamento, estorno, ajuste) e quem decide é a pessoa.
 *
 * Três regras do dicionário (PLANO §7) valem em todas as somas:
 * - recebido e previsto nunca se misturam: o caixa do mês (data da baixa) é um bloco à parte;
 * - saldo é o previsto vigente menos o recebido aplicado; o excedente (recebido além do previsto) aparece separado;
 * - o que não tem como ser calculado aparece como indisponível, nunca como zero.
 *
 * Por parcela, as colunas fecham sempre: previsto = aplicado + saldo + encerrada a menos, e recebido = aplicado + excedente.
 */
import { toInt } from "@green/domain";
import { Where, type Db, type Row } from "../db";
import { BusinessError } from "../errors";
import { shownDate, type ListSql } from "../paging";
import { EXPECTED_VALUE, money, OPEN, RECEIVED_VALUE } from "./commission-sql";
import { totals as commissionTotals } from "./commissions";
import { financeWhere } from "./scope";
import type { Viewer } from "../viewer";

type Input = Record<string, unknown>;

/** Mesma chave que a carga do legado grava em `green.settings` ao terminar. */
const IMPORTED_AT = "green_legacy_imported_at";

export const OCCURRENCES = {
  duplicada: "Parcela repetida",
  cancelamento_pendente: "Venda cancelada com saldo em aberto",
  recebido_em_cancelada: "Recebido em venda cancelada",
  recebido_a_mais: "Recebido a mais (excedente)",
  recebido_a_menos: "Encerrada com menos que o previsto",
  parcial: "Baixa parcial",
  vencida: "Vencida sem baixa",
} as const;
export type OccurrenceKind = keyof typeof OCCURRENCES;
const KINDS = Object.keys(OCCURRENCES) as OccurrenceKind[];

export interface Competence {
  month: number;
  year: number;
}

/** Competência pedida: mês e ano obrigatórios e válidos. Sem eles a pessoa precisa escolher, nada é adivinhado. */
export function parseCompetence(filters: Input): Competence {
  const month = toInt(filters.due_month ?? filters.month);
  const year = toInt(filters.due_year ?? filters.year);
  if (!month || month < 1 || month > 12 || !year || year < 2000 || year > 9999) throw new BusinessError("Escolha o mês e o ano do fechamento.", 422);
  return { month, year };
}

const kindOrder = (column: string) => `array_position(array[${KINDS.map((k) => `'${k}'`).join(",")}]::text[], ${column})`;

/**
 * Uma linha por parcela da janela de competências, já com o que cada uma vale em cada coluna.
 * A repetição olha a venda inteira (a cópia pode estar em outra competência), por isso a janela traz todas as
 * parcelas das vendas que têm parcela nela.
 */
function installments(viewer: Viewer, window: { from: Competence; to: Competence }, filters: Input, w: Where): string {
  const index = (c: Competence) => c.year * 12 + c.month;
  const first = w.param(index(window.from));
  const last = w.param(index(window.to));
  const finance = financeWhere(w, viewer);
  const operator = toInt(filters.operator_id);
  const consultant = toInt(filters.consultant_id);
  const slot = `case when i.commission_type='comissao' then 'c' || i.installment_no::text else i.commission_type end`;
  // A que o motor de comissões já considera neutra (cancelada sem valor, ajuste à mão, estorno) nunca é "repetida".
  const eligible = `(i.commission_type in ('comissao','bonus') and i.installment_label is distinct from 'Ajuste manual' and not (i.status='Cancelado' and i.received_amount=0))`;
  const settled = `(i.status in ('Recebido','Divergente','Estornado') or (i.status='Cancelado' and i.received_amount<>0))`;
  const rank = `(case when ${settled} then 0 when i.status='Parcial' then 1 else 2 end)`;
  const partition = `partition by i.sale_id, (case when ${eligible} then ${slot} else 'u' || i.id::text end)`;
  return `
    with imported as (select setting_value::timestamptz as at from green.settings where setting_name='${IMPORTED_AT}'),
    base as (
      select i.id, i.sale_id, i.installment_no, i.commission_type, i.status, i.due_month, i.due_year, i.due_date, i.expected_amount, i.received_amount,
             i.paid_at, i.created_at, i.installment_label,
             s.sale_code, s.status as sale_status, s.operator_id, s.consultant_id, s.client_id,
             ${EXPECTED_VALUE} as v_expected, ${RECEIVED_VALUE} as v_received,
             (${OPEN}) as is_open,
             row_number() over (${partition} order by ${rank}, i.id) as copy_no,
             first_value(i.id) over (${partition} order by ${rank}, i.id) as kept_id,
             i.due_year * 12 + i.due_month as idx
        from green.commission_installments i
        join green.sales s on s.id=i.sale_id and not s.deleted
       where not i.deleted and (${finance})${operator ? ` and s.operator_id=${w.param(operator)}` : ""}${consultant ? ` and s.consultant_id=${w.param(consultant)}` : ""}
         and i.sale_id in (select i2.sale_id from green.commission_installments i2 where not i2.deleted and i2.due_year * 12 + i2.due_month between ${first} and ${last})
    ),
    calc as (
      select b.*,
             case when b.v_received > b.v_expected and b.v_received > 0 then b.v_received - b.v_expected else 0 end as surplus,
             b.sale_status in ('Cancelada','Estornada') as sale_cancelled
        from base b
       where b.idx between ${first} and ${last}
    ),
    parts as (
      select c.*, c.v_received - c.surplus as applied,
             case when c.is_open then c.v_expected - (c.v_received - c.surplus) else 0 end as balance,
             case when c.is_open then 0 else c.v_expected - (c.v_received - c.surplus) end as shortfall
        from calc c
    ),
    typed as (
      select p.*,
             case
               when p.copy_no > 1 then 'duplicada'
               when p.sale_cancelled and p.is_open and p.commission_type <> 'estorno' and p.expected_amount >= 0 then 'cancelamento_pendente'
               when p.sale_cancelled and p.v_received > 0 then 'recebido_em_cancelada'
               when p.surplus > 0 then 'recebido_a_mais'
               when p.shortfall <> 0 then 'recebido_a_menos'
               when p.status = 'Parcial' then 'parcial'
               when p.is_open and p.due_date < current_date and p.balance <> 0 then 'vencida'
             end as kind,
             case when (select at from imported) is not null and p.created_at <= (select at from imported) then 'migrada' else 'green' end as origin
        from parts p
    )`;
}

/** Valor em questão: o que a ocorrência põe em dúvida, conforme o tipo. */
const AT_STAKE = `(case t.kind
  when 'duplicada' then t.v_expected
  when 'recebido_em_cancelada' then t.v_received
  when 'recebido_a_mais' then t.surplus
  when 'recebido_a_menos' then t.shortfall
  else t.balance end)`;

const SUMS = (alias: string) => `
  ${money(`${alias}.v_expected`)} as expected,
  ${money(`${alias}.v_received`)} as received,
  ${money(`${alias}.applied`)} as applied,
  ${money(`${alias}.surplus`)} as surplus,
  ${money(`${alias}.balance`)} as balance,
  ${money(`${alias}.shortfall`)} as shortfall,
  count(*)::int as installments,
  count(${alias}.kind)::int as occurrences`;

const wanted = (filters: Input): OccurrenceKind | null => {
  const kind = String(filters.kind ?? "");
  return (KINDS as string[]).includes(kind) ? (kind as OccurrenceKind) : null;
};

export interface ClosingReport {
  competence: Competence;
  /** Nenhuma parcela na competência: os valores zerados significam "sem dados", não "fechou em zero". */
  empty: boolean;
  /** Soma das parcelas da competência, por tipo de lançamento; a linha "total" é a soma delas. */
  totals: Row;
  by_type: Row[];
  by_operator: Row[];
  by_consultant: Row[];
  /** Esta competência e as cinco anteriores, para ver se o mês destoa. */
  by_competence: Row[];
  occurrences: { kind: OccurrenceKind; label: string; count: number; amount: string; migrated: number }[];
  /** Caixa do mês: o que foi baixado nele, de qualquer competência. Nunca soma com o previsto. */
  cash: Row;
  /** A soma por parcela fecha com a tela de Comissões para o mesmo recorte? */
  reconciliation: { matches: boolean; checks: { label: string; report: string; reference: string; ok: boolean }[] };
}

const previous = (c: Competence, back: number): Competence => {
  const index = c.year * 12 + c.month - 1 - back;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
};

const same2 = (a: unknown, b: unknown) => Math.abs(Number(a) - Number(b)) < 0.005;

/** Quanto do previsto já foi aplicado. Previsto zero (ou negativo) não tem proporção: fica indisponível, e não 0%. */
const withRate = <T extends Row>(row: T): T & { applied_rate: string | null } => ({
  ...row,
  applied_rate: Number(row.expected) > 0 ? ((Number(row.applied) / Number(row.expected)) * 100).toFixed(1) : null,
});

export async function report(db: Db, viewer: Viewer, filters: Input): Promise<ClosingReport> {
  const competence = parseCompetence(filters);
  const run = <T extends Row = Row>(window: { from: Competence; to: Competence }, tail: (w: Where) => string): Promise<T[]> => {
    const w = new Where();
    const head = installments(viewer, window, filters, w);
    return db.query<T>(`${head} ${tail(w)}`, w.params);
  };
  const month = { from: competence, to: competence };
  const index = competence.year * 12 + competence.month;

  const byType = await run(month, () => `select t.commission_type, ${SUMS("t")} from typed t group by t.commission_type order by t.commission_type`);
  const total = (field: string) => byType.reduce((sum, r) => sum + Number(r[field]), 0);
  const totals: Row = withRate(Object.fromEntries(
    ["expected", "received", "applied", "surplus", "balance", "shortfall", "installments", "occurrences"].map((f) => [f, f === "installments" || f === "occurrences" ? total(f) : total(f).toFixed(2)]),
  ));

  const [byOperator, byConsultant, byCompetence, kinds, cash] = await Promise.all([
    run(month, () => `select t.operator_id, coalesce(o.name, 'Sem operadora') as name, ${SUMS("t")} from typed t left join green.operators o on o.id=t.operator_id
                       group by t.operator_id, o.name order by o.name nulls last`),
    run(month, () => `select t.consultant_id, coalesce(nullif(trim(u.first_name || ' ' || u.last_name), ''), 'Sem consultor') as name, ${SUMS("t")} from typed t
                       left join green.profiles u on u.id=t.consultant_id group by t.consultant_id, u.first_name, u.last_name order by 2`),
    run({ from: previous(competence, 5), to: competence }, () => `select t.due_year, t.due_month, ${SUMS("t")} from typed t group by t.due_year, t.due_month order by t.due_year, t.due_month`),
    run(month, () => `select t.kind, count(*)::int as count, ${money(AT_STAKE)} as amount, count(*) filter (where t.origin='migrada')::int as migrated
                       from typed t where t.kind is not null group by t.kind order by ${kindOrder("t.kind")}`),
    cashOfMonth(db, viewer, competence, filters),
  ]);

  const reference = await commissionTotals(db, viewer, { due_month: competence.month, due_year: competence.year, operator_id: filters.operator_id, consultant_id: filters.consultant_id });
  const checks = [
    { label: "Previsto vigente: soma por parcela × tela de Comissões", report: String(totals.expected), reference: String(reference.expected_amount_total) },
    { label: "Recebido: soma por parcela × tela de Comissões", report: String(totals.received), reference: String(reference.received_amount_total) },
    { label: "Previsto = aplicado + saldo + encerrada a menos", report: String(totals.expected), reference: (Number(totals.applied) + Number(totals.balance) + Number(totals.shortfall)).toFixed(2) },
    { label: "Recebido = aplicado + excedente", report: String(totals.received), reference: (Number(totals.applied) + Number(totals.surplus)).toFixed(2) },
  ].map((c) => ({ ...c, ok: same2(c.report, c.reference) }));

  return {
    competence,
    empty: totals.installments === 0,
    totals,
    by_type: byType.map(withRate),
    by_operator: byOperator.map(withRate),
    by_consultant: byConsultant.map(withRate),
    by_competence: byCompetence.map((r) => ({ ...withRate(r), current: r.due_year * 12 + r.due_month === index })),
    occurrences: kinds.map((r) => ({ kind: r.kind as OccurrenceKind, label: OCCURRENCES[r.kind as OccurrenceKind], count: Number(r.count), amount: String(r.amount), migrated: Number(r.migrated) })),
    cash,
    reconciliation: { matches: checks.every((c) => c.ok), checks },
  };
}

/**
 * Caixa do mês: parcelas baixadas no mês, pela data da última baixa. A data guardada é uma só por parcela,
 * por isso uma parcela com mais de uma baixa entra inteira no mês da última (limitação registrada em G38).
 */
async function cashOfMonth(db: Db, viewer: Viewer, competence: Competence, filters: Input): Promise<Row> {
  const w = new Where();
  const finance = financeWhere(w, viewer);
  const start = w.param(`${competence.year}-${String(competence.month).padStart(2, "0")}-01`);
  const operator = toInt(filters.operator_id);
  const consultant = toInt(filters.consultant_id);
  const row = await db.one(
    `select ${money("i.received_amount")} as total,
            ${money("i.received_amount", `i.due_year=${w.param(competence.year)} and i.due_month=${w.param(competence.month)}`)} as this_competence,
            ${money("i.received_amount", `i.due_year * 12 + i.due_month < ${w.param(competence.year * 12 + competence.month)}`)} as earlier_competences,
            count(*)::int as installments
       from green.commission_installments i join green.sales s on s.id=i.sale_id and not s.deleted
      where not i.deleted and i.status <> 'Estornado' and i.received_amount <> 0
        and i.paid_at >= ${start}::date and i.paid_at < (${start}::date + interval '1 month') and (${finance})${operator ? ` and s.operator_id=${w.param(operator)}` : ""}${consultant ? ` and s.consultant_id=${w.param(consultant)}` : ""}`,
    w.params,
  );
  const total = Number(row!.total);
  return { ...row!, later_competences: (total - Number(row!.this_competence) - Number(row!.earlier_competences)).toFixed(2) };
}

// ---- Listas (paginadas, pesquisáveis e exportáveis pelo mesmo caminho das demais) ----

/** Uma linha por venda da competência, com as mesmas colunas do resumo e os tipos de ocorrência que ela tem. */
export function salesList(viewer: Viewer, filters: Input): ListSql {
  const competence = parseCompetence(filters);
  const w = new Where();
  const head = installments(viewer, { from: competence, to: competence }, filters, w);
  const kind = wanted(filters);
  const only = toInt(filters.only_issues);
  return {
    sql: `select * from (${head}
          select t.sale_id, t.sale_code, c.name as client_name, o.name as operator_name, t.operator_id, t.consultant_id,
                 nullif(trim(u.first_name || ' ' || u.last_name), '') as consultant_name, t.sale_status,
                 ${SUMS("t")},
                 string_agg(distinct t.kind, ',' order by t.kind) filter (where t.kind is not null) as kinds
            from typed t
            join green.clients c on c.id=t.client_id
            left join green.operators o on o.id=t.operator_id
            left join green.profiles u on u.id=t.consultant_id
           group by t.sale_id, t.sale_code, c.name, o.name, t.operator_id, t.consultant_id, u.first_name, u.last_name, t.sale_status) s
          where true${kind ? ` and ${w.param(kind)} = any(string_to_array(s.kinds, ','))` : ""}${only ? " and s.occurrences > 0" : ""}`,
    params: w.params,
    order: "x.sale_code, x.sale_id",
    tiebreak: "x.sale_id",
    search: ["x.sale_code", "x.client_name", "x.operator_name", "x.consultant_name", "x.sale_status", "x.expected", "x.received"],
    sorts: {
      sale_code: "x.sale_code", client_name: "green.fold(x.client_name)", operator_name: "green.fold(x.operator_name)", consultant_name: "green.fold(x.consultant_name)",
      expected: "x.expected", received: "x.received", applied: "x.applied", surplus: "x.surplus", balance: "x.balance", shortfall: "x.shortfall", occurrences: "x.occurrences",
    },
  };
}

/** Uma linha por parcela com ocorrência: o que é, quanto está em questão e qual é a parcela mantida quando há repetição. */
export function occurrencesList(viewer: Viewer, filters: Input): ListSql {
  const competence = parseCompetence(filters);
  const w = new Where();
  const head = installments(viewer, { from: competence, to: competence }, filters, w);
  const kind = wanted(filters);
  const sale = toInt(filters.sale_id);
  const origin = String(filters.origin ?? "") === "migrada" ? "migrada" : null;
  return {
    sql: `${head}
          select t.id, t.sale_id, t.sale_code, c.name as client_name, o.name as operator_name, nullif(trim(u.first_name || ' ' || u.last_name), '') as consultant_name,
                 t.sale_status, t.commission_type, t.installment_no, t.due_month, t.due_year, t.due_date, t.status, t.expected_amount, t.received_amount, t.paid_at,
                 t.kind, ${AT_STAKE}::numeric(14,2) as at_stake, t.origin, t.kept_id,
                 (t.is_open and t.due_date < current_date) as overdue
            from typed t
            join green.clients c on c.id=t.client_id
            left join green.operators o on o.id=t.operator_id
            left join green.profiles u on u.id=t.consultant_id
           where t.kind is not null${kind ? ` and t.kind=${w.param(kind)}` : ""}${sale ? ` and t.sale_id=${w.param(sale)}` : ""}${origin ? ` and t.origin=${w.param(origin)}` : ""}`,
    params: w.params,
    order: `${kindOrder("x.kind")}, x.sale_code, x.id`,
    tiebreak: "x.id",
    search: ["x.sale_code", "x.client_name", "x.operator_name", "x.consultant_name", "x.status", "x.kind", "x.expected_amount", "x.received_amount", shownDate("x.due_date")],
    sorts: {
      kind: kindOrder("x.kind"), sale_code: "x.sale_code", client_name: "green.fold(x.client_name)", operator_name: "green.fold(x.operator_name)",
      consultant_name: "green.fold(x.consultant_name)", status: "x.status", expected_amount: "x.expected_amount", received_amount: "x.received_amount", at_stake: "x.at_stake", origin: "x.origin",
    },
  };
}
