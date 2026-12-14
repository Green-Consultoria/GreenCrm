/** Porte de Green_quotes (R045–R056). */
import { Decimal } from "decimal.js";
import { can, formatMoney, parseDate, parseMoney, QUOTE_STATUSES, round, text, toInt } from "@green/domain";
import type { Db, Row } from "../db";
import { BusinessError, notFound } from "../errors";
import type { Viewer } from "../viewer";
import { audit } from "./audit";
import { statusIdByTitle } from "./catalog";
import { today } from "./commissions";
import { addSystemInteraction, getLead, requireLead } from "./leads";
import { listQuotes } from "./queries";
import { applyGrade, createSale, registerWin } from "./sales";
import { teamOf } from "./scope";
import { getStatus, hasActiveSale, isWonStatus, transitionLead } from "./status";

type Input = Record<string, unknown>;

const FROZEN = "Cotação aceita: as condições ficam congeladas. Crie uma nova cotação para mudar valores.";

export const getQuote = async (db: Db, viewer: Viewer, id: number): Promise<Row | null> =>
  id > 0 ? ((await listQuotes(db, viewer, { id }))[0] ?? null) : null;

async function requireQuote(db: Db, viewer: Viewer, id: number): Promise<Row> {
  const quote = await getQuote(db, viewer, id);
  if (!quote) throw notFound("Cotacao invalida.");
  return quote;
}

export const listOptions = (db: Db, quoteId: number) =>
  db.query(
    `select o.*, op.name as operator_name, p.name as plan_registered_name, p.accommodation as plan_accommodation, p.valid_until as plan_valid_until
       from green.quote_options o
       left join green.operators op on op.id=o.operator_id and not op.deleted
       left join green.plans p on p.id=o.plan_id and not p.deleted
      where not o.deleted and o.quote_id=$1
      order by o.is_selected desc, o.monthly_value asc nulls first, o.id`,
    [quoteId],
  );

const rawOption = (db: Db, id: number) => db.one("select * from green.quote_options where id=$1 and not deleted", [id]);

/** A opção só existe para quem enxerga a cotação dela. */
export async function getOption(db: Db, viewer: Viewer, id: number): Promise<Row | null> {
  const option = id > 0 ? await rawOption(db, id) : null;
  return option && (await getQuote(db, viewer, option.quote_id)) ? option : null;
}

async function requireOption(db: Db, viewer: Viewer, id: number): Promise<{ option: Row; quote: Row }> {
  const option = id > 0 ? await rawOption(db, id) : null;
  const quote = option ? await getQuote(db, viewer, option.quote_id) : null;
  if (!option || !quote) throw new BusinessError("Opcao invalida.");
  return { option, quote };
}

/** Cotação de oportunidade excluída é histórico: aparece, mas não muda. */
const active = (quote: Row) => {
  if (quote.lead_archived) throw new BusinessError("A oportunidade desta cotação foi arquivada.", 409);
};

const editable = (quote: Row) => {
  active(quote);
  if (quote.status === "Aceita") throw new BusinessError(FROZEN, 409);
};

/** "Operadora - plano" e valor, como aparecem no histórico da cotação. */
async function describeOption(db: Db, id: number): Promise<{ name: string; value: string }> {
  const row = await db.one(
    `select op.name as operator_name, coalesce(p.name, o.plan_name) as plan_name, o.monthly_value
       from green.quote_options o left join green.operators op on op.id=o.operator_id left join green.plans p on p.id=o.plan_id where o.id=$1`,
    [id],
  );
  return { name: [row?.operator_name, row?.plan_name].filter(Boolean).join(" - ") || "Opção", value: formatMoney(row?.monthly_value) };
}

const record = (db: Db, quoteId: number, action: string, version: number, change: string, detail: string, userId: number, extra: Row = {}) =>
  audit(db, "quote", quoteId, action, null, { version, change, detail, ...extra }, userId);

/** G28: toda mudança de conteúdo vira uma versão nova, com o que mudou. */
async function revise(db: Db, quoteId: number, change: string, detail: string, userId: number): Promise<void> {
  const row = (await db.one("update green.quotes set version=version+1, updated_by=$2, updated_at=now() where id=$1 returning version", [quoteId, userId]))!;
  await record(db, quoteId, "quote_revised", row.version, change, detail, userId);
}

