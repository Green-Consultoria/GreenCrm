export const E2E = {
  port: 4173,
  pgPort: 54330,
  database: "green_e2e",
  password: "senha-de-teste-123",
  // Um formulário sintético por tamanho de tela: o banco é o mesmo nas duas execuções.
  meta: {
    desktop: { form: "910000000000001", leads: ["920000000000001", "920000000000002"], phones: ["62981110001", "62981110002"] },
    mobile: { form: "910000000000002", leads: ["920000000000003", "920000000000004"], phones: ["62981110003", "62981110004"] },
  },
  users: [
    { email: "admin@example.test", firstName: "Admin", lastName: "Teste", isAdmin: true },
    // Somente consulta: vê o CRM e os leads da Meta, sem nenhuma outra permissão.
    { email: "equipe@example.test", firstName: "Equipe", lastName: "Consulta", permissions: ["green_crm_view", "green_meta_leads_view"] },
    { email: "semacesso@example.test", firstName: "Sem", lastName: "Acesso" },
    { email: "inativo@example.test", firstName: "Conta", lastName: "Inativa", status: "inactive" as const },
    { email: "revogado-desktop@example.test", firstName: "Sessao", lastName: "Desktop", isAdmin: true },
    { email: "revogado-mobile@example.test", firstName: "Sessao", lastName: "Mobile", isAdmin: true },
  ],
};
