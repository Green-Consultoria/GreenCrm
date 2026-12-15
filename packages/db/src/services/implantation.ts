/** G30: checklist de implantação. A conclusão sai dos itens obrigatórios (F09); reabrir exige justificativa. */
import {
  can, CHECKLIST_ITEMS, CHECKLIST_STATUSES, DEFAULT_REQUIRED_ITEMS, FINAL_ITEM, formatDate, itemSatisfied, parseDate, text, toInt,
} from "@green/domain";
import type { Database, Db, Row } from "../db";
import { BusinessError } from "../errors";
import { getSetting, saveSetting } from "../users";
import type { Viewer } from "../viewer";
import { audit } from "./audit";
import { CANCELLED_SALE, today } from "./commissions";
import { addSystemInteraction } from "./leads";
import { guardSale, requireAssignee } from "./scope";

const SETTING = "green_implantation_required";
const ORDER: string[] = CHECKLIST_ITEMS.map(([key]) => key);

export const isImplanted = (sale: Row) => sale.implantation_status === "implantada" || sale.status === "Implantada";

export async function requiredItems(db: Db): Promise<string[]> {
  const saved = await getSetting(db, SETTING);
  const keys = saved ? saved.split(",") : DEFAULT_REQUIRED_ITEMS;
  return ORDER.filter((key) => key === FINAL_ITEM || keys.includes(key));
}

