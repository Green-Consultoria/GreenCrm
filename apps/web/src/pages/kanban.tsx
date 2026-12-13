/** kanban.php: colunas por status, arrastar e soltar com bloqueio de Vendido e motivo de perda. */
import { useEffect, useState, type DragEvent } from "react";
import { Link } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Calendar, CirclePlus, Eye, FileText, List, MessageCircle, ShoppingCart } from "lucide-react";
import { formatDate, formatMoney } from "@green/domain";
import { post } from "../api";
import { useAbilities } from "../session";
import { Field, FormModal, IconButton, Loading, TemperatureBadge, useApi, useFields, useModal, useToast } from "../ui";
import { InteractionModal, LeadModal, LeadTaskModal } from "./lead-modals";
import { QuoteModal } from "./quotes";
import { SaleModal } from "./sales";

interface ColumnData { id: number; title: string; isWon: boolean; isLost: boolean; leads: any[] }

function LostReasonModal({ onClose, onConfirm }: { onClose: () => void; onConfirm: (reason: string) => Promise<{ message?: string }> }) {
  const f = useFields({});
  return (
    <FormModal title="Motivo da perda" size="md" onClose={onClose} onSubmit={() => onConfirm(String(f.values.reason ?? ""))}>
      <Field label="Motivo da perda"><input className="form-control" required maxLength={255} autoFocus {...f.bind("reason")} /></Field>
    </FormModal>
  );
}

export function KanbanPage() {
  const board = useApi<{ columns: ColumnData[] }>("/kanban");
  const [columns, setColumns] = useState<ColumnData[]>([]);
  const [dragged, setDragged] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const may = useAbilities();
  const modal = useModal();
  const toast = useToast();
  const queryClient = useQueryClient();

  useEffect(() => {
    if (board.data) setColumns(board.data.columns);
  }, [board.data]);

  const place = (leadId: number, statusId: number) =>
    setColumns((current) => {
      const lead = current.flatMap((c) => c.leads).find((l) => l.id === leadId);
      if (!lead) return current;
      return current.map((c) => {
        const rest = c.leads.filter((l) => l.id !== leadId);
        return { ...c, leads: c.id === statusId ? [...rest, { ...lead, status_id: statusId }] : rest };
      });
    });

  const move = async (leadId: number, target: ColumnData, reason = "") => {
    const before = columns;
    place(leadId, target.id);
    try {
      const result = await post("/kanban/move", { lead_id: leadId, status_id: target.id, lost_reason: reason });
      await queryClient.invalidateQueries();
      return result;
    } catch (e) {
      setColumns(before); // mudança recusada ou falha de rede: o cartão volta
      throw e;
    }
  };

  const drop = async (event: DragEvent, target: ColumnData) => {
    event.preventDefault();
    setOver(null);
    const leadId = Number(event.dataTransfer.getData("text/plain")) || dragged;
    setDragged(null);
    if (!leadId || target.leads.some((l) => l.id === leadId)) return;
    if (target.isWon) return toast("Crie uma venda para marcar lead como Vendido.", "danger");
    if (target.isLost) return modal((close) => <LostReasonModal onClose={close} onConfirm={(reason) => move(leadId, target, reason.trim())} />);
    try {
      toast((await move(leadId, target)).message);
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
          {may.manageLeads && <button type="button" className="btn btn-primary" onClick={() => modal((close) => <LeadModal onClose={close} />)}><CirclePlus size={16} /> Novo lead</button>}
          <Link className="btn btn-default" to="/green_crm/leads" title="Ver lista de leads"><List size={16} /> Lista</Link>
        </div>
      </header>
      <Loading query={board}>
        {() => (
          <div className="green-kanban-board">
            {columns.map((column) => (
              <section
                key={column.id}
                aria-label={column.title}
                className={`green-kanban-column ${over === column.id ? "green-kanban-over" : ""}`}
                onDragOver={(e) => { e.preventDefault(); setOver(column.id); }}
                onDragLeave={() => setOver(null)}
                onDrop={(e) => drop(e, column)}
              >
                <div className="green-kanban-column-header"><span>{column.title}</span><span className="green-kanban-count">{column.leads.length}</span></div>
                <div className="green-kanban-list">
                  {column.leads.map((lead) => (
                    <article
                      key={lead.id}
                      className={`green-kanban-card ${dragged === lead.id ? "green-kanban-dragging" : ""}`}
                      draggable={may.manageLeads}
                      onDragStart={(e) => { setDragged(lead.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(lead.id)); }}
                      onDragEnd={() => { setDragged(null); setOver(null); }}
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
                    </article>
                  ))}
                  {!column.leads.length && <div className="green-kanban-empty text-off">Nenhum lead</div>}
                </div>
              </section>
            ))}
          </div>
        )}
      </Loading>
    </div>
  );
}
