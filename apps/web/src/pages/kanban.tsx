/** kanban.php: colunas por status, arrastar e soltar com bloqueio de Vendido e motivo de perda. */
import { useEffect, useState, type DragEvent } from "react";
import { Link } from "react-router";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Calendar, CirclePlus, Eye, FileText, List, MessageCircle, ShoppingCart } from "lucide-react";
import { formatDate, formatMoney } from "@green/domain";
import { api, post, qs } from "../api";
import { useAbilities } from "../session";
import { Field, FormModal, IconButton, Loading, TemperatureBadge, useFields, useModal, useToast } from "../ui";
import { InteractionModal, LeadModal, LeadTaskModal } from "./lead-modals";
import { QuoteModal } from "./quotes";
import { SaleModal } from "./sales";

const KANBAN_PAGE = 15;
const KANBAN_MAX = 300;

interface ColumnData { id: number; title: string; isWon: boolean; isLost: boolean; leads: any[]; total: number; value: string }

function LostReasonModal({ onClose, onConfirm }: { onClose: () => void; onConfirm: (reason: string) => Promise<{ message?: string }> }) {
  const f = useFields({});
  return (
    <FormModal title="Motivo da perda" size="md" onClose={onClose} onSubmit={() => onConfirm(String(f.values.reason ?? ""))}>
      <Field label="Motivo da perda"><input className="form-control" required maxLength={255} autoFocus {...f.bind("reason")} /></Field>
    </FormModal>
  );
}

interface Moving { lead: any; to: number }

interface ColumnProps {
  column: ColumnData;
  search: string;
  columns: ColumnData[];
  moving: Moving | null;
  dragged: any;
  over: boolean;
  onDrag: (lead: any) => void;
  onOver: (over: boolean) => void;
  onMove: (lead: any, target: ColumnData) => void;
}

/** Cada coluna mostra os primeiros cartões e pede mais só para si; o total vem do servidor. */
function KanbanColumn({ column, search, columns, moving, dragged, over, onDrag, onOver, onMove }: ColumnProps) {
  const may = useAbilities();
  const modal = useModal();
  const [limit, setLimit] = useState(KANBAN_PAGE);
  const path = `/kanban${qs({ status_id: column.id, limite: limit, search })}`;
  const more = useQuery<{ leads: any[]; total: number }>({ queryKey: [path], queryFn: () => api(path), enabled: limit > KANBAN_PAGE, placeholderData: keepPreviousData });
  const loaded = limit > KANBAN_PAGE && more.data ? more.data : column;

  // Enquanto a mudança é gravada, o cartão já aparece no destino.
  const rest = loaded.leads.filter((l) => l.id !== moving?.lead.id);
  const leads = moving?.to === column.id ? [{ ...moving.lead, status_id: column.id }, ...rest] : rest;
  const delta = moving ? (moving.to === column.id ? 1 : 0) - (moving.lead.status_id === column.id ? 1 : 0) : 0;
  const total = loaded.total + delta;
  const hidden = total - leads.length;
  const value = Number(column.value) + delta * Number(moving?.lead.proposed_value ?? 0);

  return (
    <section
      aria-label={column.title}
      className={`green-kanban-column ${over ? "green-kanban-over" : ""}`}
      onDragOver={(e) => { e.preventDefault(); onOver(true); }}
      onDragLeave={() => onOver(false)}
      onDrop={(e: DragEvent) => { e.preventDefault(); onOver(false); if (dragged) onMove(dragged, column); }}
    >
      <div className="green-kanban-column-header">
        <div>{column.title}<div className="green-kanban-value">{formatMoney(value)} em propostas</div></div>
        <span className="green-kanban-count">{total}</span>
      </div>
      <div className="green-kanban-list">
        {leads.map((lead) => (
          <article
            key={lead.id}
            className={`green-kanban-card ${dragged?.id === lead.id ? "green-kanban-dragging" : ""}`}
            draggable={may.manageLeads}
            onDragStart={(e) => { onDrag(lead); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(lead.id)); }}
            onDragEnd={() => { onDrag(null); onOver(false); }}
          >
            <div className="green-kanban-card-title">{lead.client_name} <TemperatureBadge value={lead.temperature} /></div>
            <div className="green-kanban-meta">
              {[
                ["Telefone", lead.phone_normalized || lead.phone_original || "-"], ["Operadora", lead.operator_name || "-"],
                ["Valor pago", formatMoney(lead.current_paid_value)], ["Proposta", formatMoney(lead.proposed_value)],
                ["Follow-up", formatDate(lead.next_followup_at)], ["Responsável", lead.owner_name || "-"],
              ].map(([label, value]) => (
                <div key={label} className="green-kanban-meta-row"><span>{label}</span><strong>{value}</strong></div>
              ))}
            </div>
            <div className="green-kanban-actions">
              <Link className="btn btn-default btn-sm" title="Abrir lead" aria-label="Abrir lead" to={`/green_crm/lead/${lead.id}`}><Eye size={16} /></Link>
              {may.manageLeads && <IconButton title="Registrar interação" onClick={() => modal((close) => <InteractionModal leadId={lead.id} onClose={close} />)}><MessageCircle size={16} /></IconButton>}
              {may.manageLeads && <IconButton title="Criar tarefa" onClick={() => modal((close) => <LeadTaskModal leadId={lead.id} onClose={close} />)}><Calendar size={16} /></IconButton>}
              {may.manageSales && <IconButton title="Criar cotação" onClick={() => modal((close) => <QuoteModal leadId={lead.id} onClose={close} />)}><FileText size={16} /></IconButton>}
              {may.manageSales && !column.isWon && (
                <IconButton title="Converter em venda" onClick={() => modal((close) => <SaleModal leadId={lead.id} onClose={close} />)}><ShoppingCart size={16} /></IconButton>
              )}
            </div>
            {/* Arrastar não funciona no toque nem no teclado: a mesma mudança pela lista. */}
            {may.manageLeads && (
              <select
                className="form-select form-select-sm green-kanban-move"
                aria-label={`Mover ${lead.client_name} para`}
                value=""
                onChange={(e) => { const target = columns.find((c) => c.id === Number(e.target.value)); if (target) onMove(lead, target); }}
              >
                <option value="">Mover para…</option>
                {columns.filter((c) => c.id !== column.id).map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
              </select>
            )}
          </article>
        ))}
        {!leads.length && <div className="green-kanban-empty text-off">{search ? "Nenhum lead encontrado" : "Nenhum lead"}</div>}
        {hidden > 0 && (limit < KANBAN_MAX ? (
          <button type="button" className="btn btn-default w-100" disabled={more.isFetching} onClick={() => setLimit(limit + KANBAN_PAGE)}>
            Carregar mais ({hidden})
          </button>
        ) : <Link className="btn btn-default w-100" to={`/green_crm/leads${qs({ status_id: column.id })}`}>Ver os outros {hidden} na lista</Link>)}
        {more.error && <div className="alert alert-danger" role="alert">{more.error.message}</div>}
      </div>
    </section>
  );
}

