/** Porte de Green_sales e do checklist de implantação (R027–R029, R034–R044). */
import { Decimal } from "decimal.js";
import {
  can, digits, multiplierText, normalizeDocument, normalizeEmail, normalizePhone,
  parseDate, parseMoney, round, text, toInt,
} from "@green/domain";
import { likeTerm, Where, type Db, type Row } from "../db";
import { BusinessError, notFound } from "../errors";
import { audit, logChanges, withoutFields } from "./audit";
import { appliedRule, cancelFutureInstallments, cancellationImpact, CANCELLED_SALE, criterionLabel, generateFromGrade, listInstallments, resolutionNotes, resolveCommission, today } from "./commissions";
import { getRule } from "./grades";
import { findExistingClient, flagClientMatches, type Incoming } from "./identity";
import { agendaVersion, checkAgenda, once, type Outcome } from "./operations";
import { addSystemInteraction, clientCode, getLead, pageLeads } from "./leads";
import { checklist, ensureChecklist, isImplanted, syncImplantation } from "./implantation";
import { COMMISSION_NOTE, listQuotes, listSales } from "./queries";
import { closeRenewalTasks } from "./renewals";
import { clientWhere, financeWhere, guardClient, guardFinance, guardSale, leadWhere, requireAssignee, teamOf } from "./scope";
import { markLeadAsSold } from "./status";
import type { Viewer } from "../viewer";

type Input = Record<string, unknown>;

export const getSale = async (db: Db, viewer: Viewer, id: number): Promise<Row | null> =>
  id > 0 ? ((await listSales(db, viewer, { id }))[0] ?? null) : null;

// ---- Buscas do formulário (GET/POST) ----

const SEARCH_HITS = 30;

export async function searchLeads(db: Db, viewer: Viewer, term: unknown) {
  const { data: rows } = await pageLeads(db, viewer, { search: String(term ?? "").trim(), limit: SEARCH_HITS });
  return rows.map((l) => {
    const phone = l.phone_normalized || l.phone_original;
    return {
      id: l.id as number,
      text: [l.lead_code || `LEAD-${l.id}`, l.client_name, phone].filter(Boolean).join(" - "),
      client_id: l.client_id as number,
      client_name: l.client_name as string,
      phone: phone ?? null,
      current_operator_id: (l.current_operator_id as number) ?? 0,
      current_operator: l.operator_name,
      current_plan: l.current_plan_name,
      current_paid_value: l.current_paid_value,
      proposed_value: l.proposed_value,
      lead_code: l.lead_code,
      lives_qty: l.lives_qty,
      source_title: l.source_title,
    };
  });
}

const CLIENT_SELECT = `select c.*, ct.phone_normalized, ct.phone_original, ct.email from green.clients c
  left join lateral (select phone_normalized, phone_original, email from green.client_contacts
     where client_id=c.id and not deleted and is_primary order by id limit 1) ct on true`;

/** G42: a observação do cadastro (a que veio do sistema antigo) é do atendimento: quem não tem carteira não a lê. */
const clientCard = (viewer: Viewer, client: Row | null): Row | null => (client && viewer.scopes.carteira === "none" ? { ...client, notes: null } : client);

export async function searchClients(db: Db, viewer: Viewer, term: unknown) {
  const search = String(term ?? "").trim();
  const w = new Where();
  w.add(clientWhere(w, viewer));
  if (search) {
    const name = w.param(likeTerm(search));
    const numbers = w.param(likeTerm(digits(search) || search));
    const byContact = (condition: string) => `select sk.client_id from green.client_contacts sk where not sk.deleted and sk.is_primary and ${condition}`;
    w.add(`c.id in (
      select sc.id from green.clients sc where green.fold(sc.name) like green.fold(${name})
      union select sc.id from green.clients sc where sc.document_number like ${numbers}
      union ${byContact(`lower(sk.email) like lower(${name})`)}
      union ${byContact(`sk.phone_normalized like ${numbers}`)})`);
  }
  const rows = await db.query(`${CLIENT_SELECT} where not c.deleted${w.and()} order by green.fold(c.name), c.id limit ${SEARCH_HITS}`, w.params);
  return rows.map((c) => {
    const phone = c.phone_normalized || c.phone_original;
    return { id: c.id as number, text: [c.name, c.document_number, phone].filter(Boolean).join(" - "), document_number: c.document_number, phone: phone ?? null, email: c.email ?? null };
  });
}

