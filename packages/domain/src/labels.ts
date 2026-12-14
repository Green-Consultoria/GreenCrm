/** Rótulos, classes de badge e formatação pt-BR usados pela interface e pela API. */

export const TEMPERATURES = {
  quente: { label: "Quente", badge: "bg-danger" },
  morno: { label: "Morno", badge: "bg-warning" },
  frio: { label: "Frio", badge: "bg-info" },
  sem_classificacao: { label: "Sem classificação", badge: "bg-secondary" },
} as const;

export const temperatureInfo = (t: string | null | undefined) =>
  TEMPERATURES[(t || "sem_classificacao") as keyof typeof TEMPERATURES] ?? { label: String(t), badge: "bg-secondary" };

/** Anotação da equipe sem falar com o cliente: não conta como contato (F12). */
export const INTERNAL_NOTE = "nota_interna";

/** Para que serve a tarefa: só o contato com o cliente vale como retorno combinado. */
export const TASK_PURPOSES = { contato: "Contato com o cliente", interna: "Interna (cadastro, documento)" } as const;

export const PRIORITIES = {
  baixa: { label: "Baixa", badge: "bg-secondary" },
  media: { label: "Média", badge: "bg-info" },
  alta: { label: "Alta", badge: "bg-warning" },
  urgente: { label: "Urgente", badge: "bg-danger" },
} as const;

export const TASK_STATUSES = {
  aberta: { label: "Aberta", badge: "bg-warning" },
  em_andamento: { label: "Em andamento", badge: "bg-info" },
  concluida: { label: "Concluída", badge: "bg-success" },
  cancelada: { label: "Cancelada", badge: "bg-secondary" },
} as const;

/** ficha_lead.php $status_badge */
const STATUS_BADGES: Record<string, string> = {
  Vendido: "bg-success", Vendida: "bg-success", Qualificado: "bg-success", Novo: "bg-info", "Primeiro contato": "bg-info",
  "Proposta enviada": "bg-primary", "Proposta aceita": "bg-primary", Perdido: "bg-danger", Cancelada: "bg-danger",
  Estornada: "bg-danger", Recebido: "bg-success", Parcial: "bg-info", "A receber": "bg-warning", Previsto: "bg-secondary",
  Pendente: "bg-warning", Concluida: "bg-success", aberta: "bg-warning", em_andamento: "bg-info", concluida: "bg-success",
  cancelada: "bg-secondary",
};
export const statusBadge = (status: string | null | undefined) => STATUS_BADGES[status ?? ""] ?? "bg-secondary";

export const MONTH_NAMES = ["", "Janeiro", "Fevereiro", "Marco", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

/** number_format($v, 2, ",", ".") sem passar por ponto flutuante para valores decimais em texto. */
export function formatNumber(value: string | number | null | undefined, decimals = 2): string {
  const n = Number(value ?? 0);
  return new Intl.NumberFormat("pt-BR", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(Number.isFinite(n) ? n : 0);
}

export function formatMoney(value: string | number | null | undefined): string {
  return value === null || value === undefined || value === "" ? "-" : `R$ ${formatNumber(value)}`;
}

/** Recebe "AAAA-MM-DD" ou "AAAA-MM-DD HH:MM[:SS]" já no fuso de exibição. */
export function formatDate(value: string | null | undefined, withTime = false): string {
  if (!value) return "-";
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
  if (!m) return "-";
  const date = `${m[3]}/${m[2]}/${m[1]}`;
  return withTime ? `${date} ${m[4] ?? "00"}:${m[5] ?? "00"}` : date;
}
