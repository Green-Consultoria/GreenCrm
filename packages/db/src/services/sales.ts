/** Porte de Green_sales e do checklist de implantação (R027–R029, R034–R044). */
import { Decimal } from "decimal.js";
import {
  CHECKLIST_ITEMS, CHECKLIST_STATUSES, digits, multiplierText, normalizeDocument, normalizeEmail, normalizePhone,
  parseDate, parseMoney, round, text, toInt,
} from "@green/domain";
import type { Db, Row } from "../db";
import { BusinessError, notFound } from "../errors";
import { audit, logChanges } from "./audit";
import { statusIdByTitle } from "./catalog";
import { cancelFutureInstallments, CANCELLED_SALE, generateFromGrade, resolveCommission, today } from "./commissions";
import { addSystemInteraction, clientCode, findExistingClient, getLead, listLeads } from "./leads";
import { listSales } from "./queries";

type Input = Record<string, unknown>;

export const getSale = async (db: Db, id: number): Promise<Row | null> => (id > 0 ? ((await listSales(db, { id }))[0] ?? null) : null);

// ---- Buscas do formulário (GET/POST) ----

export async function searchLeads(db: Db, term: unknown) {
  const rows = await listLeads(db, { search: String(term ?? "").trim() });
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
    };
  });
}

const CLIENT_SELECT = `select c.*, ct.phone_normalized, ct.phone_original, ct.email from green.clients c
  left join lateral (select phone_normalized, phone_original, email from green.client_contacts
     where client_id=c.id and not deleted and is_primary order by id limit 1) ct on true`;

export async function searchClients(db: Db, term: unknown) {
  const search = String(term ?? "").trim();
  const numbers = digits(search) || search;
  const rows = search
    ? await db.query(
        `${CLIENT_SELECT} where not c.deleted and (green.contains(c.name,$1) or green.contains(ct.email,$1)
           or green.contains(c.document_number,$2) or green.contains(ct.phone_normalized,$2)) order by green.fold(c.name), c.id`,
        [search, numbers],
      )
    : await db.query(`${CLIENT_SELECT} where not c.deleted order by green.fold(c.name), c.id`);
  return rows.map((c) => {
    const phone = c.phone_normalized || c.phone_original;
    return { id: c.id as number, text: [c.name, c.document_number, phone].filter(Boolean).join(" - "), document_number: c.document_number, phone: phone ?? null, email: c.email ?? null };
  });
}

// ---- Formulário ----