export function KanbanPage() {
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setTerm(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const path = `/kanban${qs({ search: term })}`;
  const board = useQuery<{ columns: ColumnData[] }>({ queryKey: [path], queryFn: () => api(path), placeholderData: keepPreviousData });
  const [dragged, setDragged] = useState<any>(null);
  const [over, setOver] = useState<number | null>(null);
  const [moving, setMoving] = useState<Moving | null>(null);
  const may = useAbilities();
  const modal = useModal();
  const toast = useToast();
  const queryClient = useQueryClient();

  const move = async (lead: any, target: ColumnData, reason = "") => {
    setMoving({ lead, to: target.id });
    try {
      return await post("/kanban/move", { lead_id: lead.id, status_id: target.id, from_status_id: lead.status_id, lost_reason: reason });
    } finally {
      // Gravada, recusada ou em conflito: o quadro volta a ser o que o servidor tem.
      await queryClient.invalidateQueries();
      setMoving(null);
    }
  };

  const request = async (lead: any, target: ColumnData) => {
    setDragged(null);
    if (lead.status_id === target.id) return;
    if (target.isWon) return toast("Crie uma venda para marcar lead como Vendido.", "danger");
    if (target.isLost) return modal((close) => <LostReasonModal onClose={close} onConfirm={(reason) => move(lead, target, reason.trim())} />);
    try {
      toast((await move(lead, target)).message);
    } catch (e) {
      toast((e as Error).message, "danger");
    }
  };

  return (
    <div className="card green-inner-card">
      <header className="green-crm-page-header">
        <div>
          <h1>Funil</h1>
          <div className="text-off green-crm-page-subtitle">Arraste os leads entre as etapas do funil comercial.</div>
        </div>
        <div className="green-crm-title-actions">
          <input className="form-control green-kanban-search" type="search" aria-label="Buscar no funil" placeholder="Nome, código ou telefone" value={search} onChange={(e) => setSearch(e.target.value)} />
          {may.manageLeads && <button type="button" className="btn btn-primary" onClick={() => modal((close) => <LeadModal onClose={close} />)}><CirclePlus size={16} /> Novo lead</button>}
          <Link className="btn btn-default" to="/green_crm/leads" title="Ver lista de leads"><List size={16} /> Lista</Link>
        </div>
      </header>
      <Loading query={board}>
        {(data) => (
          <div className="green-kanban-board" aria-busy={board.isPlaceholderData || search.trim() !== term}>
            {data.columns.map((column) => (
              <KanbanColumn
                key={`${column.id}:${term}`}
                search={term}
                column={column}
                columns={data.columns}
                moving={moving}
                dragged={dragged}
                over={over === column.id}
                onDrag={setDragged}
                onOver={(on) => setOver(on ? column.id : null)}
                onMove={request}
              />
            ))}
          </div>
        )}
      </Loading>
    </div>
  );
}
