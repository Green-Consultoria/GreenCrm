/** Porte de Green_renewals (R004–R006). G31: um ciclo por contrato, separado da intenção por mês da oportunidade. */
import { DEFAULT_RENEWAL_WINDOWS, formatDate, INTERNAL_NOTE, parseDate, text, toInt } from "@green/domain";
import { Where, type Database, type Db, type Row } from "../db";
import { BusinessError } from "../errors";
import { all, shownDate, type ListSql } from "../paging";
import { getSetting, saveSetting } from "../users";
import type { Viewer } from "../viewer";
import { audit } from "./audit";
import { statusIdByTitle } from "./catalog";
import { CANCELLED_SALE, today } from "./commissions";
import { getCalendar } from "./calendar";
import { addSystemInteraction, getLead, leadCode, type Input } from "./leads";
import { panelFilters } from "./panel";
import { guardSale, leadWhere, requireAssignee, saleWhere, teamOf } from "./scope";

const clamp = (value: unknown, fallback: number, max: number) => Math.min(Math.max(toInt(value) || fallback, 1), max);

/** Meses (1–12) cobertos pelo período, como _months_between. */
export function monthsBetween(from: string, to: string): number[] {
  if (!from || !to) return [];
  const [a, b] = from <= to ? [from, to] : [to, from];
  const index = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
  const months = new Set<number>();
  for (let i = index(a); i <= index(b) && months.size < 12; i++) months.add((i % 12) + 1);
  return [...months];
}

const OPEN = "status in ('aberta','em_andamento')";
const live = (alias: string) => `not ${alias}.deleted and ${alias}.status not in ('Cancelada','Estornada')`;
/** Venda que nasceu da oportunidade de renovação do contrato `of`. */
const renewedBy = (of: string, column: string) =>
  `(select n.${column} from green.sales n join green.leads nl on nl.id=n.lead_id
     where nl.renewal_of_sale_id=${of} and ${live("n")} order by n.id desc limit 1)`;