// ---- Formulário ----

/** _model_from_lead: valores pré-preenchidos na conversão (nada é gravado). */
export async function modelFromLead(db: Db, viewer: Viewer, leadId: number): Promise<Row> {
  const lead = await getLead(db, viewer, leadId);
  if (!lead || !lead.client_id) throw new BusinessError("Lead invalido para conversao.");
  return {
    lead_id: lead.id,
    client_id: lead.client_id,
    operator_id: lead.current_operator_id,
    plan_name: lead.current_plan_name,
    // $lead->proposed_value ?: $lead->current_paid_value — "0.00" é verdadeiro no PHP; só o vazio cai no valor pago.
    sale_value: lead.proposed_value || lead.current_paid_value,
    sale_date: await today(db),
    status: "Vendida",
    implantation_status: "pendente",
  };
}

export async function saleForm(db: Db, viewer: Viewer, input: Input) {
  const id = toInt(input.id);
  const leadId = toInt(input.lead_id);
  let sale: Row | null = null;
  if (id) {
    sale = await getSale(db, viewer, id);
    if (!sale) throw notFound("Venda inválida.");
  } else if (leadId) {
    sale = await modelFromLead(db, viewer, leadId);
  }
  const linkedLead = toInt(sale?.lead_id) || leadId;
  const clientId = toInt(sale?.client_id);
  return {
    sale,
    // G34: o recálculo confere que as parcelas continuam como a tela as viu.
    agenda_version: id && can(viewer, "green_crm_view_commissions") ? await agendaVersion(db, id) : null,
    lead: linkedLead ? await getLead(db, viewer, linkedLead) : null,
    client: clientId ? clientCard(viewer, await db.one(`${CLIENT_SELECT} where not c.deleted and c.id=$1`, [clientId])) : null,
  };
}

/** Ficha da venda: cada conjunto sai conforme o que a pessoa pode ver. */
export async function saleRecord(db: Db, viewer: Viewer, id: number) {
  const sale = await getSale(db, viewer, id);
  if (!sale) throw notFound("Venda inválida.");
  const access = {
    commissions: can(viewer, "green_crm_view_commissions") && !!(await db.one(...financeProbe(viewer, id))),
    audit: can(viewer, "green_crm_view_audit"),
  };
  const lead = sale.lead_id ? await getLead(db, viewer, sale.lead_id, { archived: true }) : null;
  const trail = access.audit
    ? await db.query(
        `select a.*, nullif(trim(u.first_name || ' ' || u.last_name), '') as user_name from green.audit_logs a
           left join green.profiles u on u.id=a.user_id and not u.deleted
          where not a.deleted and a.entity_type='sale' and a.entity_id=$1 and ($2 or a.action not like 'commission%') order by a.id desc`,
        [id, access.commissions],
      )
    : [];
  return {
    sale,
    renewal: await renewalLinks(db, viewer, sale),
    client: clientCard(viewer, await db.one(`${CLIENT_SELECT} where not c.deleted and c.id=$1`, [sale.client_id])),
    lead: lead ? { id: lead.id, lead_code: lead.lead_code, owner_name: lead.owner_name, archived: !!lead.deleted } : null,
    ...(await checklist(db, viewer, id)),
    commissions: access.commissions ? await listInstallments(db, viewer, { sale_id: id }) : [],
    commission_rule: access.commissions ? await appliedRule(db, id) : null,
    // Sem alcance de carteira a venda sai sem as observações comerciais: a trilha também não as repete (G42).
    audit: viewer.scopes.carteira === "none" ? withoutFields(trail, ["notes"]) : trail,
    access,
  };
}

