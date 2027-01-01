export const E2E = {
  // E2E_PORT, E2E_PG_PORT e E2E_SEM_BUILD permitem rodar os dois tamanhos de tela ao mesmo tempo.
  port: Number(process.env.E2E_PORT) || 4173,
  pgPort: Number(process.env.E2E_PG_PORT) || 54330,
  database: "green_e2e",
  password: "senha-de-teste-123",
  // Um formulário sintético por tamanho de tela: o banco é o mesmo nas duas execuções.
  meta: {
    desktop: { form: "910000000000001", leads: ["920000000000001", "920000000000002"], phones: ["62981110001", "62981110002"] },
    mobile: { form: "910000000000002", leads: ["920000000000003", "920000000000004"], phones: ["62981110003", "62981110004"] },
  },
  // Formulário do inventário de telas (reg-responsivo), que só existe para haver um lead capturado na fila.
  inventario: {
    desktop: { form: "910000000000021", lead: "920000000000021", phone: "62981110021" },
    mobile: { form: "910000000000022", lead: "920000000000022", phone: "62981110022" },
  },
  // Duas entradas sem responsável por tamanho de tela: uma distribuída à mão, outra pelo rodízio.
  fila: {
    desktop: { form: "910000000000031", leads: ["920000000000031", "920000000000032"], phones: ["62981110031", "62981110032"] },
    mobile: { form: "910000000000032", leads: ["920000000000033", "920000000000034"], phones: ["62981110033", "62981110034"] },
  },
  // Lead de teste que entra pela triagem na jornada da equipe.
  jornada: {
    desktop: { form: "910000000000011", lead: "920000000000011", phone: "62981110011" },
    mobile: { form: "910000000000012", lead: "920000000000012", phone: "62981110012" },
  },
  users: [
    { email: "admin@example.test", firstName: "Admin", lastName: "Teste", isAdmin: true },
    // Somente consulta, como alguém que veio do sistema anterior: vê tudo que via, sem gravar nada.
    {
      email: "equipe@example.test", firstName: "Equipe", lastName: "Consulta",
      permissions: ["green_crm_view", "green_crm_view_commissions", "green_crm_view_audit", "green_crm_view_marketing", "green_crm_export", "green_meta_leads_view", "green_meta_leads_contacts"],
      scopes: { carteira: "all", vendas: "all", financeiro: "all" } as const,
    },
    { email: "semacesso@example.test", firstName: "Sem", lastName: "Acesso" },
    { email: "inativo@example.test", firstName: "Conta", lastName: "Inativa", status: "inactive" as const },
    { email: "revogado-desktop@example.test", firstName: "Sessao", lastName: "Desktop", isAdmin: true },
    { email: "revogado-mobile@example.test", firstName: "Sessao", lastName: "Mobile", isAdmin: true },
  ],
};
