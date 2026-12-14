/**
 * G36: os indicadores do painel e o recorte que cada um abre. A lista recebe "painel" e os filtros do painel
 * com o prefixo "p_"; o servidor aplica a mesma condição que contou o número.
 */
import { useSearchParams } from "react-router";
import {
  Activity, Calendar, CircleAlert, CircleCheck, Clock, CreditCard, DollarSign, FileText, OctagonAlert, Percent, PhoneOff, RefreshCw, Share2,
  ShoppingCart, SquareCheck, Thermometer, TrendingUp, TriangleAlert, UserPlus, Users, type LucideIcon,
} from "lucide-react";
import { formatDate } from "@green/domain";

export type CardKind = "int" | "money" | "percent";
export type CardGroup = "fila" | "gestao" | "financeiro";
export interface PanelCard {
  key: string;
  group: CardGroup;
  label: string;
  icon: LucideIcon;
  color: string;
  kind: CardKind;
  /** De que data e de que registros o número sai. */
  base: string;
  to: string;
}

const LEADS = "/green_crm/leads";
const TASKS = "/green_crm/tasks";
const SALES = "/green_crm/sales";
const COMMISSIONS = "/green_crm/commissions";
const META = "/green_meta_leads";

const card = (group: CardGroup, key: string, label: string, icon: LucideIcon, color: string, kind: CardKind, base: string, to: string): PanelCard =>
  ({ group, key, label, icon, color, kind, base, to });

export const PANEL_CARDS: PanelCard[] = [
  card("fila", "overdue_tasks", "Tarefas atrasadas", TriangleAlert, "danger", "int", "Tarefas abertas com vencimento no período e já passado", TASKS),
  card("fila", "tasks_today", "Tarefas para hoje", Calendar, "info", "int", "Tarefas abertas que vencem até o fim de hoje, sem as atrasadas", TASKS),

  card("gestao", "total_leads", "Leads no período", Users, "primary", "int", "Leads pela data de criação", LEADS),
  card("gestao", "leads_novos", "Leads novos", UserPlus, "info", "int", "Leads criados no período que estão no status Novo", LEADS),
  card("gestao", "leads_quentes", "Leads quentes", Thermometer, "danger", "int", "Leads criados no período com temperatura quente", LEADS),
  card("gestao", "leads_sem_contato", "Leads sem contato", PhoneOff, "warning", "int", "Leads criados no período sem nenhuma interação", LEADS),
  card("gestao", "leads_qualificados", "Leads qualificados", CircleCheck, "success", "int", "Leads criados no período que estão no status Qualificado", LEADS),
  card("gestao", "conversion_rate", "Taxa lead para venda", Percent, "info", "percent", "Leads criados no período com venda válida", LEADS),
  card("gestao", "proposals_sent", "Propostas enviadas", FileText, "info", "int", "Cotações enviadas ou aceitas, pela data da cotação", "/green_crm/quotes"),
  card("gestao", "total_sales", "Vendas fechadas", ShoppingCart, "success", "int", "Vendas válidas pela data da venda", SALES),
  card("gestao", "total_sale_value", "Valor vendido", TrendingUp, "success", "money", "Soma do valor das vendas válidas, pela data da venda", SALES),
  card("gestao", "average_ticket", "Ticket medio", CreditCard, "info", "money", "Valor vendido dividido pelas vendas válidas", SALES),
  card("gestao", "pending_implantations", "Implantações pendentes", CircleAlert, "warning", "int", "Vendas do período com implantação em aberto", SALES),
  card("gestao", "upcoming_renewals", "Reajustes próximos", RefreshCw, "info", "int", "Fidelidade ou mês de reajuste nos próximos 90 dias", "/green_crm/renewals"),
  card("gestao", "meta_processed", "Meta Ads processados", Share2, "primary", "int", "Registros da Meta pela data de importação", META),
  card("gestao", "meta_errors", "Meta Ads com erro", OctagonAlert, "danger", "int", "Registros da Meta com erro, pela data de importação", META),

  card("financeiro", "commission_expected", "Comissao prevista", DollarSign, "primary", "money", "Parcelas pelo vencimento, sem as estornadas", COMMISSIONS),
  card("financeiro", "commission_received", "Comissao recebida", SquareCheck, "success", "money", "Recebido das parcelas com vencimento no período", COMMISSIONS),
  card("financeiro", "commission_open", "Comissao em aberto", Clock, "warning", "money", "Saldo das parcelas a receber, pelo vencimento", COMMISSIONS),
  card("financeiro", "commission_overdue", "Comissao vencida", TriangleAlert, "danger", "money", "Saldo com vencimento já passado", COMMISSIONS),
  card("financeiro", "commission_difference", "Diferença previsto x recebido", Activity, "info", "money", "Recebido menos previsto, pelo vencimento", COMMISSIONS),
];

export const PANEL_FILTERS = ["date_from", "date_to", "source_id", "consultant_id", "operator_id", "status_id", "temperature"] as const;

export function periodText(from?: string | null, to?: string | null) {
  if (from && to) return `${formatDate(from)} a ${formatDate(to)}`;
  if (from) return `a partir de ${formatDate(from)}`;
  if (to) return `até ${formatDate(to)}`;
  return "todo o histórico";
}

/** Endereço da lista com a população do cartão. */
export function panelLink(target: PanelCard, filters: Record<string, unknown>) {
  const params = new URLSearchParams({ painel: target.key });
  for (const key of PANEL_FILTERS) if (filters[key]) params.set(`p_${key}`, String(filters[key]));
  return `${target.to}?${params}`;
}

const isPanelParam = (key: string) => key === "painel" || key.startsWith("p_");

/** O recorte que veio do painel, para a lista mandar ao servidor e a tela avisar. */
export function usePanel() {
  const [params, setParams] = useSearchParams();
  const key = params.get("painel");
  const filters: Record<string, string> = key ? Object.fromEntries([...params].filter(([name]) => isPanelParam(name))) : {};
  const clear = () =>
    setParams((current) => new URLSearchParams([...current].filter(([name]) => !isPanelParam(name))), { replace: true });
  const found = PANEL_CARDS.find((c) => c.key === key);
  const others = Object.keys(filters).some((name) => name.startsWith("p_") && name !== "p_date_from" && name !== "p_date_to");
  const banner = key ? (
    <div className="alert alert-info d-flex flex-wrap align-items-center gap-2" role="status" data-testid="panel-scope">
      <span>
        Recorte do painel: <strong>{found?.label ?? key}</strong> · período {periodText(filters.p_date_from, filters.p_date_to)}
        {others ? " · com os demais filtros do painel" : ""}
      </span>
      <button type="button" className="btn btn-default btn-sm ms-auto" onClick={clear}>Remover recorte</button>
    </div>
  ) : null;
  return { active: !!key, filters, banner, clear };
}