export function renewalList(viewer: Viewer, input: Input = {}): ListSql {
  // Aberta pelo cartão do painel: o mesmo recorte que ele contou.
  const card = text(input.painel);
  if (card && card !== "upcoming_renewals") throw new BusinessError("Esse recorte do painel não vale para esta lista.", 422);
  const filters: Input = card ? { ...panelFilters(input), fidelity_days: 90 } : input;
  const inactiveDays = clamp(filters.inactive_days, 30, 365);
  const fidelityDays = clamp(filters.fidelity_days, 90, 730);
  const w = new Where(); // parâmetros compartilhados pelas duas partes do UNION
  const window = `current_date and current_date + ${w.param(fidelityDays)}::int`;
  const sale: string[] = [`s.fidelity_until between ${window}`, saleWhere(w, viewer)];
  // O contrato com vencimento na janela tem linha própria: a oportunidade dele não se repete como intenção.
  const covered = `not exists (select 1 from green.sales fsales where fsales.lead_id=l.id and ${live("fsales")}
    and fsales.fidelity_until between ${window} and (${saleWhere(w, viewer, "fsales")}))`;
  const lead: string[] = [leadWhere(w, viewer), covered, "l.renewal_of_sale_id is null"];
  // Dados da oportunidade na linha do contrato só para quem a enxerga.
  const visible = leadWhere(w, viewer);
  const both = (condition: string) => {
    lead.push(condition);
    sale.push(condition);
  };

  const renewalMonth = toInt(filters.renewal_month);
  if (renewalMonth) both(`l.renewal_month=${w.param(renewalMonth)}`);
  else lead.push("l.renewal_month is not null");

  const operatorId = toInt(filters.operator_id);
  if (operatorId) {
    const p = w.param(operatorId);
    lead.push(`l.current_operator_id=${p}`);
    sale.push(`s.operator_id=${p} or l.current_operator_id=${p}`);
  }
  for (const [field, column] of [["source_id", "l.source_id"], ["status_id", "l.status_id"]] as const) {
    const value = toInt(filters[field]);
    if (value) both(`${column}=${w.param(value)}`);
  }
  const temperature = text(filters.temperature);
  if (temperature) both(`l.temperature=${w.param(temperature)}`);
  const consultantId = toInt(filters.consultant_id);
  if (consultantId) {
    const p = w.param(consultantId);
    lead.push(`l.owner_id=${p}`);
    sale.push(`s.consultant_id=${p} or l.owner_id=${p}`);
  }

  const dateFrom = parseDate(filters.date_from);
  const dateTo = parseDate(filters.date_to);
  if (dateFrom) sale.push(`s.fidelity_until>=${w.param(dateFrom)}::date`);
  if (dateTo) sale.push(`s.fidelity_until<=${w.param(dateTo)}::date`);
  if (dateFrom || dateTo) {
    const months = monthsBetween(dateFrom ?? dateTo!, dateTo ?? dateFrom!);
    lead.push(months.length ? `l.renewal_month = any(${w.param(months)}::int[])` : "false");
  }

  // Grupo escondido vira condição falsa: os parâmetros continuam no texto da consulta.
  if (filters.grupo === "contratos") lead.push("false");
  if (filters.grupo === "intencoes") sale.push("false");

  const since = `now() - make_interval(days => ${w.param(inactiveDays)}::int)`;
  const stale = (moment: string) => `${moment} is null or ${moment} < ${since}`;
  const lastOfSale = "greatest(li.last_contact_at, dn.last_at)";
  const noTask = { lead: "coalesce(lt.future, 0) = 0", sale: "coalesce(kt.future, 0) = 0 and coalesce(lt.future, 0) = 0" };
  if (toInt(filters.only_without_future_task)) {
    lead.push(noTask.lead);
    sale.push(noTask.sale);
  }
  if (toInt(filters.only_without_recent_contact)) {
    lead.push(stale("li.last_contact_at"));
    sale.push(stale(lastOfSale));
  }

  const where = (clauses: string[]) => clauses.map((c) => ` and (${c})`).join("");
  // Tarefa interna (cadastro, documento) não vale como retorno combinado com o cliente.
  const tasksBy = (column: string) =>
    `select ${column}, min(due_date) as next_due, count(*) filter (where due_date >= now()) as future from green.tasks
      where not deleted and ${column} is not null and ${OPEN} and purpose <> 'interna' group by ${column}`;

  return {
    sql: `with lt as (${tasksBy("lead_id")}),
     kt as (${tasksBy("sale_id")}),
     dn as (select sale_id, max(updated_at) as last_at from green.tasks
             where not deleted and sale_id is not null and purpose='renovacao' and status='concluida' group by sale_id),
     -- Só conversa registrada por uma pessoa: automação e nota interna não contam (F12).
     li as (select lead_id, max(created_at) as last_contact_at from green.interactions
             where not deleted and interaction_type not in ('system','${INTERNAL_NOTE}') group by lead_id),
     ct as (
       select distinct on (client_id) client_id, phone_normalized, phone_original from green.client_contacts
        where not deleted and is_primary order by client_id, id
     )
     select u.*, min(u.fidelity_until) over (partition by u.client_id) as client_due from (
       select 'lead'::text as row_source, l.id as lead_id, null::int as sale_id, null::text as sale_code, c.id as client_id,
              c.name as client_name, ct.phone_normalized, ct.phone_original, l.lead_code, o.name::text as operator_name,
              l.current_plan_name::text as plan_name, l.current_paid_value, l.proposed_value,
              l.renewal_month::int as renewal_month, null::date as fidelity_until, null::int as days_left,
              l.temperature, st.title::text as status_title, li.last_contact_at,
              coalesce(lt.next_due, l.next_followup_at) as next_followup_at, l.owner_id,
              nullif(trim(p.first_name || ' ' || p.last_name), '') as owner_name,
              (${noTask.lead})::int as no_future_task, (${stale("li.last_contact_at")})::int as no_recent_contact,
              null::text as renewed_by, null::int as opportunity_id
         from green.leads l
         join green.clients c on c.id=l.client_id and not c.deleted
         left join ct on ct.client_id=c.id
         left join green.lead_statuses st on st.id=l.status_id and not st.deleted
         left join green.operators o on o.id=l.current_operator_id and not o.deleted
         left join green.profiles p on p.id=l.owner_id and not p.deleted
         left join lt on lt.lead_id=l.id
         left join li on li.lead_id=l.id
        where not l.deleted${where(lead)}
       union all
       select 'sale', l.id, s.id, s.sale_code::text, c.id, c.name, ct.phone_normalized, ct.phone_original, l.lead_code,
              o.name::text, coalesce(pl.name, s.plan_name)::text, l.current_paid_value, coalesce(l.proposed_value, s.sale_value),
              l.renewal_month::int, s.fidelity_until, (s.fidelity_until - current_date),
              l.temperature, coalesce(st.title, s.status)::text, ${lastOfSale},
              coalesce(kt.next_due, lt.next_due, l.next_followup_at), s.consultant_id,
              nullif(trim(p.first_name || ' ' || p.last_name), ''),
              (${noTask.sale})::int, (${stale(lastOfSale)})::int,
              ${renewedBy("s.id", "sale_code")}::text,
              (select r.id from green.leads r where r.renewal_of_sale_id=s.id and not r.deleted and (${leadWhere(w, viewer, "r")}) order by r.id desc limit 1)
         from green.sales s
         join green.clients c on c.id=s.client_id and not c.deleted
         left join green.leads l on l.id=s.lead_id and not l.deleted and (${visible})
         left join ct on ct.client_id=c.id
         left join green.lead_statuses st on st.id=l.status_id and not st.deleted
         left join green.operators o on o.id=s.operator_id and not o.deleted
         left join green.plans pl on pl.id=s.plan_id and not pl.deleted
         left join green.profiles p on p.id=s.consultant_id and not p.deleted
         left join lt on lt.lead_id=l.id
         left join kt on kt.sale_id=s.id
         left join dn on dn.sale_id=s.id
         left join li on li.lead_id=l.id
        where ${live("s")}${where(sale)}
     ) u`,
    params: w.params,
    // Os contratos de um mesmo cliente ficam juntos, sem esconder nenhum.
    order: "x.client_due asc nulls last, case when x.client_due is null then x.renewal_month end asc nulls first, green.fold(x.client_name), x.client_id, x.fidelity_until, x.sale_id, x.lead_id",
    tiebreak: "x.lead_id, x.sale_id",
    costly: true,
    search: [
      "x.client_name", "x.phone_normalized", "x.phone_original", "x.lead_code", "x.sale_code", "x.operator_name", "x.plan_name", shownDate("x.fidelity_until"),
      "x.temperature", "x.status_title", "x.owner_name",
    ],
    sorts: {
      client_name: "green.fold(x.client_name)", phone: "x.phone_normalized", lead_code: "x.lead_code", sale_code: "x.sale_code",
      operator_name: "green.fold(x.operator_name)", plan_name: "green.fold(x.plan_name)", current_paid_value: "x.current_paid_value",
      proposed_value: "x.proposed_value", renewal_month: "x.renewal_month", fidelity_until: "x.fidelity_until", temperature: "x.temperature",
      status_title: "x.status_title", last_contact_at: "x.last_contact_at", next_followup_at: "x.next_followup_at", owner_name: "green.fold(x.owner_name)",
    },
  };
}

