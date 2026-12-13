/** Porte de Green_quotes (R045–R056). */
import { Decimal } from "decimal.js";
import { parseDate, parseMoney, QUOTE_STATUSES, round, text, toInt } from "@green/domain";
import type { Db, Row } from "../db";
import { BusinessError } from "../errors";
import { audit } from "./audit";
import { statusIdByTitle } from "./catalog";
import { today } from "./commissions";
import { addSystemInteraction, getLead } from "./leads";
import { listQuotes } from "./queries";
import { ensureChecklist, markLeadAsSold } from "./sales";

type Input = Record<string, unknown>;

export const getQuote = async (db: Db, id: number): Promise<Row | null> => (id > 0 ? ((await listQuotes(db, { id }))[0] ?? null) : null);

export const listOptions = (db: Db, quoteId: number) =>
  db.query(
    `select o.*, op.name as operator_name, p.name as plan_registered_name, p.accommodation as plan_accommodation
       from green.quote_options o
       left join green.operators op on op.id=o.operator_id and not op.deleted
       left join green.plans p on p.id=o.plan_id and not p.deleted
      where not o.deleted and o.quote_id=$1
      order by o.is_selected desc, o.monthly_value asc nulls first, o.id`,
    [quoteId],
  );

export const getOption = (db: Db, id: number) => db.one("select * from green.quote_options where id=$1 and not deleted", [id]);

/** Comparador (V de quote/:id). */
export async function quoteComparison(db: Db, id: number) {
  const quote = await getQuote(db, id);
  if (!quote) return { quote: null, lead: null, options: [] };
  return { quote, lead: await getLead(db, quote.lead_id), options: await listOptions(db, id) };
}

const hasOption = (input: Input) => !!(toInt(input.operator_id) || toInt(input.plan_id) || text(input.plan_name) || text(input.monthly_value));

export async function saveQuote(database: Db, input: Input, userId: number): Promise<number> {
  return database.tx(async (db) => {
    const id = toInt(input.id);
    const leadId = toInt(input.lead_id);
    const lead = leadId ? await getLead(db, leadId) : null;
    if (!lead) throw new BusinessError("Lead não encontrado.");
    if (id && !(await getQuote(db, id))) throw new BusinessError("Cotacao invalida.");

    const status = String(input.status ?? "");
    const data: Row = {
      lead_id: leadId,
      client_id: lead.client_id || null,
      status: Object.hasOwn(QUOTE_STATUSES, status) ? status : "Rascunho",
      valid_until: parseDate(input.valid_until),
      notes: text(input.notes),
      updated_by: userId,
    };
    let saveId = id;
    if (id) {
      await db.update("quotes", id, data);
    } else {
      saveId = await db.insert("quotes", { ...data, created_by: userId });
      const year = (await today(db)).slice(0, 4);
      await db.update("quotes", saveId, { quote_code: `QUOTE-${year}-${String(saveId).padStart(6, "0")}` });
    }
    if (hasOption(input)) await writeOption(db, saveId, input, userId);
    return saveId;
  });
}

async function writeOption(db: Db, quoteId: number, input: Input, userId: number): Promise<number> {
  const quote = await getQuote(db, quoteId);
  if (!quote) throw new BusinessError("Cotacao invalida.");
  const lead = await getLead(db, quote.lead_id);
  const operatorId = toInt(input.operator_id) || null;
  const planId = toInt(input.plan_id) || null;
  const plan = planId ? await db.one("select * from green.plans where id=$1 and not deleted", [planId]) : null;
  const monthly = parseMoney(input.monthly_value);
  const currentPaid = lead?.current_paid_value ? new Decimal(lead.current_paid_value) : null;

  let economyAmount: string | null = null;
  let economyPercent: string | null = null;
  if (currentPaid && !currentPaid.isZero() && monthly !== null) {
    const amount = currentPaid.minus(monthly);
    economyAmount = round(amount).toFixed(2);
    economyPercent = currentPaid.gt(0) ? round(amount.div(currentPaid).times(100)).toFixed(2) : null;
  }

  const data: Row = {
    quote_id: quoteId,
    operator_id: operatorId,
    plan_id: planId,
    plan_name: text(input.plan_name),
    product_type: text(input.product_type) ?? plan?.product_type ?? null,
    monthly_value: monthly === null ? null : round(monthly).toFixed(2),
    lives_qty: toInt(input.lives_qty) || null,
    accommodation: text(input.accommodation) ?? plan?.accommodation ?? null,
    coparticipation: toInt(input.coparticipation) ? true : !!plan?.coparticipation,
    economy_amount: economyAmount,
    economy_percent: economyPercent,
    hospital_match: !!toInt(input.hospital_match),
    highlight_label: text(input.highlight_label),
    network_notes: text(input.network_notes),
    preferred_hospital_notes: text(input.preferred_hospital_notes),
    pros: text(input.pros),
    cons: text(input.cons),
    updated_by: userId,
    deleted: false,
  };
  const id = toInt(input.option_id);
  if (!id) return db.insert("quote_options", { ...data, created_by: userId });
  const current = await getOption(db, id);
  if (!current || current.quote_id !== quoteId) throw new BusinessError("Opcao invalida.");
  await db.update("quote_options", id, data);
  return id;
}

