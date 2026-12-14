/**
 * Meu dia (G16): o que a pessoa precisa fazer agora. Cada item aparece em uma única seção (F18), e um retorno
 * marcado só conta enquanto a oportunidade não tem tarefa aberta, que passa a ser a agenda dela (F13).
 */
import { firstContactDue, toInt } from "@green/domain";
import { Where, type Db, type Row } from "../db";
import type { Viewer } from "../viewer";
import { getCalendar, localNow } from "./calendar";
import { PENDING_IMPLANTATION, SALES_LIVE } from "./dashboard";
import { leadWhere, saleWhere, taskWhere } from "./scope";

/** Na ordem em que a tela mostra e em que o próximo atendimento é escolhido. */
export const DAY_SECTIONS = ["atrasadas", "novos", "hoje", "bloqueios", "proximas", "sem_data"] as const;
export type DaySection = (typeof DAY_SECTIONS)[number];
export const DAY_PAGE = 25;
const PREVIEW = 5;
const NEXT: DaySection[] = ["atrasadas", "novos", "hoje"];

const OPEN = "('aberta','em_andamento')";
export const CLOSED_LEAD = "coalesce(st.is_final or st.is_won or st.is_lost or green.fold(st.title) in ('vendido','perdido'), false)";
// Tarefa interna não substitui o retorno combinado com o cliente (F12).
const HAS_TASK = `exists (select 1 from green.tasks o where o.lead_id = l.id and not o.deleted and o.status in ${OPEN} and o.purpose <> 'interna')`;
const LEADS = "from green.leads l join green.clients c on c.id=l.client_id left join green.lead_statuses st on st.id=l.status_id and not st.deleted";

/** Quem distribui ou acompanha a carteira de outras pessoas pode alternar para a visão da equipe. */
export const hasTeamView = (viewer: Viewer) => viewer.scopes.carteira === "all" || (viewer.scopes.carteira === "teams" && viewer.teams.length > 0);