/** G31: o histórico da renovação, nos dois sentidos, só com o que a pessoa alcança. */
async function renewalLinks(db: Db, viewer: Viewer, sale: Row) {
  const own = sale.lead_id ? await db.one("select renewal_of_sale_id from green.leads where id=$1", [sale.lead_id]) : null;
  const previous = own?.renewal_of_sale_id ? await getSale(db, viewer, own.renewal_of_sale_id) : null;
  const w = new Where();
  const key = w.param(sale.id);
  w.add(leadWhere(w, viewer));
  const opportunity = await db.one(`select l.id, l.lead_code from green.leads l where l.renewal_of_sale_id=${key} and not l.deleted${w.and()} order by l.id desc limit 1`, w.params);
  const next = opportunity
    ? await db.one("select id from green.sales where lead_id=$1 and not deleted and status not in ('Cancelada','Estornada') order by id desc limit 1", [opportunity.id])
    : null;
  const later = next ? await getSale(db, viewer, next.id) : null;
  const short = (row: Row | null) => (row ? { id: row.id as number, sale_code: row.sale_code as string } : null);
  return { previous: short(previous), next: short(later), opportunity };
}

function financeProbe(viewer: Viewer, saleId: number): [string, unknown[]] {
  const w = new Where();
  const key = w.param(saleId);
  w.add(financeWhere(w, viewer));
  return [`select 1 from green.sales s where s.id=${key} and not s.deleted${w.and()}`, w.params];
}

// ---- Gravação ----

const SALE_STATUS = ["Vendida", "Implantacao pendente", "Implantada", "Cancelada", "Estornada"];
const oneOf = (value: unknown, allowed: string[], fallback: string) => (allowed.includes(String(value)) ? String(value) : fallback);

/** _create_quick_client: reaproveita o cadastro da mesma pessoa; contato dividido vira suspeita na triagem. */
async function quickClient(db: Db, viewer: Viewer, input: Input): Promise<number> {
  const userId = viewer.id;
  const name = String(input.quick_client_name ?? "").trim();
  if (!name) return 0;
  const document = normalizeDocument(input.quick_client_document);
  const phoneOriginal = String(input.quick_client_phone ?? "").trim();
  const phone = normalizePhone(phoneOriginal);
  const email = normalizeEmail(input.quick_client_email);
  const incoming: Incoming = { name, documentType: document.documentType, documentNumber: document.documentNumber, phone, email };
  const existing = await findExistingClient(db, incoming, viewer);
  if (existing) return existing.id;

  const clientId = await db.insert("clients", {
    client_type: document.documentType === "CNPJ" ? "PJ" : document.documentType === "CPF" ? "PF" : "NAO_INFORMADO",
    name,
    document_type: document.documentType,
    document_number: document.documentNumber || null,
    status: "Ativo",
    created_by: userId,
    updated_by: userId,
  });
  await db.exec("update green.clients set client_code=$2 where id=$1", [clientId, clientCode((await today(db)).slice(0, 4), clientId)]);
  if (phone || email) {
    await db.insert("client_contacts", {
      client_id: clientId, phone_original: phoneOriginal || null, phone_normalized: phone, email, is_primary: true, created_by: userId, updated_by: userId,
    });
  }
  await flagClientMatches(db, incoming, { clientId, leadId: toInt(input.lead_id) || null, origin: "venda" });
  return clientId;
}

function notesWithManualFields(notes: string, input: Input): string {
  const lines: string[] = [];
  const multiplier = String(input.total_commission_multiplier ?? "").trim();
  const bonus = String(input.bonus_amount ?? "").trim();
  if (multiplier) lines.push(`Multiplicador de comissao total informado: ${multiplier}`);
  if (bonus) lines.push(`Bonus informado: ${bonus}`);
  return lines.length ? `${notes}\n\n${lines.join("\n")}`.trim() : notes;
}

const AUDITED = [
  "lead_id", "quote_id", "quote_option_id", "client_id", "operator_id", "plan_id", "plan_name", "sale_date", "sale_value",
  "commission_grade_id", "implantation_date", "fidelity_until", "contract_number", "consultant_id", "implantation_owner_id", "status", "implantation_status", "notes",
];

const cancellationDetails = ({ cancelled, overdueKept }: { cancelled: number; overdueKept: number }) =>
  [
    cancelled ? `${cancelled} parcela(s) futura(s) cancelada(s).` : "",
    overdueKept ? `${overdueKept} vencida(s) em aberto mantida(s) para conferência.` : "",
  ].filter(Boolean).map((n) => ` ${n}`).join("");