/** _model_from_lead: valores pré-preenchidos na conversão (nada é gravado). */
export async function modelFromLead(db: Db, leadId: number): Promise<Row> {
  const lead = await getLead(db, leadId);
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

export async function saleForm(db: Db, input: Input) {
  const id = toInt(input.id);
  const leadId = toInt(input.lead_id);
  let sale: Row | null = null;
  if (id) {
    sale = await getSale(db, id);
    if (!sale) throw notFound("Venda inválida.");
  } else if (leadId) {
    sale = await modelFromLead(db, leadId);
  }
  const linkedLead = toInt(sale?.lead_id) || leadId;
  const clientId = toInt(sale?.client_id);
  return {
    sale,
    lead: linkedLead ? await getLead(db, linkedLead) : null,
    client: clientId ? await db.one(`${CLIENT_SELECT} where not c.deleted and c.id=$1`, [clientId]) : null,
  };
}

// ---- Gravação ----

const SALE_STATUS = ["Vendida", "Implantacao pendente", "Implantada", "Cancelada", "Estornada"];
const IMPLANTATION = ["nao_iniciada", "pendente", "em_andamento", "implantada", "cancelada"];
const oneOf = (value: unknown, allowed: string[], fallback: string) => (allowed.includes(String(value)) ? String(value) : fallback);

/** _create_quick_client: reaproveita cliente por documento, telefone ou e-mail. */
async function quickClient(db: Db, input: Input, userId: number): Promise<number> {
  const name = String(input.quick_client_name ?? "").trim();
  if (!name) return 0;
  const document = normalizeDocument(input.quick_client_document);
  const phoneOriginal = String(input.quick_client_phone ?? "").trim();
  const phone = normalizePhone(phoneOriginal);
  const email = normalizeEmail(input.quick_client_email);
  const existing = await findExistingClient(db, document, phone, email);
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

export async function ensureChecklist(db: Db, saleId: number, userId: number): Promise<void> {
  for (const [key, title] of CHECKLIST_ITEMS) {
    await db.exec(
      `insert into green.sale_implantation_checklist (sale_id, item_key, title, status, created_by, updated_by)
       values ($1,$2,$3,'pendente',$4,$4) on conflict (sale_id, item_key, deleted) do nothing`,
      [saleId, key, title, userId],
    );
  }
}

export async function markLeadAsSold(db: Db, leadId: number, userId: number): Promise<void> {
  const statusId = await statusIdByTitle(db, "Vendido");
  if (!statusId) return;
  await db.exec("update green.leads set status_id=$2, updated_by=$3 where id=$1", [leadId, statusId, userId]);
}

const AUDITED = [
  "lead_id", "quote_id", "quote_option_id", "client_id", "operator_id", "plan_id", "plan_name", "sale_date", "sale_value",
  "commission_grade_id", "implantation_date", "fidelity_until", "contract_number", "consultant_id", "status", "implantation_status", "notes",
];

const cancellationDetails = ({ cancelled, overdueKept }: { cancelled: number; overdueKept: number }) =>
  [
    cancelled ? `${cancelled} parcela(s) futura(s) cancelada(s).` : "",
    overdueKept ? `${overdueKept} vencida(s) em aberto mantida(s) para conferência.` : "",
  ].filter(Boolean).map((n) => ` ${n}`).join("");

/** canRecalculate: trocar a grade de uma venda que já tem parcelas é um recálculo. */
export async function saveSale(database: Db, input: Input, userId: number, { canRecalculate = false } = {}): Promise<{ id: number; message: string }> {
  return database.tx(async (db) => {
    const id = toInt(input.id);
    const old = id ? await getSale(db, id) : null;
    if (id && !old) throw notFound("Venda inválida.");

    const saleDate = parseDate(input.sale_date);
    const implantationDate = parseDate(input.implantation_date);
    const fidelityUntil = parseDate(input.fidelity_until);
    const saleValue = parseMoney(input.sale_value);
    const planId = toInt(input.plan_id);
    const operatorId = toInt(input.operator_id);
    const implantationStatus = oneOf(input.implantation_status, IMPLANTATION, "nao_iniciada");

    // Tudo numa transação: uma validação que falhe não deixa o cliente rápido órfão.
    let clientId = toInt(input.client_id);
    if (clientId) {
      if (!(await db.one("select 1 from green.clients where id=$1 and not deleted", [clientId]))) throw new BusinessError("Cliente inválido.");
    } else {
      clientId = await quickClient(db, input, userId);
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
    if (leadId && !(await db.one("select 1 from green.leads where id=$1", [leadId]))) throw new BusinessError("Lead invalido.");
    const gradeId = toInt(input.commission_grade_id);
    if (gradeId && !(await db.one("select 1 from green.commission_grades where id=$1", [gradeId]))) throw new BusinessError("Grade inválida.");

    const data: Row = {
      lead_id: leadId,
      quote_id: toInt(input.quote_id) || null,
      quote_option_id: toInt(input.quote_option_id) || null,
      client_id: clientId,
      operator_id: operatorId,
      plan_id: planId || null,
      plan_name: planName || null,
      sale_date: saleDate,
      sale_value: round(saleValue).toFixed(2),
      commission_grade_id: gradeId || null,
      implantation_date: implantationDate,
      fidelity_until: fidelityUntil,
      contract_number: text(input.contract_number),
      consultant_id: toInt(input.consultant_id) || userId,
      status: oneOf(input.status, SALE_STATUS, "Vendida"),
      implantation_status: implantationStatus,
      notes: notesWithManualFields(String(input.notes ?? "").trim(), input) || null,
      updated_by: userId,
      deleted: false,
    };

    const hasInstallments = !!id && !!(await db.one(
      "select 1 from green.commission_installments where sale_id=$1 and not deleted and status <> 'Cancelado' limit 1", [id]));
    const gradeChanged = !!gradeId && (!id || (old?.commission_grade_id ?? 0) !== gradeId);
    const cancelled = CANCELLED_SALE.includes(data.status);
    const wasCancelled = !!old && CANCELLED_SALE.includes(old.status);
    if (gradeChanged && hasInstallments && !cancelled && !canRecalculate) {
      throw new BusinessError("Trocar a grade desta venda recalcula as comissões: é preciso a permissão de recalcular.", 403);
    }

    let saveId = id;
    if (id) {
      await db.update("sales", id, data);
    } else {
      saveId = await db.insert("sales", { ...data, created_by: userId });
      const year = (await today(db)).slice(0, 4);
      await db.update("sales", saveId, { sale_code: `SALE-${year}-${String(saveId).padStart(6, "0")}` });
    }
    await ensureChecklist(db, saveId, userId);
    await logChanges(db, "sale", saveId, old ?? {}, Object.fromEntries(AUDITED.map((k) => [k, data[k]])), userId, id ? "sale_updated" : "sale_created");

    // Só gera na criação ou quando a grade muda: venda existente não muda sozinha.
    let message = "Venda salva com sucesso.";
    if (cancelled) {
      // Só na passagem para cancelada: ajustes lançados depois continuam valendo.
      if (!wasCancelled) message += cancellationDetails(await cancelFutureInstallments(db, saveId, userId));
    } else if (gradeChanged) {
      const result = await generateFromGrade(db, saveId, gradeId, userId);
      if (result.status === "ok") message = `Venda salva. ${result.count} parcela(s) de comissão gerada(s) (multiplicador ${multiplierText(result.multiplier ?? 0)}).${result.details}`;
      else if (result.status === "no_version") message = "Venda salva, mas nenhuma versão da grade vigente na data da venda. Configure a comissão manualmente.";
      else message = "Venda salva, mas nenhuma regra de comissão encontrada para esta venda. Configure manualmente.";
    } else if (hasInstallments && !wasCancelled && !new Decimal(old!.sale_value).equals(data.sale_value)) {
      message += " O valor da venda mudou: use Recalcular comissão para atualizar as parcelas.";
    }
    if (wasCancelled && !cancelled) message += " Venda reativada: as parcelas canceladas não voltam sozinhas, gere ou recalcule as comissões.";

    if (leadId) {
      await markLeadAsSold(db, leadId, userId);
      if (!id) await addSystemInteraction(db, leadId, "Venda criada", "Lead convertido em venda.", userId);
    }
    return { id: saveId, message };
  });
}

export async function cancelSale(database: Db, id: number, userId: number): Promise<string> {
  return database.tx(async (db) => {
    const sale = await db.one("select status, implantation_status from green.sales where id=$1 and not deleted for update", [id]);
    if (!sale) throw new BusinessError("Venda invalida.");
    await db.update("sales", id, { status: "Cancelada", implantation_status: "cancelada", updated_by: userId });
    if (sale.status !== "Cancelada") await audit(db, "sale", id, "sale_cancelled", sale, { status: "Cancelada" }, userId);
    return `Venda cancelada com sucesso.${cancellationDetails(await cancelFutureInstallments(db, id, userId))}`;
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
  return { status: "ok", version_name: resolved.version!.version_name as string, multiplier: resolved.multiplier, message: `${rows.length} parcela(s) prevista(s).`, rows };
}

export async function recalculateCommission(database: Db, id: number, userId: number): Promise<string> {
  return database.tx(async (db) => {
    const sale = await getSale(db, id);
    if (!sale) throw notFound("Venda inválida.");
    if (!sale.commission_grade_id) throw new BusinessError("Esta venda não tem grade de comissão definida.");
    const result = await generateFromGrade(db, id, sale.commission_grade_id, userId);
    await db.exec("insert into green.audit_logs (entity_type, entity_id, action, new_data, user_id) values ('sale',$1,'commission_recalculated',$2,$3)",
      [id, JSON.stringify(result), userId]);
    return result.status === "ok"
      ? `${result.count} parcela(s) recalculada(s). Parcelas já recebidas foram preservadas.${result.details}`
      : "Recalculado, mas nenhuma regra compatível foi encontrada. Configure manualmente.";
  });
}

// ---- Checklist de implantação ----

const CHECKLIST_SELECT = `select k.*, nullif(trim(u.first_name || ' ' || u.last_name), '') as completed_by_name
  from green.sale_implantation_checklist k left join green.profiles u on u.id=k.completed_by`;
const ORDER = CHECKLIST_ITEMS.map(([key]) => key);

export async function checklist(db: Db, saleId: number, userId: number) {
  const sale = await getSale(db, saleId);
  if (!sale) throw notFound("Venda não encontrada.");
  await ensureChecklist(db, saleId, userId);
  const items = await db.query(`${CHECKLIST_SELECT} where not k.deleted and k.sale_id=$1 order by array_position($2::text[], k.item_key::text), k.id`, [saleId, ORDER]);
  const completed = items.filter((i) => i.status === "concluido").length;
  return { items, progress: { completed, total: items.length || CHECKLIST_ITEMS.length } };
}

async function syncImplantation(db: Db, saleId: number, userId: number): Promise<void> {
  const sale = await db.one("select * from green.sales where id=$1 for update", [saleId]);
  if (!sale || ["Cancelada", "Estornada"].includes(sale.status)) return;
  const items = await db.query("select item_key, status from green.sale_implantation_checklist where sale_id=$1 and not deleted", [saleId]);
  const finished = items.some((i) => i.item_key === "implantacao_concluida" && i.status === "concluido");
  const started = items.some((i) => i.status !== "pendente");
  const data: Row = { updated_by: userId };
  if (finished) {
    data.status = "Implantada";
    data.implantation_status = "implantada";
    if (!sale.implantation_date) data.implantation_date = await today(db);
  } else {
    data.implantation_status = started ? "em_andamento" : "pendente";
    if (sale.status === "Implantada") data.status = "Implantacao pendente";
  }
  await db.update("sales", saleId, data);
}

export async function updateChecklistItem(database: Db, id: number, statusInput: unknown, notes: unknown, userId: number): Promise<number> {
  return database.tx(async (db) => {
    const item = await db.one(
      `select k.* from green.sale_implantation_checklist k join green.sales s on s.id=k.sale_id and not s.deleted
        where k.id=$1 and not k.deleted for update of k`,
      [id],
    );
    if (!item) throw new BusinessError("Item de implantação inválido.");
    const status = String(statusInput ?? "");
    if (!Object.hasOwn(CHECKLIST_STATUSES, status)) throw new BusinessError("Status de implantação inválido.");
    await db.exec(
      `update green.sale_implantation_checklist set status=$2, notes=$3, updated_by=$4,
         completed_at=case when $2='concluido' then now() end, completed_by=case when $2='concluido' then $4::integer end
       where id=$1`,
      [id, status, text(notes), userId],
    );
    await syncImplantation(db, item.sale_id, userId);
    return item.sale_id as number;
  });
}
