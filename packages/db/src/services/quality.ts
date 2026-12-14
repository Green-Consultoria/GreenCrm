/** Porte de Green_data_quality_model (R007–R008). */
import { can, toInt } from "@green/domain";
import { Where, type Db } from "../db";
import type { Viewer } from "../viewer";
import { OVERDUE } from "./commission-sql";
import { clientWhere, financeWhere, leadWhere, saleWhere } from "./scope";

export type QualityType = "client" | "lead" | "sale" | "commission";

export interface QualityRow {
  type_key: QualityType;
  type: string;
  record_id: number;
  record_label: string;
  client_name: string;
  lead_id: number | null;
  sale_id: number | null;
  problem: string;
  severity: "alta" | "media" | "baixa";
  suggested_action: string;
}

type Check = [condition: string, problem: string, severity: QualityRow["severity"], action: string];

export const pendingDays = (value: unknown) => Math.max(1, Math.min(365, toInt(value) || 30));

const contact = (condition: string) => `not exists (select 1 from green.client_contacts k where k.client_id=c.id and not k.deleted and (${condition}))`;

const CLIENT_CHECKS: Check[] = [
  ["coalesce(c.document_number,'')=''", "sem CPF/CNPJ", "alta", "Informar CPF/CNPJ do cliente"],
  [contact("coalesce(k.phone_normalized,'')<>'' or coalesce(k.phone_original,'')<>''"), "sem telefone", "media", "Cadastrar telefone principal"],
  [contact("coalesce(k.email,'')<>''"), "sem e-mail", "baixa", "Cadastrar e-mail principal"],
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
  ["l.next_followup_at is null", "sem proximo follow-up", "alta", "Criar proximo follow-up"],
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

export async function dataQuality(db: Db, viewer: Viewer, days: unknown = 30): Promise<QualityRow[]> {
  type Sql = (condition: string, w: Where) => string;
  const groups: [QualityType, string, Check[], Sql][] = [
    ["client", "Cliente", CLIENT_CHECKS, (cond, w) =>
      `select c.id as record_id, 'Cliente #' || c.id as record_label, c.name as client_name,
              (select min(l.id) from green.leads l where l.client_id=c.id and not l.deleted and (${leadWhere(w, viewer)})) as lead_id,
              (select min(s.id) from green.sales s where s.client_id=c.id and not s.deleted and (${saleWhere(w, viewer)})) as sale_id
         from green.clients c where not c.deleted and (${clientWhere(w, viewer)}) and (${cond}) order by c.id`],
    ["lead", "Lead", LEAD_CHECKS, (cond, w) =>
      `select l.id as record_id, coalesce(l.lead_code, 'LEAD-' || l.id) as record_label, c.name as client_name, l.id as lead_id, null::int as sale_id
         from green.leads l join green.clients c on c.id=l.client_id and not c.deleted
        where not l.deleted and (${leadWhere(w, viewer)}) and (${cond}) order by l.id`],
    ["sale", "Venda", saleChecks(pendingDays(days)), (cond, w) =>
      `select s.id as record_id, coalesce(s.sale_code, 'SALE-' || s.id) as record_label, c.name as client_name, s.lead_id, s.id as sale_id
         from green.sales s join green.clients c on c.id=s.client_id and not c.deleted
        where not s.deleted and s.status not in ('Cancelada','Estornada') and (${saleWhere(w, viewer)}) and (${cond}) order by s.id`],
    ["commission", "Comissao", COMMISSION_CHECKS, (cond, w) =>
      `select i.id as record_id, 'Comissao #' || i.id as record_label, c.name as client_name, s.lead_id, s.id as sale_id
         from green.commission_installments i
         join green.sales s on s.id=i.sale_id and not s.deleted
         join green.clients c on c.id=s.client_id and not c.deleted
        where not i.deleted and (${financeWhere(w, viewer)}) and (${cond}) order by i.id`],
  ];

  const rows: QualityRow[] = [];
  for (const [type_key, type, checks, sql] of groups) {
    for (const [condition, problem, severity, suggested_action] of checks) {
      // "Sem comissão gerada" é um dado financeiro: some para quem não vê comissões.
      if (problem === "sem comissao gerada" && !can(viewer, "green_crm_view_commissions")) continue;
      const w = new Where();
      const query = sql(condition, w);
      for (const row of await db.query(query, w.params)) {
        rows.push({ ...(row as Pick<QualityRow, "record_id" | "record_label" | "client_name" | "lead_id" | "sale_id">), type_key, type, problem, severity, suggested_action });
      }
    }
  }

  // usort do PHP: gravidade e depois strcmp do cliente (estável nos empates).
  const order = { alta: 1, media: 2, baixa: 3 };
  return rows.sort((a, b) => order[a.severity] - order[b.severity] || (a.client_name < b.client_name ? -1 : a.client_name > b.client_name ? 1 : 0));
}

export function summarize(rows: QualityRow[]) {
  const count = (type: QualityType) => rows.filter((r) => r.type_key === type).length;
  return { clients: count("client"), leads: count("lead"), sales: count("sale"), commissions: count("commission") };
}