const REVISIONS = ["quote_revised", "quote_marked_sent", "quote_accepted"];

async function revisions(db: Db, quoteId: number) {
  const rows = await db.query(
    `select a.id, a.new_data, a.created_at, nullif(trim(u.first_name || ' ' || u.last_name), '') as user_name
       from green.audit_logs a left join green.profiles u on u.id=a.user_id
      where a.entity_type='quote' and a.entity_id=$1 and a.action = any($2) and not a.deleted order by a.id desc`,
    [quoteId, REVISIONS],
  );
  return rows.map(({ new_data, ...row }) => {
    const { version, change, detail } = JSON.parse(new_data as string) as Row;
    return { ...row, version, change, detail };
  });
}

/** Comparador (V de quote/:id). */
export async function quoteComparison(db: Db, viewer: Viewer, id: number) {
  const quote = await getQuote(db, viewer, id);
  if (!quote) return { quote: null, lead: null, options: [], revisions: [] };
  return { quote, lead: await getLead(db, viewer, quote.lead_id), options: await listOptions(db, id), revisions: await revisions(db, id) };
}

/** Banco e formulário escrevem número de formas diferentes: "800.00" e "800" são o mesmo valor. */
const same = (a: unknown, b: unknown) => {
  const [x, y] = [a ?? "", b ?? ""].map(String);
  return x === y || (x !== "" && y !== "" && Number(x) === Number(y));
};

const hasOption = (input: Input) => !!(toInt(input.operator_id) || toInt(input.plan_id) || text(input.plan_name) || text(input.monthly_value));

