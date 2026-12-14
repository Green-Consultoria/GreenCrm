/** Porte de Green_data_quality_model (R007–R008). */
import { can, toInt } from "@green/domain";
import { Where, type Db, type Row } from "../db";
import type { ListSql } from "../paging";
import type { Viewer } from "../viewer";
import { OVERDUE } from "./commission-sql";
import { CLOSED_LEAD } from "./my-day";
import { clientWhere, financeWhere, leadWhere, saleWhere } from "./scope";

export type QualityType = "client" | "lead" | "sale" | "commission";

type Check = [condition: string, problem: string, severity: "alta" | "media" | "baixa", action: string];

export const pendingDays = (value: unknown) => Math.max(1, Math.min(365, toInt(value) || 30));

/** Os contatos são lidos uma vez só e somados por cliente, em vez de uma consulta por linha. */
const CONTACTS = `left join (
  select client_id, bool_or(coalesce(phone_normalized,'')<>'' or coalesce(phone_original,'')<>'') as has_phone, bool_or(coalesce(email,'')<>'') as has_email
    from green.client_contacts where not deleted group by client_id
) k on k.client_id=c.id`;

const CLIENT_CHECKS: Check[] = [
  ["coalesce(c.document_number,'')=''", "sem CPF/CNPJ", "alta", "Informar CPF/CNPJ do cliente"],
  ["not coalesce(k.has_phone, false)", "sem telefone", "media", "Cadastrar telefone principal"],
  ["not coalesce(k.has_email, false)", "sem e-mail", "baixa", "Cadastrar e-mail principal"],
  [
    "coalesce(c.document_number,'')<>'' and not coalesce((c.document_type='CPF' and char_length(c.document_number)=11) or (c.document_type='CNPJ' and char_length(c.document_number)=14), false)",
    "documento invalido", "alta", "Corrigir CPF/CNPJ e tipo de documento",
  ],
];

const LEAD_CHECKS: Check[] = [
  ["coalesce(l.source_id,0)=0", "sem origem", "media", "Definir origem do lead"],
  ["coalesce(l.status_id,0)=0", "sem status", "alta", "Definir status comercial"],
  ["coalesce(l.temperature,'') in ('','sem_classificacao')", "sem temperatura", "baixa", "Classificar temperatura"],
  ["coalesce(l.current_operator_id,0)=0", "sem operadora atual", "media", "Informar operadora atual"],
  ["coalesce(l.current_plan_name,'')=''", "sem plano atual", "media", "Informar plano atual"],
  ["coalesce(l.lives_qty,0)<=0", "sem quantidade de vidas", "alta", "Informar quantidade de vidas"],
  ["coalesce(l.current_paid_value,0)<=0", "sem valor pago", "media", "Informar valor pago atual"],
  ["coalesce(l.renewal_month,0)=0", "sem mes de reajuste", "baixa", "Informar mes de reajuste"],
  // Negócio encerrado não pede próximo retorno.
  [`l.next_followup_at is null and not exists (select 1 from green.lead_statuses st where st.id=l.status_id and ${CLOSED_LEAD})`, "sem proximo follow-up", "alta", "Criar proximo follow-up"],
];

const saleChecks = (days: number): Check[] => [
  ["s.implantation_date is null", "sem data implantacao", "media", "Informar data de implantacao"],
  ["s.fidelity_until is null", "sem fidelidade", "baixa", "Informar data de fidelidade"],
  ["coalesce(s.contract_number,'')=''", "sem contrato", "media", "Informar contrato/proposta"],
  [
    "not exists (select 1 from green.commission_installments i where i.sale_id=s.id and not i.deleted and i.status not in ('Cancelado','Estornado'))",
    "sem comissao gerada", "alta", "Gerar parcelas de comissao",
  ],
  [
    `s.implantation_status in ('nao_iniciada','pendente','em_andamento') and s.sale_date < current_date - ${days}`,
    `implantacao pendente ha mais de ${days} dias`, "alta", "Atualizar checklist de implantacao",
  ],
];

