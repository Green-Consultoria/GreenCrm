/** Constantes e rótulos de vendas e implantação (Green_sales e checklist). */

export const SALE_STATUSES = {
  Vendida: { label: "Vendida", badge: "bg-success" },
  "Implantacao pendente": { label: "Implantação pendente", badge: "bg-warning" },
  Implantada: { label: "Implantada", badge: "bg-success" },
  Cancelada: { label: "Cancelada", badge: "bg-danger" },
  Estornada: { label: "Estornada", badge: "bg-danger" },
} as const;

export const IMPLANTATION_STATUSES = {
  nao_iniciada: { label: "Não iniciada", badge: "bg-secondary" },
  pendente: { label: "Pendente", badge: "bg-warning" },
  em_andamento: { label: "Em andamento", badge: "bg-info" },
  implantada: { label: "Implantada", badge: "bg-success" },
  cancelada: { label: "Cancelada", badge: "bg-danger" },
} as const;

export const CHECKLIST_ITEMS = [
  ["documentos_recebidos", "Documentos recebidos"],
  ["proposta_preenchida", "Proposta preenchida"],
  ["proposta_assinada", "Proposta assinada"],
  ["boleto_enviado", "Boleto enviado"],
  ["pagamento_confirmado", "Pagamento confirmado"],
  ["protocolo_operadora", "Protocolo enviado à operadora"],
  ["implantacao_solicitada", "Implantação solicitada"],
  ["implantacao_concluida", "Implantação concluída"],
  ["carteirinha_enviada", "Carteirinha enviada ao cliente"],
] as const;

export const CHECKLIST_STATUSES = { pendente: "Pendente", concluido: "Concluído", nao_aplica: "Não se aplica" } as const;

/** Item que declara a conclusão: sempre obrigatório e só vale como "Concluído". */
export const FINAL_ITEM = "implantacao_concluida";
/** F09: padrão conservador até a área comercial confirmar; só a carteirinha, que vem depois, fica de fora. */
export const DEFAULT_REQUIRED_ITEMS: string[] = CHECKLIST_ITEMS.map(([key]) => key).filter((key) => key !== "carteirinha_enviada");
export const itemSatisfied = (key: string, status: string) => status === "concluido" || (status === "nao_aplica" && key !== FINAL_ITEM);

/** Dias antes do vencimento em que o contrato pede retorno (G31). */
export const DEFAULT_RENEWAL_WINDOWS: number[] = [60, 30, 7];

export const checklistProgress = (completed: number, total: number) => `${completed}/${total > 0 ? total : CHECKLIST_ITEMS.length} concluído`;

export const QUOTE_STATUSES = {
  Rascunho: "bg-secondary",
  Enviada: "bg-primary",
  Aceita: "bg-success",
  Recusada: "bg-danger",
  Vencida: "bg-warning",
  Cancelada: "bg-danger",
} as const;

export const COMMISSION_STATUSES = {
  Previsto: "bg-secondary",
  "A receber": "bg-warning",
  Recebido: "bg-success",
  Parcial: "bg-info",
  Cancelado: "bg-danger",
  Estornado: "bg-danger",
  Divergente: "bg-warning",
} as const;