async function requireQuoteLink(
  db: Db, viewer: Viewer,
  { quoteId, optionId, leadId, saleId }: { quoteId: number | null; optionId: number | null; leadId: number | null; saleId: number },
): Promise<void> {
  const quote = quoteId ? (await listQuotes(db, viewer, { id: quoteId }))[0] : undefined;
  if (!quote || quote.lead_id !== leadId) throw new BusinessError("Cotação inválida.");
  if (optionId && !(await db.one("select 1 from green.quote_options where id=$1 and quote_id=$2 and not deleted", [optionId, quoteId]))) {
    throw new BusinessError("Cotação inválida.");
  }
  await db.query("select id from green.quotes where id=$1 for update", [quoteId]);
  const other = await db.one("select 1 from green.sales where quote_id=$1 and id<>$2 and not deleted and status not in ('Cancelada','Estornada')", [quoteId, saleId]);
  if (other) throw new BusinessError("Esta cotação já foi convertida em outra venda.", 409);
}

/** Venda nova por qualquer caminho (formulário ou cotação): mesmo código, checklist e auditoria. */
export async function createSale(db: Db, data: Row, userId: number): Promise<number> {
  const id = await db.insert("sales", { ...data, commission_status: "comissao_nao_configurada", created_by: userId });
  const year = (await today(db)).slice(0, 4);
  await db.update("sales", id, { sale_code: `SALE-${year}-${String(id).padStart(6, "0")}` });
  await ensureChecklist(db, id, userId);
  await logChanges(db, "sale", id, {}, Object.fromEntries(AUDITED.map((k) => [k, data[k] ?? null])), userId, "sale_created");
  return id;
}

/** Parcelas pela grade, com a mesma frase em qualquer caminho. Sem grade, a venda fica na fila do financeiro. */
export async function applyGrade(db: Db, saleId: number, gradeId: number, userId: number): Promise<string> {
  const result = await generateFromGrade(db, saleId, gradeId, userId);
  if (result.status === "ok") return `Venda salva. ${result.count} parcela(s) de comissão gerada(s) (multiplicador ${multiplierText(result.multiplier ?? 0)}).${result.details}`;
  if (result.status === "no_version") return "Venda salva, mas nenhuma versão da grade vigente na data da venda. Configure a comissão manualmente.";
  return "Venda salva, mas nenhuma regra de comissão encontrada para esta venda. Configure manualmente.";
}

/** Oportunidade ganha: só a venda leva a Vendido. */
export async function registerWin(db: Db, leadId: number, userId: number): Promise<void> {
  await markLeadAsSold(db, leadId, userId);
  // Venda de uma renovação encerra o retorno do contrato anterior.
  const previous = (await db.one("select renewal_of_sale_id from green.leads where id=$1", [leadId]))?.renewal_of_sale_id;
  if (previous) await closeRenewalTasks(db, previous, "concluida", userId);
  await addSystemInteraction(db, leadId, "Venda criada", "Lead convertido em venda.", userId);
}

