/**
 * Quanto cada parcela vale nos totais. Comissões, painel, ROI e ficha usam estas mesmas expressões,
 * para os números serem conciliáveis entre si. A parcela é sempre o apelido `i`.
 */

/** Estornada não conta. Cancelada conta só o que já tinha entrado: o saldo deixa de ser esperado. */
export const EXPECTED_VALUE = "(case i.status when 'Estornado' then 0 when 'Cancelado' then i.received_amount else i.expected_amount end)";
export const RECEIVED_VALUE = "(case when i.status='Estornado' then 0 else i.received_amount end)";
/** Situações com saldo a cobrar. */
export const OPEN = "i.status in ('Previsto','A receber','Parcial')";
export const OVERDUE = `(${OPEN} and i.due_date < current_date)`;
export const OPEN_VALUE = `(case when ${OPEN} then i.expected_amount - i.received_amount else 0 end)`;

export const money = (expression: string, condition = "true") => `coalesce(sum(case when ${condition} then ${expression} else 0 end), 0)::numeric(14,2)`;