/** Vale para as próximas mudanças de checklist: venda concluída não é reaberta por isso. */
export async function saveRequiredItems(database: Database, input: Record<string, unknown>, actorId: number): Promise<string[]> {
  const asked = Array.isArray(input.items) ? input.items.map(String) : [];
  if (asked.some((key) => !ORDER.includes(key))) throw new BusinessError("Item de implantação inválido.");
  return database.tx(async (db) => {
    const old = await requiredItems(db);
    await saveSetting(db, SETTING, ORDER.filter((key) => key === FINAL_ITEM || asked.includes(key)).join(","));
    const saved = await requiredItems(db);
    await audit(db, "settings", 0, "implantation_rules_saved", old, saved, actorId);
    return saved;
  });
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

const itemsOf = (db: Db, saleId: number, day: string) =>
  db.query(
    `select k.*, nullif(trim(u.first_name || ' ' || u.last_name), '') as completed_by_name,
            nullif(trim(a.first_name || ' ' || a.last_name), '') as assignee_name,
            coalesce(k.status='pendente' and k.due_date < $3::date, false) as overdue
       from green.sale_implantation_checklist k
       left join green.profiles u on u.id=k.completed_by
       left join green.profiles a on a.id=k.assignee_id
      where not k.deleted and k.sale_id=$1 order by array_position($2::text[], k.item_key::text), k.id`,
    [saleId, ORDER, day],
  );

const openTitles = (items: Row[], required: string[]) =>
  items.filter((item) => required.includes(item.item_key) && !itemSatisfied(item.item_key, item.status)).map((item) => item.title as string);

export async function checklist(db: Db, viewer: Viewer, saleId: number) {
  const sale = await guardSale(db, viewer, saleId, { message: "Venda não encontrada." });
  await ensureChecklist(db, saleId, viewer.id);
  const required = await requiredItems(db);
  // G42: a observação de um item é texto livre de quem opera a implantação; quem só consulta a venda (financeiro, direção) não a lê.
  const reads = can(viewer, "green_crm_manage_sales");
  const items = (await itemsOf(db, saleId, await today(db))).map((item) => ({ ...item, notes: reads ? item.notes : null, required: required.includes(item.item_key) }) as Row);
  const reopened = await db.query(
    `select a.created_at, a.old_data, a.new_data, nullif(trim(u.first_name || ' ' || u.last_name), '') as user_name
       from green.audit_logs a left join green.profiles u on u.id=a.user_id
      where not a.deleted and a.entity_type='sale' and a.entity_id=$1 and a.action='implantation_reopened' order by a.id desc`,
    [saleId],
  );
  return {
    items,
    progress: { completed: items.filter((i) => i.status === "concluido").length, total: items.length || CHECKLIST_ITEMS.length },
    missing: openTitles(items, required),
    implanted: isImplanted(sale),
    implantation_status: sale.implantation_status,
    cancelled: CANCELLED_SALE.includes(sale.status),
    reopenings: reopened.map((row) => ({
      created_at: row.created_at,
      user_name: row.user_name,
      reason: JSON.parse(row.new_data ?? "{}").reason ?? "",
      previous_date: JSON.parse(row.old_data ?? "{}").implantation_date ?? null,
    })),
  };
}

/** Conclui quando nada obrigatório falta. Cancelamento prevalece; venda concluída só muda pela reabertura. */
export async function syncImplantation(db: Db, saleId: number, userId: number): Promise<boolean> {
  const sale = await db.one("select * from green.sales where id=$1", [saleId]);
  if (!sale || CANCELLED_SALE.includes(sale.status) || isImplanted(sale)) return false;
  const day = await today(db);
  const items = await itemsOf(db, saleId, day);
  const complete = !openTitles(items, await requiredItems(db)).length;
  const data: Row = complete
    ? { status: "Implantada", implantation_status: "implantada", implantation_date: sale.implantation_date ?? day }
    : { implantation_status: items.some((item) => item.status !== "pendente") ? "em_andamento" : "pendente" };
  await db.update("sales", saleId, { ...data, updated_by: userId });
  if (complete) {
    await audit(db, "sale", saleId, "implantation_completed", { status: sale.status, implantation_status: sale.implantation_status }, data, userId);
  }
  return complete;
}

export async function updateChecklistItem(database: Database, viewer: Viewer, id: number, input: Record<string, unknown>): Promise<{ saleId: number; message: string }> {
  return database.tx(async (db) => {
    const invalid = "Item de implantação inválido.";
    const found = await db.one("select sale_id from green.sale_implantation_checklist where id=$1 and not deleted", [id]);
    if (!found) throw new BusinessError(invalid);
    // Venda antes do item, como na reabertura: duas gravações ao mesmo tempo esperam, sem travar uma à outra.
    const sale = await guardSale(db, viewer, found.sale_id, { lock: true, message: invalid });
    const item = (await db.one("select * from green.sale_implantation_checklist where id=$1 for update", [id]))!;
    const status = String(input.status ?? "");
    if (!Object.hasOwn(CHECKLIST_STATUSES, status)) throw new BusinessError("Status de implantação inválido.");
    const required = await requiredItems(db);
    if (isImplanted(sale) && required.includes(item.item_key) && itemSatisfied(item.item_key, item.status) && !itemSatisfied(item.item_key, status)) {
      throw new BusinessError("A implantação está concluída. Para voltar um item obrigatório, use Reabrir implantação.", 409);
    }

    const assignee = input.assignee_id === undefined ? item.assignee_id : toInt(input.assignee_id) || null;
    if (assignee && assignee !== viewer.id && assignee !== item.assignee_id) await requireAssignee(db, viewer, assignee, viewer.scopes.vendas);
    let due = item.due_date;
    if (input.due_date !== undefined) {
      const asked = String(input.due_date ?? "").trim();
      due = asked ? parseDate(asked) : null;
      if (asked && !due) throw new BusinessError("Prazo inválido.");
    }
    // Gravar de novo um item concluído não troca quando nem por quem foi concluído.
    await db.exec(
      `update green.sale_implantation_checklist set status=$2, notes=$3, updated_by=$4, assignee_id=$5, due_date=$6,
         completed_at=case when $2='concluido' then coalesce(completed_at, now()) end,
         completed_by=case when $2='concluido' then coalesce(completed_by, $4::integer) end
       where id=$1`,
      [id, status, input.notes === undefined ? item.notes : text(input.notes), viewer.id, assignee, due],
    );

    const completed = await syncImplantation(db, item.sale_id, viewer.id);
    let message = "Checklist atualizado.";
    if (completed) message += " Implantação concluída.";
    else if (item.item_key === FINAL_ITEM && status === "concluido" && !isImplanted(sale)) {
      const missing = openTitles(await itemsOf(db, item.sale_id, await today(db)), required);
      if (missing.length) message += ` Para concluir a implantação faltam: ${missing.join(", ")}.`;
    }
    return { saleId: item.sale_id as number, message };
  });
}

/** Reabrir é um comando: registra o motivo e a data que valia, e o item final volta a ficar pendente. */
export async function reopenImplantation(database: Database, viewer: Viewer, saleId: number, reason: unknown): Promise<void> {
  await database.tx(async (db) => {
    const sale = await guardSale(db, viewer, saleId, { lock: true, message: "Venda não encontrada." });
    if (CANCELLED_SALE.includes(sale.status)) throw new BusinessError("Venda cancelada não tem implantação para reabrir.", 409);
    if (!isImplanted(sale)) throw new BusinessError("A implantação desta venda não está concluída.", 409);
    const why = String(reason ?? "").trim().slice(0, 500);
    if (!why) throw new BusinessError("Informe o motivo da reabertura.", 422, { require_reason: true });
    await ensureChecklist(db, saleId, viewer.id);
    await db.update("sales", saleId, { status: "Implantacao pendente", implantation_status: "em_andamento", implantation_date: null, updated_by: viewer.id });
    await db.exec(
      `update green.sale_implantation_checklist set status='pendente', completed_at=null, completed_by=null, updated_by=$3
        where sale_id=$1 and item_key=$2 and not deleted`,
      [saleId, FINAL_ITEM, viewer.id],
    );
    await audit(db, "sale", saleId, "implantation_reopened", { status: sale.status, implantation_date: sale.implantation_date }, { reason: why }, viewer.id);
    if (sale.lead_id) {
      await addSystemInteraction(db, sale.lead_id, "Implantação reaberta", `${sale.sale_code}: ${why} Data anterior de implantação: ${formatDate(sale.implantation_date)}.`, viewer.id);
    }
  });
}