export const listRenewals = (db: Db, viewer: Viewer, filters: Input = {}) => all(db, renewalList(viewer, filters));

// ---- Janelas e retornos ----

const WINDOWS = "green_renewal_windows";

/** Dias antes do vencimento em que o contrato pede retorno, da maior para a menor. */
export async function renewalWindows(db: Db): Promise<number[]> {
  const saved = await getSetting(db, WINDOWS);
  return saved ? saved.split(",").map(Number) : DEFAULT_RENEWAL_WINDOWS;
}

export async function saveRenewalWindows(database: Database, input: Input, actorId: number): Promise<number[]> {
  const asked = Array.isArray(input.windows) ? input.windows : String(input.windows ?? "").split(/[\s,;]+/);
  const windows = [...new Set(asked.map((item) => String(item).trim()).filter(Boolean).map((item) => Number(item)))].sort((a, b) => b - a);
  if (!windows.length || windows.length > 5 || windows.some((days) => !Number.isInteger(days) || days < 1 || days > 365)) {
    throw new BusinessError("Informe de 1 a 5 janelas, cada uma entre 1 e 365 dias.");
  }
  return database.tx(async (db) => {
    const old = await renewalWindows(db);
    await saveSetting(db, WINDOWS, windows.join(","));
    await audit(db, "settings", 0, "renewal_windows_saved", old, windows, actorId);
    return windows;
  });
}