/** canRecalculate: trocar a grade de uma venda que já tem parcelas é um recálculo. */
export async function saveSale(database: Db, viewer: Viewer, input: Input, { canRecalculate = false } = {}): Promise<{ id: number; message: string }> {
  const userId = viewer.id;
  // Sem ver comissões, a pessoa não escolhe grade nem mexe no que foi registrado sobre elas.
  const seesCommissions = can(viewer, "green_crm_view_commissions");
  return database.tx(async (db) => {
    const id = toInt(input.id);
    const old = id ? await guardSale(db, viewer, id, { lock: true }) : null;

    // Venda nova repetida (clique duplo, reenvio): devolve a que já nasceu, antes de criar cliente rápido.
    const requestId = id ? null : String(input.request_id ?? "").trim().slice(0, 64) || null;
    if (requestId) {
      await db.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`sale:${requestId}`]);
      const made = await db.one("select id from green.sales where request_id=$1 and created_by=$2 and not deleted", [requestId, userId]);
      if (made) return { id: made.id as number, message: "Esta venda já tinha sido registrada." };
    }

    const saleDate = parseDate(input.sale_date);
    // Campo de data não enviado fica como está: a tela só manda quando a pessoa muda.
    const implantationDate = input.implantation_date === undefined ? (old?.implantation_date ?? null) : parseDate(input.implantation_date);
    const fidelityUntil = parseDate(input.fidelity_until);
    const saleValue = parseMoney(input.sale_value);
    const planId = toInt(input.plan_id);
    const operatorId = toInt(input.operator_id);
    // F09: a implantação vem do checklist. O formulário só decide se a venda segue em vigor ou é cancelada.
    const asked = oneOf(input.status, SALE_STATUS, old?.status ?? "Vendida");
    const cancelled = CANCELLED_SALE.includes(asked);
    const wasCancelled = !!old && CANCELLED_SALE.includes(old.status);
    const kept = !!old && !cancelled && !wasCancelled;
    if (!cancelled && !(old && isImplanted(old)) && (input.status === "Implantada" || input.implantation_status === "implantada")) {
      throw new BusinessError("A implantação é concluída pelo checklist da venda.");
    }
    const status = cancelled ? asked : kept ? old!.status : "Vendida";
    const implantationStatus = cancelled ? "cancelada" : kept ? old!.implantation_status
      : wasCancelled || input.implantation_status === "pendente" ? "pendente" : "nao_iniciada";

    // Tudo numa transação: uma validação que falhe não deixa o cliente rápido órfão.
    let clientId = toInt(input.client_id);
    if (clientId) {
      if (clientId !== old?.client_id) await guardClient(db, viewer, clientId);
    } else {
      clientId = await quickClient(db, viewer, input);
    }
    if (!clientId) throw new BusinessError("Informe um cliente existente ou crie um cliente rapido.");
    if (!saleDate) throw new BusinessError("Data da venda invalida.");
    if (saleValue === null || new Decimal(saleValue).lte(0)) throw new BusinessError("Valor da venda deve ser maior que zero.");
    if (!operatorId || !(await db.one("select 1 from green.operators where id=$1", [operatorId]))) throw new BusinessError("Selecione a operadora.");
    if (implantationStatus === "implantada" && !implantationDate) throw new BusinessError("Informe a data de implantacao.");
    if (implantationDate && implantationDate < saleDate) throw new BusinessError("A data de implantacao nao pode ser anterior a data da venda.");
    if (fidelityUntil && fidelityUntil <= saleDate) throw new BusinessError("A fidelidade deve ser posterior a data da venda.");

    let planName = String(input.plan_name ?? "").trim();
    if (!planName && planId) planName = (await db.one("select name from green.plans where id=$1", [planId]))?.name ?? "";

    const leadId = toInt(input.lead_id) || null;
    const lead = leadId ? await getLead(db, viewer, leadId) : null;
    if (leadId && leadId !== old?.lead_id && !lead) throw new BusinessError("Lead invalido.");
    const consultantId = toInt(input.consultant_id) || old?.consultant_id || userId;
    if (consultantId !== userId && consultantId !== old?.consultant_id) await requireAssignee(db, viewer, consultantId, viewer.scopes.vendas);
    const gradeId = seesCommissions ? toInt(input.commission_grade_id) : 0;
    // Quem acompanha a implantação: só muda quando o pedido informa.
    const implantationOwner = input.implantation_owner_id === undefined ? (old?.implantation_owner_id ?? null) : toInt(input.implantation_owner_id) || null;
    if (implantationOwner && implantationOwner !== userId && implantationOwner !== old?.implantation_owner_id) {
      await requireAssignee(db, viewer, implantationOwner, viewer.scopes.vendas);
    }
    if (gradeId && !(await db.one("select 1 from green.commission_grades where id=$1", [gradeId]))) throw new BusinessError("Grade inválida.");

    // Cotação e opção são filhas da oportunidade: só ligam à venda se a pessoa as enxerga e se são desta oportunidade.
    const quoteId = input.quote_id === undefined ? (old?.quote_id ?? null) : toInt(input.quote_id) || null;
    const optionId = input.quote_option_id === undefined ? (old?.quote_option_id ?? null) : toInt(input.quote_option_id) || null;
    const relinked = quoteId !== (old?.quote_id ?? null) || optionId !== (old?.quote_option_id ?? null);
    if ((relinked && (quoteId || optionId)) || (quoteId && leadId !== (old?.lead_id ?? null))) {
      await requireQuoteLink(db, viewer, { quoteId, optionId, leadId, saleId: id });
    }

    const data: Row = {
      lead_id: leadId,
      quote_id: quoteId,
      quote_option_id: optionId,
      client_id: clientId,
      operator_id: operatorId,
      plan_id: planId || null,
      plan_name: planName || null,
      sale_date: saleDate,
      sale_value: round(saleValue).toFixed(2),
      commission_grade_id: seesCommissions ? gradeId || null : (old?.commission_grade_id ?? null),
      implantation_date: implantationDate,
      fidelity_until: fidelityUntil,
      contract_number: text(input.contract_number),
      consultant_id: consultantId,
      implantation_owner_id: implantationOwner,
      team_id: old && consultantId === old.consultant_id ? old.team_id : (lead?.team_id ?? (await teamOf(db, consultantId))),
      status,
      implantation_status: implantationStatus,
      // Quem não vê as observações comerciais também não as apaga ao salvar.
      notes: viewer.scopes.carteira === "none" && old
        ? old.notes
        : seesCommissions
        ? notesWithManualFields(String(input.notes ?? "").trim(), input) || null
        : [String(input.notes ?? "").trim(), ...String(old?.notes ?? "").split("\n").filter((line) => COMMISSION_NOTE.test(line))].filter(Boolean).join("\n") || null,
      updated_by: userId,
      deleted: false,
    };

    const hasInstallments = !!id && !!(await db.one(
      "select 1 from green.commission_installments where sale_id=$1 and not deleted and status <> 'Cancelado' limit 1", [id]));
    const gradeChanged = !!gradeId && (!id || (old?.commission_grade_id ?? 0) !== gradeId);
    if (gradeChanged && hasInstallments && !cancelled && !canRecalculate) {
      throw new BusinessError("Trocar a grade desta venda recalcula as comissões: é preciso a permissão de recalcular.", 403);
    }

    let saveId = id;
    if (id) {
      await db.update("sales", id, data);
      await ensureChecklist(db, id, userId);
      await logChanges(db, "sale", id, old!, Object.fromEntries(AUDITED.map((k) => [k, data[k]])), userId, "sale_updated");
    } else {
      saveId = await createSale(db, { ...data, request_id: requestId }, userId);
    }

    // Venda reativada volta a valer o que o checklist mostra.
    if (wasCancelled && !cancelled) await syncImplantation(db, saveId, userId);

    // Só gera na criação ou quando a grade muda: venda existente não muda sozinha.
    let message = "Venda salva com sucesso.";
    if (cancelled) {
      // Só na passagem para cancelada: ajustes lançados depois continuam valendo.
      if (!wasCancelled) {
        await closeRenewalTasks(db, saveId, "cancelada", userId);
        const details = cancellationDetails(await cancelFutureInstallments(db, saveId, userId));
        if (seesCommissions) message += details;
      }
    } else if (gradeChanged) {
      message = await applyGrade(db, saveId, gradeId, userId);
    } else if (seesCommissions && hasInstallments && !wasCancelled && !new Decimal(old!.sale_value).equals(data.sale_value)) {
      message += " O valor da venda mudou: use Recalcular comissão para atualizar as parcelas.";
    }
    if (wasCancelled && !cancelled) message += " Venda reativada: as parcelas canceladas não voltam sozinhas, gere ou recalcule as comissões.";

    // Venda cancelada não registra ganho novo; editar uma venda ativa também não.
    if (leadId && !cancelled && (!id || wasCancelled || leadId !== old?.lead_id)) {
      if (id) await markLeadAsSold(db, leadId, userId);
      else await registerWin(db, leadId, userId);
    }
    return { id: saveId, message };
  });
}