export async function saveOption(database: Db, input: Input, userId: number): Promise<number> {
  const quoteId = toInt(input.quote_id);
  return database.tx((db) => writeOption(db, quoteId, input, userId));
}

export async function deleteOption(database: Db, id: number, userId: number): Promise<void> {
  await database.tx(async (db) => {
    const option = await getOption(db, id);
    if (!option) throw new BusinessError("Opcao invalida.");
    await db.update("quote_options", id, { deleted: true, is_selected: false, updated_by: userId });
    if (option.is_selected) await db.update("quotes", option.quote_id, { selected_option_id: null });
  });
}

async function applySelection(db: Db, id: number, quoteId = 0): Promise<boolean> {
  const option = await getOption(db, id);
  if (!option || (quoteId && option.quote_id !== quoteId)) return false;
  await db.exec("update green.quote_options set is_selected=(id=$2) where quote_id=$1", [option.quote_id, id]);
  await db.update("quotes", option.quote_id, { selected_option_id: id });
  return true;
}

export async function selectOption(database: Db, id: number): Promise<void> {
  await database.tx(async (db) => {
    if (!(await applySelection(db, id))) throw new BusinessError("Opcao invalida.");
  });
}

export async function markAsSent(db: Db, id: number): Promise<void> {
  if (!(await db.exec("update green.quotes set status='Enviada' where id=$1 and not deleted", [id]))) throw new BusinessError("Cotacao invalida.");
}

/** _resolve_option_id: informada > selecionada > primeira do comparador. */
async function resolveOptionId(db: Db, quote: Row, posted = 0): Promise<number> {
  if (posted) return posted;
  if (quote.selected_option_id) return quote.selected_option_id;
  return (await listOptions(db, quote.id))[0]?.id ?? 0;
}

const lockQuote = (db: Db, id: number) => db.one("select id from green.quotes where id=$1 and not deleted for update", [id]);

export async function acceptQuote(database: Db, id: number, postedOptionId: number, userId: number): Promise<void> {
  await database.tx(async (db) => {
    await lockQuote(db, id);
    const quote = await getQuote(db, id);
    if (!quote) throw new BusinessError("Cotacao invalida.");
    const optionId = await resolveOptionId(db, quote, postedOptionId);
    if (!optionId || !(await applySelection(db, optionId, id))) throw new BusinessError("Opcao invalida.");
    await db.update("quotes", id, { status: "Aceita" });

    const statusId = (await statusIdByTitle(db, "Proposta aceita")) ?? (await statusIdByTitle(db, "Negociacao"));
    if (statusId) await db.exec("update green.leads set status_id=$2, updated_by=$3 where id=$1", [quote.lead_id, statusId, userId]);
    await addSystemInteraction(db, quote.lead_id, "Cotação aceita", "Cotação marcada como aceita. A venda ainda precisa ser criada.", userId);
  });
}

export async function convertToSale(database: Db, id: number, userId: number): Promise<number> {
  return database.tx(async (db) => {
    await lockQuote(db, id);
    const quote = await getQuote(db, id);
    if (!quote) throw new BusinessError("Cotacao invalida.");
    if (quote.status !== "Aceita") throw new BusinessError("Aceite a cotacao antes de converter em venda.");

    const optionId = await resolveOptionId(db, quote);
    const option = optionId
      ? await db.one(
          `select o.*, p.name as plan_registered_name from green.quote_options o left join green.plans p on p.id=o.plan_id and not p.deleted
            where o.id=$1 and o.quote_id=$2 and not o.deleted`,
          [optionId, id],
        )
      : null;
    const lead = await getLead(db, quote.lead_id);
    if (!option || !lead || !lead.client_id || !Number(option.monthly_value)) throw new BusinessError("Opcao selecionada incompleta para venda.");

    // D-006: o PHP criava uma venda nova a cada clique. A trava acima + esta checagem impedem a duplicação.
    const existing = await db.one("select sale_code from green.sales where quote_id=$1 and not deleted and status not in ('Cancelada','Estornada') limit 1", [id]);
    if (existing) throw new BusinessError(`Esta cotação já foi convertida na venda ${existing.sale_code}.`, 409);

    const date = await today(db);
    const saleId = await db.insert("sales", {
      lead_id: quote.lead_id,
      quote_id: id,
      quote_option_id: option.id,
      client_id: lead.client_id,
      operator_id: option.operator_id || null,
      plan_id: option.plan_id || null,
      plan_name: option.plan_registered_name || option.plan_name || null,
      sale_date: date,
      sale_value: option.monthly_value,
      consultant_id: lead.owner_id || userId,
      status: "Vendida",
      implantation_status: "pendente",
      notes: `Venda gerada a partir da cotacao ${quote.quote_code || `#${id}`}.`,
      created_by: userId,
      updated_by: userId,
    });
    await db.update("sales", saleId, { sale_code: `SALE-${date.slice(0, 4)}-${String(saleId).padStart(6, "0")}` });
    await ensureChecklist(db, saleId, userId);
    await markLeadAsSold(db, quote.lead_id, userId);
    await addSystemInteraction(db, quote.lead_id, "Venda criada", "Lead convertido em venda.", userId);
    await audit(db, "quote", id, "quote_converted_to_sale", null, { sale_id: saleId, quote_option_id: option.id }, userId);
    return saleId;
  });
}