export async function saveQuote(database: Db, viewer: Viewer, input: Input): Promise<number> {
  const userId = viewer.id;
  return database.tx(async (db) => {
    const id = toInt(input.id);
    const leadId = toInt(input.lead_id);
    const lead = leadId ? await getLead(db, viewer, leadId) : null;
    if (!lead) throw new BusinessError("Lead não encontrado.");
    const old = id ? await requireQuote(db, viewer, id) : null;
    if (old) active(old);
    // A venda e o histórico apontam para a oportunidade da cotação: aceita ou convertida, ela não muda de dono.
    if (old && old.lead_id !== leadId && (old.status === "Aceita" || (await db.one("select 1 from green.sales where quote_id=$1 and not deleted limit 1", [id])))) {
      throw new BusinessError("Cotação aceita ou convertida em venda não muda de oportunidade.", 409);
    }

    // Aceitar é um comando: o formulário não entra nem sai de "Aceita".
    const current = String(old?.status ?? "Rascunho");
    const requested = String(input.status ?? "");
    const status = Object.hasOwn(QUOTE_STATUSES, requested) ? requested : current;
    if (status !== current && (status === "Aceita" || current === "Aceita")) {
      throw new BusinessError("Use a ação Aceitar: o aceite não se muda pelo formulário.", 409);
    }
    if (old && hasOption(input)) editable(old);
    const data: Row = {
      lead_id: leadId,
      client_id: lead.client_id || null,
      status,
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
    const written = hasOption(input) ? await writeOption(db, viewer, saveId, input) : null;
    if (old) {
      if (written?.change) await revise(db, saveId, written.change, written.detail, userId);
      else if ((old.valid_until ?? null) !== (data.valid_until ?? null) || (old.notes ?? null) !== (data.notes ?? null)) {
        await revise(db, saveId, "Dados alterados", "Validade ou observações", userId);
      }
    }
    return saveId;
  });
}

/** Grava a opção e diz o que mudou; quem chama decide se isso é uma revisão. */
async function writeOption(db: Db, viewer: Viewer, quoteId: number, input: Input): Promise<{ id: number; change: string; detail: string }> {
  const userId = viewer.id;
  const quote = await requireQuote(db, viewer, quoteId);
  editable(quote);
  const lead = await getLead(db, viewer, quote.lead_id);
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
  if (!id) {
    const created = await db.insert("quote_options", { ...data, created_by: userId });
    const added = await describeOption(db, created);
    return { id: created, change: "Opção adicionada", detail: `${added.name}: ${added.value}` };
  }
  const current = await rawOption(db, id);
  if (!current || current.quote_id !== quoteId) throw new BusinessError("Opcao invalida.");
  if (Object.entries(data).every(([key, value]) => key === "updated_by" || same(current[key], value))) return { id, change: "", detail: "" };
  const before = await describeOption(db, id);
  await db.update("quote_options", id, data);
  const now = await describeOption(db, id);
  return { id, change: "Opção alterada", detail: before.value === now.value ? `${now.name}: ${now.value}` : `${now.name}: ${before.value} para ${now.value}` };
}

export async function saveOption(database: Db, viewer: Viewer, input: Input): Promise<number> {
  const quoteId = toInt(input.quote_id);
  return database.tx(async (db) => {
    await lockQuote(db, quoteId);
    const written = await writeOption(db, viewer, quoteId, input);
    if (written.change) await revise(db, quoteId, written.change, written.detail, viewer.id);
    return written.id;
  });
}

export async function deleteOption(database: Db, viewer: Viewer, id: number): Promise<void> {
  await database.tx(async (db) => {
    const { option, quote } = await requireOption(db, viewer, id);
    editable(quote);
    const gone = await describeOption(db, id);
    await db.update("quote_options", id, { deleted: true, is_selected: false, updated_by: viewer.id });
    if (option.is_selected) await db.update("quotes", option.quote_id, { selected_option_id: null });
    await revise(db, quote.id, "Opção excluída", `${gone.name}: ${gone.value}`, viewer.id);
  });
}

async function applySelection(db: Db, id: number, quoteId: number): Promise<boolean> {
  const option = await rawOption(db, id);
  if (!option || option.quote_id !== quoteId) return false;
  await db.exec("update green.quote_options set is_selected=(id=$2) where quote_id=$1", [quoteId, id]);
  await db.update("quotes", quoteId, { selected_option_id: id });
  return true;
}

export async function selectOption(database: Db, viewer: Viewer, id: number): Promise<void> {
  await database.tx(async (db) => {
    const { quote } = await requireOption(db, viewer, id);
    active(quote);
    if (quote.selected_option_id !== id) editable(quote);
    await applySelection(db, id, quote.id);
  });
}

/** Só registra que a pessoa enviou por fora: o sistema não envia nada. */
export async function markAsSent(database: Db, viewer: Viewer, id: number): Promise<void> {
  await database.tx(async (db) => {
    await lockQuote(db, id);
    const quote = await requireQuote(db, viewer, id);
    editable(quote);
    await db.update("quotes", id, { status: "Enviada", sent_version: quote.version, updated_by: viewer.id });
    await record(db, id, "quote_marked_sent", quote.version, "Marcada como enviada", "", viewer.id);
  });
}

const lockQuote = (db: Db, id: number) => db.one("select id from green.quotes where id=$1 and not deleted for update", [id]);

/** `seenVersion` é a versão que a pessoa tinha na tela ao confirmar. */
export async function acceptQuote(database: Db, viewer: Viewer, id: number, postedOptionId: number, seenVersion = 0): Promise<void> {
  const userId = viewer.id;
  await database.tx(async (db) => {
    await lockQuote(db, id);
    const quote = await requireQuote(db, viewer, id);
    active(quote);
    // Repetir o aceite da mesma opção não registra nada de novo.
    if (quote.status === "Aceita") {
      if (!postedOptionId || postedOptionId === quote.selected_option_id) return;
      throw new BusinessError(FROZEN, 409);
    }
    if (seenVersion && seenVersion !== quote.version) throw new BusinessError("A cotação mudou enquanto a janela estava aberta. Confira e confirme de novo.", 409);
    const options = await listOptions(db, id);
    const optionId = postedOptionId || quote.selected_option_id || (options.length === 1 ? options[0]!.id : 0);
    if (!optionId && options.length > 1) throw new BusinessError("Há mais de uma opção: escolha qual foi aceita.", 422, { require_option: true });
    if (!optionId || !(await applySelection(db, optionId, id))) throw new BusinessError("Opcao invalida.");
    await db.update("quotes", id, { status: "Aceita", accepted_version: quote.version, updated_by: userId });
    const chosen = await describeOption(db, optionId);
    await record(db, id, "quote_accepted", quote.version, "Aceita", `${chosen.name}: ${chosen.value}`, userId, { option_id: optionId });

    // Oportunidade já vendida não volta no funil por causa de uma nova cotação.
    const lead = await requireLead(db, viewer, quote.lead_id, { lock: true });
    const statusId = (await statusIdByTitle(db, "Proposta aceita")) ?? (await statusIdByTitle(db, "Negociacao"));
    const current = lead.status_id ? await getStatus(db, lead.status_id) : null;
    if (statusId && !(current && isWonStatus(current)) && !(await hasActiveSale(db, lead.id))) await transitionLead(db, lead, statusId, "", userId);
    const label = `${quote.quote_code || `Cotação #${id}`} (versão ${quote.version}) marcada como aceita: ${chosen.name}, ${chosen.value}.`;
    await addSystemInteraction(db, quote.lead_id, "Cotação aceita", `${label} A venda ainda precisa ser criada.`, userId);
  });
}

export async function convertToSale(database: Db, viewer: Viewer, id: number, input: Input = {}): Promise<{ id: number; message: string }> {
  const userId = viewer.id;
  // Como no formulário: só escolhe grade quem vê comissões.
  const gradeId = can(viewer, "green_crm_view_commissions") ? toInt(input.commission_grade_id) : 0;
  return database.tx(async (db) => {
    await lockQuote(db, id);
    const quote = await requireQuote(db, viewer, id);
    if (quote.status !== "Aceita") throw new BusinessError("Aceite a cotacao antes de converter em venda.");

    const option = quote.selected_option_id
      ? await db.one(
          `select o.*, p.name as plan_registered_name from green.quote_options o left join green.plans p on p.id=o.plan_id and not p.deleted
            where o.id=$1 and o.quote_id=$2 and not o.deleted`,
          [quote.selected_option_id, id],
        )
      : null;
    const lead = await getLead(db, viewer, quote.lead_id);
    if (!option || !lead || !lead.client_id || !Number(option.monthly_value)) throw new BusinessError("Opcao selecionada incompleta para venda.");

    // D-006: o PHP criava uma venda nova a cada clique. A trava acima + esta checagem impedem a duplicação.
    const existing = await db.one("select id, sale_code from green.sales where quote_id=$1 and not deleted and status not in ('Cancelada','Estornada') limit 1", [id]);
    if (existing) throw new BusinessError(`Esta cotação já foi convertida na venda ${existing.sale_code}.`, 409, { sale_id: existing.id });

    if (gradeId && !(await db.one("select 1 from green.commission_grades where id=$1", [gradeId]))) throw new BusinessError("Grade inválida.");
    const consultant = lead.owner_id || userId;
    const saleId = await createSale(db, {
      lead_id: quote.lead_id,
      quote_id: id,
      quote_option_id: option.id,
      client_id: lead.client_id,
      operator_id: option.operator_id || null,
      plan_id: option.plan_id || null,
      plan_name: option.plan_registered_name || option.plan_name || null,
      sale_date: await today(db),
      sale_value: option.monthly_value,
      consultant_id: consultant,
      team_id: lead.team_id ?? (await teamOf(db, consultant)),
      status: "Vendida",
      implantation_status: "pendente",
      commission_grade_id: gradeId || null,
      notes: `Venda gerada a partir da cotacao ${quote.quote_code || `#${id}`}.`,
      updated_by: userId,
    }, userId);
    // Sem grade, nada é calculado: a venda aparece na fila do financeiro.
    const message = gradeId ? await applyGrade(db, saleId, gradeId, userId) : "Venda criada. Implantação pendente; a comissão aguarda a escolha da grade.";
    await registerWin(db, quote.lead_id, userId);
    await audit(db, "quote", id, "quote_converted_to_sale", null, { sale_id: saleId, quote_option_id: option.id }, userId);
    return { id: saleId, message };
  });
}