const openRenewalTask = (db: Db, saleId: number) =>
  db.one(`select id from green.tasks where sale_id=$1 and purpose='renovacao' and not deleted and ${OPEN} order by id limit 1`, [saleId]);

/** Retorno do contrato: fica com o consultor dele e só entra na ficha quando a oportunidade é da mesma pessoa. */
async function contractTask(db: Db, sale: Row, due: string, window: number | null, userId: number): Promise<number> {
  const responsible = sale.consultant_id ?? userId;
  const lead = sale.lead_id ? await db.one("select id from green.leads where id=$1 and not deleted and owner_id=$2", [sale.lead_id, responsible]) : null;
  return db.insert("tasks", {
    lead_id: lead?.id ?? null,
    client_id: sale.client_id,
    sale_id: sale.id,
    title: `Reajuste: contrato ${sale.sale_code ?? `#${sale.id}`} vence em ${formatDate(sale.fidelity_until)}`,
    due_date: due,
    responsible_id: responsible,
    status: "aberta",
    priority: "media",
    purpose: "renovacao",
    cycle_date: sale.fidelity_until,
    cycle_window: window,
    notes: window ? `Janela de ${window} dias. Criado pela rotina de reajustes.` : "Criado pelo módulo Green Reajustes.",
    created_by: userId,
    updated_by: userId,
  });
}

/** Encerra o retorno em aberto do contrato: cancelado com a venda, concluído quando ela é renovada. */
export async function closeRenewalTasks(db: Db, saleId: number, status: "cancelada" | "concluida", userId: number): Promise<void> {
  await db.exec(`update green.tasks set status=$2, updated_by=$3 where sale_id=$1 and purpose='renovacao' and not deleted and ${OPEN}`, [saleId, status, userId]);
}

/** Um retorno aberto por contrato ou por oportunidade: repetir o pedido devolve o que já existe. */
export async function createRenewalFollowup(db: Db, viewer: Viewer, input: Input): Promise<{ id: number; created: boolean }> {
  const leadId = toInt(input.lead_id);
  const saleId = toInt(input.sale_id);
  const due = parseDate(input.due_at);
  if ((!leadId && !saleId) || !due) throw new BusinessError("Informe o lead e a data do follow-up.");
  return db.tx(async (tx) => {
    if (saleId) {
      const sale = await guardSale(tx, viewer, saleId, { lock: true, message: "Venda não encontrada." });
      if (CANCELLED_SALE.includes(sale.status)) throw new BusinessError("Contrato cancelado sai da carteira de reajustes.", 409);
      if (!sale.fidelity_until) throw new BusinessError("Este contrato não tem data de vencimento.", 422);
      const open = await openRenewalTask(tx, saleId);
      return open ? { id: open.id as number, created: false } : { id: await contractTask(tx, sale, `${due} 09:00:00`, null, viewer.id), created: true };
    }
    await tx.query("select id from green.leads where id=$1 for update", [leadId]);
    const lead = await getLead(tx, viewer, leadId);
    if (!lead) throw new BusinessError("Lead inválido.");
    const open = await tx.one(`select id from green.tasks where lead_id=$1 and purpose='renovacao' and not deleted and ${OPEN} order by id limit 1`, [leadId]);
    if (open) return { id: open.id as number, created: false };
    const id = await tx.insert("tasks", {
      lead_id: leadId,
      client_id: lead.client_id,
      title: "Follow-up de reajuste",
      due_date: `${due} 09:00:00`,
      responsible_id: lead.owner_id || viewer.id,
      status: "aberta",
      priority: "media",
      purpose: "renovacao",
      notes: "Criado pelo módulo Green Reajustes.",
      created_by: viewer.id,
      updated_by: viewer.id,
    });
    return { id, created: true };
  });
}