const COMMISSION_CHECKS: Check[] = [
  ["i.expected_amount=0 and i.status not in ('Cancelado','Estornado')", "expected_amount = 0", "alta", "Revisar valor esperado da comissao"],
  ["i.status='Parcial'", "recebida parcialmente", "media", "Conferir baixa parcial"],
  [OVERDUE, "vencida e nao recebida", "alta", "Cobrar ou dar baixa da comissao"],
  ["i.status not in ('Cancelado','Estornado') and i.received_amount > 0 and round(i.received_amount - i.expected_amount, 2) <> 0", "divergencia entre recebido e esperado", "alta", "Conciliar diferenca da comissao"],
];

const RANK = { alta: 1, media: 2, baixa: 3 };
const literal = (value: string) => `'${value.replace(/'/g, "''")}'`;
/** Dias desde que o registro existe (na venda, desde a data da venda). */
const age = (column: string) => `greatest(current_date - ${column}::date, 0)`;

/** Um tipo de registro: de onde sai, quem alcança e o que se verifica nele. */
interface Group {
  type_key: QualityType;
  type: string;
  checks: Check[];
  columns: string;
  from: string;
  /** Junções que só a lista precisa; a contagem passa sem elas. */
  joins?: string;
  where: string;
}

/** `responsible` estreita o recorte de quem pede; nunca o alarga. */
function groups(w: Where, viewer: Viewer, days: unknown, withJoins: boolean, responsible: unknown): Group[] {
  const commissions = can(viewer, "green_crm_view_commissions");
  const person = toInt(responsible);
  // Parâmetro que não entra no texto derruba a consulta: só é criado quando usado.
  const chosen = person ? w.param(person) : "";
  const only = (column: string) => (chosen ? ` and ${column}=${chosen}` : "");
  const list: Group[] = [
    {
      type_key: "client", type: "Cliente", checks: CLIENT_CHECKS,
      columns: `c.id as record_id, 'Cliente #' || c.id as record_label, c.name as client_name, cl.lead_id, cs.sale_id,
        coalesce(ol.owner_id, os.consultant_id) as owner_id, ${age("c.created_at")} as age_days`,
      from: `green.clients c ${CONTACTS}`,
      joins: withJoins
        ? `left join (select l.client_id, min(l.id) as lead_id from green.leads l where not l.deleted and (${leadWhere(w, viewer)})${only("l.owner_id")} group by l.client_id) cl on cl.client_id=c.id
           left join green.leads ol on ol.id=cl.lead_id
           left join (select s.client_id, min(s.id) as sale_id from green.sales s where not s.deleted and (${saleWhere(w, viewer)})${only("s.consultant_id")} group by s.client_id) cs on cs.client_id=c.id
           left join green.sales os on os.id=cs.sale_id`
        : "",
      where: `not c.deleted and (${clientWhere(w, viewer)})${chosen
        ? ` and (exists (select 1 from green.leads l where l.client_id=c.id and not l.deleted and l.owner_id=${chosen} and (${leadWhere(w, viewer)}))
             or exists (select 1 from green.sales s where s.client_id=c.id and not s.deleted and s.consultant_id=${chosen} and (${saleWhere(w, viewer)})))`
        : ""}`,
    },
    {
      type_key: "lead", type: "Lead", checks: LEAD_CHECKS,
      columns: `l.id as record_id, coalesce(l.lead_code, 'LEAD-' || l.id) as record_label, c.name as client_name, l.id as lead_id, null::int as sale_id,
        l.owner_id, ${age("l.created_at")} as age_days`,
      from: "green.leads l join green.clients c on c.id=l.client_id and not c.deleted",
      where: `not l.deleted and (${leadWhere(w, viewer)})${only("l.owner_id")}`,
    },
    {
      type_key: "sale", type: "Venda", checks: saleChecks(pendingDays(days)),
      columns: `s.id as record_id, coalesce(s.sale_code, 'SALE-' || s.id) as record_label, c.name as client_name, s.lead_id, s.id as sale_id,
        s.consultant_id as owner_id, ${age("s.sale_date")} as age_days`,
      from: "green.sales s join green.clients c on c.id=s.client_id and not c.deleted",
      where: `not s.deleted and s.status not in ('Cancelada','Estornada') and (${saleWhere(w, viewer)})${only("s.consultant_id")}`,
    },
    {
      type_key: "commission", type: "Comissao", checks: COMMISSION_CHECKS,
      columns: `i.id as record_id, 'Comissao #' || i.id as record_label, c.name as client_name, s.lead_id, s.id as sale_id,
        s.consultant_id as owner_id, ${age("i.created_at")} as age_days`,
      from: `green.commission_installments i
             join green.sales s on s.id=i.sale_id and not s.deleted
             join green.clients c on c.id=s.client_id and not c.deleted`,
      where: `not i.deleted and (${financeWhere(w, viewer)})${only("s.consultant_id")}`,
    },
  ];
  // "Sem comissão gerada" é um dado financeiro: some para quem não vê comissões.
  return list.map((g) => ({ ...g, checks: g.checks.filter(([, problem]) => commissions || problem !== "sem comissao gerada") }));
}

