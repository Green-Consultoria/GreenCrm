export const E2E = {
  port: 4173,
  pgPort: 54330,
  database: "green_e2e",
  password: "senha-de-teste-123",
  users: [
    { email: "admin@example.test", firstName: "Admin", lastName: "Teste", isAdmin: true },
    { email: "equipe@example.test", firstName: "Equipe", lastName: "Sem Flags" },
    { email: "inativo@example.test", firstName: "Conta", lastName: "Inativa", status: "inactive" as const },
    { email: "revogado-desktop@example.test", firstName: "Sessao", lastName: "Desktop", isAdmin: true },
    { email: "revogado-mobile@example.test", firstName: "Sessao", lastName: "Mobile", isAdmin: true },
  ],
};