/** `at` fixa o instante nos testes; nunca vem do navegador. */
export async function myDay(db: Db, viewer: Viewer, input: Record<string, unknown> = {}, at?: string) {
  const team = input.visao === "equipe" && hasTeamView(viewer);
  const section = DAY_SECTIONS.find((s) => s === input.secao) ?? null;
  const page = Math.max(toInt(input.pagina), 1);

  const w = new Where();
  const moment = `coalesce(${w.param(at ?? null)}::timestamptz, now())`;
  const mine = (column: string) => (team ? "true" : `${column} = ${w.param(viewer.id)}`);
  const bySchedule = (due: string) => `case when ${due} < ${moment} then 'atrasadas'
    when ${due}::date = (${moment})::date then 'hoje' when ${due}::date <= (${moment})::date + 7 then 'proximas' end`;

  const sources = [
    `select 'tarefa' as kind, t.id as ref_id, t.lead_id, t.sale_id, l.lead_code as code, c.name as client_name, t.title,
            t.due_date as due, coalesce(t.due_date, t.created_at) as ord, t.priority, t.responsible_id as who,
            case when t.due_date is null then 'sem_data' else ${bySchedule("t.due_date")} end as secao, null::timestamptz as received
       from green.tasks t
       left join green.leads l on l.id=t.lead_id and not l.deleted
       left join green.clients c on c.id=coalesce(t.client_id, l.client_id) and not c.deleted
      where not t.deleted and t.status in ${OPEN} and (t.lead_id is null or l.id is not null)
        and (${taskWhere(w, viewer)}) and (${mine("t.responsible_id")})`,
    `select 'retorno', l.id, l.id, null, l.lead_code, c.name, 'Retorno marcado',
            l.next_followup_at, l.next_followup_at, null, l.owner_id, ${bySchedule("l.next_followup_at")}, null::timestamptz
       ${LEADS}
      where not l.deleted and l.owner_id is not null and l.next_followup_at is not null and not ${CLOSED_LEAD} and not ${HAS_TASK}
        and (${leadWhere(w, viewer)}) and (${mine("l.owner_id")})`,
    `select 'novo', l.id, l.id, null, l.lead_code, c.name, 'Aguardando primeiro contato',
            null, l.created_at, null, l.owner_id, 'novos', case when l.first_contact_at is null then l.created_at end
       ${LEADS}
      where not l.deleted and l.owner_id is not null and l.last_interaction_at is null and l.next_followup_at is null
        and not ${CLOSED_LEAD} and not ${HAS_TASK} and (${leadWhere(w, viewer)}) and (${mine("l.owner_id")})`,
    `select 'implantacao', s.id, s.lead_id, s.id, s.sale_code, c.name, 'Implantação pendente',
            null, coalesce(s.sale_date::timestamptz, s.created_at), null, coalesce(s.implantation_owner_id, s.consultant_id), 'bloqueios', null::timestamptz
       from green.sales s join green.clients c on c.id=s.client_id
      where ${SALES_LIVE} and ${PENDING_IMPLANTATION} and (${saleWhere(w, viewer)}) and (${mine("coalesce(s.implantation_owner_id, s.consultant_id)")})`,
  ];
  // Sem responsável ninguém atende: aparece para quem vê a equipe.
  if (team) {
    sources.push(`select 'sem_responsavel', l.id, l.id, null, l.lead_code, c.name, 'Sem responsável',
            null, l.created_at, null, null, 'bloqueios', case when l.first_contact_at is null then l.created_at end
       ${LEADS}
      where not l.deleted and l.owner_id is null and not ${CLOSED_LEAD} and not ${HAS_TASK} and (${leadWhere(w, viewer)})`);
  }

  // A primeira linha de cada seção vem sempre: dá o total e o próximo atendimento, mesmo fora da página pedida.
  const wanted = section
    ? `secao = '${section}' and pos > ${(page - 1) * DAY_PAGE} and pos <= ${page * DAY_PAGE}`
    : `secao in ('atrasadas','novos','hoje','bloqueios') and pos <= ${PREVIEW}`;
  const rows = await db.query<Row>(
    `select x.*, nullif(trim(u.first_name || ' ' || u.last_name), '') as responsible_name, (${wanted}) as wanted
       from (select i.*, count(*) over (partition by secao) as secao_total,
                    row_number() over (partition by secao order by ord, kind, ref_id) as pos
               from (${sources.join("\n union all ")}) i where secao is not null) x
       left join green.profiles u on u.id=x.who and not u.deleted
      where pos = 1 or (${wanted})
      order by x.secao, x.pos`,
    w.params,
  );

  // O lembrete é calculado na leitura: não há registro para repetir a cada atualização.
  const [calendar, now] = await Promise.all([getCalendar(db), localNow(db, at)]);
  const deadline = (r: Row) => (r.received ? firstContactDue(r.received, calendar) || null : null);
  const item = (r: Row) => ({
    kind: r.kind as "tarefa" | "retorno" | "novo" | "implantacao" | "sem_responsavel",
    id: r.ref_id as number, lead_id: r.lead_id as number | null, sale_id: r.sale_id as number | null,
    code: r.code as string | null, client_name: r.client_name as string | null, title: r.title as string,
    due: r.due, priority: r.priority as string | null, responsible_name: r.responsible_name as string | null,
    contact_due: deadline(r), contact_overdue: !!deadline(r) && deadline(r)! < now,
  });
  const first = (key: DaySection) => rows.find((r) => r.secao === key && r.pos === 1);
  const next = NEXT.map(first).find(Boolean);
  return {
    view: team ? "equipe" : "minha",
    team_available: hasTeamView(viewer),
    section,
    page,
    page_size: DAY_PAGE,
    totals: Object.fromEntries(DAY_SECTIONS.map((key) => [key, (first(key)?.secao_total ?? 0) as number])) as Record<DaySection, number>,
    items: Object.fromEntries(DAY_SECTIONS.map((key) => [key, rows.filter((r) => r.secao === key && r.wanted).map(item)])),
    next: next ? item(next) : null,
  };
}