export async function cancelSale(database: Db, viewer: Viewer, id: number): Promise<string> {
  return database.tx(async (db) => {
    const sale = await guardSale(db, viewer, id, { lock: true, message: "Venda invalida." });
    await db.update("sales", id, { status: "Cancelada", implantation_status: "cancelada", updated_by: viewer.id });
    await closeRenewalTasks(db, id, "cancelada", viewer.id);
    if (sale.status !== "Cancelada") {
      await audit(db, "sale", id, "sale_cancelled", { status: sale.status, implantation_status: sale.implantation_status }, { status: "Cancelada" }, viewer.id);
    }
    const details = cancellationDetails(await cancelFutureInstallments(db, id, viewer.id));
    return `Venda cancelada com sucesso.${can(viewer, "green_crm_view_commissions") ? details : ""}`;
  });
}

// ---- Prévia e recálculo ----

export async function previewCommission(db: Db, input: Input) {
  const gradeId = toInt(input.commission_grade_id);
  if (!gradeId) return { status: "no_grade", message: "Selecione uma grade para ver a previsão.", rows: [] };

  const saleDate = parseDate(input.sale_date) ?? (await today(db));
  const operatorId = toInt(input.operator_id);
  const planId = toInt(input.plan_id);
  const operator = operatorId ? await db.one("select name from green.operators where id=$1", [operatorId]) : null;
  const plan = planId ? await db.one("select product_type from green.plans where id=$1", [planId]) : null;
  const resolved = await resolveCommission(db, {
    gradeId, saleValue: parseMoney(input.sale_value) ?? "0", saleDate, operatorId,
    operatorName: operator?.name ?? null, productType: plan?.product_type ?? null, planId,
  });

  if (resolved.status === "no_version") {
    const [y, m, d] = saleDate.split("-");
    return { status: "no_version", message: `Nenhuma versão da grade vigente em ${d}/${m}/${y}.`, rows: [] };
  }
  if (resolved.status !== "ok") return { status: "no_rule", message: "Nenhuma regra de comissão encontrada para esta operadora/produto nesta versão.", rows: [] };

  const rows = resolved.schedule.map((item) => ({
    installment_no: item.installment_no,
    label: item.installment_label || `${item.installment_no}ª`,
    competence: `${String(item.due_month).padStart(2, "0")}/${item.due_year}`,
    rate: item.commission_rate,
    expected: item.expected_amount ?? "0.00",
  }));
  const version = resolved.version!;
  const rule = (await getRule(db, resolved.rule!.id))!;
  return {
    status: "ok",
    version_name: version.version_name as string,
    multiplier: resolved.multiplier,
    message: `${rows.length} parcela(s) prevista(s).`,
    rows,
    // G32: o que foi aplicado, para conferir antes de gravar.
    valid_from: version.valid_from as string | null,
    valid_until: version.valid_until as string | null,
    rule: {
      operator: (rule.operator_display_name ?? null) as string | null,
      product: (rule.product_name ?? rule.plan_registered_name ?? rule.product_type ?? null) as string | null,
      criterion: criterionLabel(resolved.rule!),
    },
    total: rows.reduce((sum, row) => sum.plus(row.expected), new Decimal(0)).toFixed(2),
    notes: resolutionNotes(resolved),
  };
}