/**
 * Uma única consulta: cada tipo de registro é lido uma vez e cada problema encontrado vira uma linha.
 * A ordem padrão é a prioridade (G26): gravidade, a mais antiga primeiro e, nos empates, cliente, tipo,
 * verificação e registro.
 */
export function qualityList(viewer: Viewer, days: unknown = 30, responsible?: unknown): ListSql {
  const w = new Where();
  const parts = groups(w, viewer, days, true, responsible).map((g, typeRank) => {
    const values = g.checks
      .map(([condition, problem, severity, action], i) => `((${condition}), ${i}, ${literal(problem)}, ${literal(severity)}, ${RANK[severity]}, ${literal(action)})`)
      .join(",\n");
    return `select ${literal(g.type_key)}::text as type_key, ${literal(g.type)}::text as type, ${typeRank + 1} as type_rank, ${g.columns},
                   p.check_rank, p.problem, p.severity, p.severity_rank, p.suggested_action
              from ${g.from} ${g.joins ?? ""}
             cross join lateral (values ${values}) as p(hit, check_rank, problem, severity, severity_rank, suggested_action)
             where ${g.where} and p.hit`;
  });

  return {
    sql: `select u.*, nullif(trim(p.first_name || ' ' || p.last_name), '') as responsible_name
            from (${parts.join("\nunion all\n")}) u left join green.profiles p on p.id=u.owner_id and not p.deleted`,
    params: w.params,
    order: 'x.severity_rank, x.age_days desc, x.client_name collate "C", x.type_rank, x.check_rank, x.record_id',
    costly: true,
    tiebreak: "x.type_rank, x.record_id, x.check_rank",
    search: ["x.type", "x.record_label", "x.client_name", "x.problem", "x.severity", "x.suggested_action", "x.responsible_name"],
    sorts: {
      type: "x.type_rank", record_label: "x.record_label", client_name: "green.fold(x.client_name)", problem: "x.problem",
      severity: "x.severity_rank", suggested_action: "x.suggested_action", responsible_name: "green.fold(x.responsible_name)", age_days: "x.age_days",
    },
  };
}

/** Os campos que só servem à ordenação não saem na resposta. */
export const qualityRow = ({ type_rank: _, severity_rank: __, check_rank: ___, ...row }: Row): Row => row;

/** Totais por tipo sobre o conjunto inteiro, somados direto nas tabelas, sem montar as linhas. */
export async function qualitySummary(db: Db, viewer: Viewer, days: unknown = 30, responsible?: unknown) {
  const w = new Where();
  const counts = groups(w, viewer, days, false, responsible).map((g) => {
    const hits = g.checks.map(([condition]) => `count(*) filter (where ${condition})`).join(" + ");
    return `(select ${hits} from ${g.from} where ${g.where}) as ${g.type_key}`;
  });
  const row = (await db.one(`select ${counts.join(",\n")}`, w.params))!;
  return { clients: Number(row.client), leads: Number(row.lead), sales: Number(row.sale), commissions: Number(row.commission) };
}