/**
 * Cria o retorno de cada contrato do alcance que entrou numa janela. Rodar de novo não repete: há no máximo um
 * retorno aberto por contrato, e um por vencimento e janela.
 */
export async function renewalRoutine(database: Database, viewer: Viewer): Promise<{ created: number; existing: number }> {
  return database.tx(async (db) => {
    await db.query("select pg_advisory_xact_lock(hashtext('green:renewal-routine'))");
    const windows = await renewalWindows(db);
    const due = `${await today(db)} ${(await getCalendar(db)).end}:00`;
    const w = new Where();
    const largest = w.param(windows[0]!);
    w.add(saleWhere(w, viewer));
    const contracts = await db.query(
      `select s.*, (s.fidelity_until - current_date) as days_left from green.sales s
        where ${live("s")} and s.fidelity_until between current_date and current_date + ${largest}::int
          and ${renewedBy("s.id", "id")} is null${w.and()}
        order by s.fidelity_until, s.id`,
      w.params,
    );
    let created = 0;
    for (const sale of contracts) {
      const window = windows.filter((days) => days >= sale.days_left).at(-1)!;
      const done = await db.one(
        `select 1 from green.tasks where sale_id=$1 and purpose='renovacao'
           and ((not deleted and ${OPEN}) or (cycle_date=$2 and cycle_window=$3))`,
        [sale.id, sale.fidelity_until, window],
      );
      if (done) continue;
      await contractTask(db, sale, due, window, viewer.id);
      created++;
    }
    return { created, existing: contracts.length - created };
  });
}

/** Negociação da renovação: uma oportunidade nova, do mesmo cliente, ligada ao contrato que está vencendo. */
export async function openRenewal(database: Database, viewer: Viewer, saleId: number): Promise<{ id: number; created: boolean }> {
  return database.tx(async (db) => {
    const sale = await guardSale(db, viewer, saleId, { lock: true, message: "Venda não encontrada." });
    if (CANCELLED_SALE.includes(sale.status)) throw new BusinessError("Contrato cancelado sai da carteira de reajustes.", 409);
    const existing = await db.one("select id from green.leads where renewal_of_sale_id=$1 and not deleted order by id desc limit 1", [saleId]);
    if (existing) {
      if (!(await getLead(db, viewer, existing.id))) throw new BusinessError("A renovação deste contrato já está com outra pessoa.", 409);
      return { id: existing.id as number, created: false };
    }

    const owner: number = sale.consultant_id ?? viewer.id;
    if (owner !== viewer.id) await requireAssignee(db, viewer, owner, viewer.scopes.vendas);
    const source = (await db.one("select id from green.sources where green.fold(title)=green.fold('Renovação') limit 1"))?.id
      ?? (await db.insert("sources", { title: "Renovação" }));
    const statusId = await statusIdByTitle(db, "Novo");
    const now = (await db.one("select now()::text as now"))!.now as string;
    const id = await db.insert("leads", {
      client_id: sale.client_id,
      source_id: source,
      status_id: statusId,
      status_changed_at: now,
      temperature: "sem_classificacao",
      temperature_changed_at: now,
      current_operator_id: sale.operator_id,
      current_plan_name: sale.plan_name,
      current_paid_value: sale.sale_value,
      renewal_of_sale_id: saleId,
      owner_id: owner,
      team_id: await teamOf(db, owner),
      assigned_at: now,
      created_by: viewer.id,
      updated_by: viewer.id,
    });
    await db.update("leads", id, { lead_code: leadCode(id) });
    await audit(db, "lead", id, "created", null, { lead_code: leadCode(id), renewal_of_sale_id: saleId }, viewer.id);
    await addSystemInteraction(db, id, "Oportunidade de renovação", `Contrato ${sale.sale_code}, vencimento em ${formatDate(sale.fidelity_until)}.`, viewer.id);
    return { id, created: true };
  });
}