export async function recalculateCommission(database: Db, viewer: Viewer, id: number, input: Input): Promise<Outcome> {
  const userId = viewer.id;
  return database.tx(async (db) => {
    const sale = await guardFinance(db, viewer, id, { lock: true });
    return once(db, viewer, input, "recalculate", id, async () => {
      if (!sale.commission_grade_id) throw new BusinessError("Esta venda não tem grade de comissão definida.");
      await checkAgenda(db, id, input);
      const result = await generateFromGrade(db, id, sale.commission_grade_id, userId);
      await db.exec("insert into green.audit_logs (entity_type, entity_id, action, new_data, user_id) values ('sale',$1,'commission_recalculated',$2,$3)",
        [id, JSON.stringify(result), userId]);
      return {
        message: result.status === "ok"
          ? `${result.count} parcela(s) recalculada(s). Parcelas já recebidas foram preservadas.${result.details}`
          : "Recalculado, mas nenhuma regra compatível foi encontrada. Configure manualmente.",
      };
    });
  });
}

/** G34: o que muda se a venda for cancelada, para conferir antes de confirmar. Nada é gravado. */
export async function cancelImpact(db: Db, viewer: Viewer, id: number) {
  await guardSale(db, viewer, id, { message: "Venda invalida." });
  const tasks = await db.one(
    "select count(*)::int as n from green.tasks where sale_id=$1 and purpose='renovacao' and not deleted and status in ('aberta','em_andamento')",
    [id],
  );
  const finance = can(viewer, "green_crm_view_commissions") && !!(await db.one(...financeProbe(viewer, id)));
  return { renewal_tasks: tasks!.n as number, commissions: finance ? await cancellationImpact(db, id) : null };
}
