import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { E2E } from "./env";
import { apiSession, goTo, login, mainMenu, watchErrors } from "./helpers";

test("J33 · fechamento mensal: totais fecham com Comissões, cancelamento pendente em destaque, caixa à parte e só leitura", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const session = await apiSession(request);
  // Cada projeto (computador e celular) usa a sua competência, num ano que nenhum outro teste toca.
  const month = info.project.name === "mobile" ? 6 : 5;
  const stamp = String(month).padStart(2, "0");
  const amil = (await session.get("/lookups")).operators.find((o: any) => o.name === "AMIL").id;
  const grade = (await session.post("/grades", { name: `Fechamento ${info.project.name}` })).body.id;
  const version = (await session.post("/grade-versions", { grade_id: grade, version_name: "V1", valid_from: "2020-01-01" })).body.id;
  await session.post("/grade-rules", { grade_version_id: version, operator_id: amil, installments: [{ installment_no: 1, commission_rate: "0,125", due_offset_months: 0 }] });

  const alive = `Fechamento vivo ${info.project.name}`;
  const cancelled = `Fechamento cancelada ${info.project.name}`;
  const open = await session.post("/sales", { quick_client_name: alive, operator_id: amil, sale_value: "1000,00", sale_date: `2024-${stamp}-10`, commission_grade_id: grade });
  const gone = await session.post("/sales", { quick_client_name: cancelled, operator_id: amil, sale_value: "2000,00", sale_date: `2024-${stamp}-10`, commission_grade_id: grade });
  expect([open.status, gone.status]).toEqual([200, 200]);
  const [installment] = (await session.get(`/commissions?sale_id=${open.body.id}`)).data;
  expect((await session.post(`/commissions/${installment.id}/payment`, { received_amount: "50,00", paid_at: `2024-${stamp}-20T10:00`, operation_key: randomUUID(), version: installment.version })).status).toBe(200);
  // Cancelada depois de vencida: a parcela em aberto fica para conferência.
  expect((await session.post(`/sales/${gone.body.id}/cancel`)).status).toBe(200);
  const before = JSON.stringify((await session.get(`/commissions?sale_id=${open.body.id}`)).data);

  await login(page);
  await goTo(page, "Fechamento mensal");
  await expect(page.getByRole("heading", { name: "Fechamento mensal", level: 1 })).toBeVisible();
  await page.goto(`/green_crm/closing?mes=${month}&ano=2024`);

  // Previsto 125 + 250; só 50 aplicado; o resto é saldo, e o recebido nunca entra no previsto.
  await expect(page.getByTestId("closing-expected")).toContainText("375,00");
  await expect(page.getByTestId("closing-applied")).toContainText("50,00");
  await expect(page.getByTestId("closing-balance")).toContainText("325,00");
  await expect(page.getByTestId("closing-surplus")).toContainText("0,00");
  await expect(page.getByTestId("closing-cash")).toContainText("50,00");
  await expect(page.getByText("Fecha com a tela de Comissões")).toBeVisible();

  const alert = page.getByTestId("closing-alert-cancelamento_pendente");
  await expect(alert).toContainText("250,00");
  await expect(alert).toContainText("Nada foi alterado");
  await page.screenshot({ path: `.tmp/g38/${info.project.name}-fechamento.png`, fullPage: true });

  await alert.getByRole("button", { name: "Ver as parcelas" }).click();
  const row = page.getByRole("row").filter({ hasText: cancelled });
  await expect(row).toContainText("Venda cancelada com saldo em aberto");
  await expect(row).toContainText("Já venceu");
  // Com o tipo escolhido, a lista mostra só ele; "Todos" devolve as demais.
  await expect(page.getByRole("button", { name: /Venda cancelada com saldo em aberto/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("row").filter({ hasText: alive })).toHaveCount(0);
  await page.getByRole("button", { name: "Todos", exact: true }).click();
  await expect(page.getByRole("row").filter({ hasText: alive })).toContainText("Baixa parcial");
  await page.screenshot({ path: `.tmp/g38/${info.project.name}-ocorrencias.png`, fullPage: true });

  await page.getByRole("tab", { name: /Por venda/ }).click();
  await expect(page.getByRole("row").filter({ hasText: alive })).toContainText("125,00");
  await expect(page.getByRole("row").filter({ hasText: cancelled })).toContainText("Cancelada");

  // Competência sem parcelas é "sem dados", e não um fechamento em zero.
  await page.goto("/green_crm/closing?mes=1&ano=2019");
  await expect(page.getByTestId("closing-empty")).toContainText("não há valores para comparar");
  await expect(page.getByTestId("closing-expected")).toHaveCount(0);

  // Só leitura: ver o relatório não mexeu na parcela.
  expect(JSON.stringify((await session.get(`/commissions?sale_id=${open.body.id}`)).data)).toBe(before);
  expect(errors).toEqual([]);
});

test("J33 · fechamento mensal: a pessoa sem acesso a comissões não vê o item nem abre o endereço", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const session = await apiSession(request);
  const email = `sem-comissao-${info.project.name}@example.test`;
  expect((await session.post("/users", { first_name: "Sem", email, status: "active", password: E2E.password, permissions: ["green_crm_view"], scopes: { carteira: "own" } })).status).toBe(200);
  await login(page, email);
  await expect(mainMenu(page).getByRole("link", { name: "Fechamento mensal" })).toHaveCount(0);
  await page.goto("/green_crm/closing");
  await expect(page.getByRole("alert").filter({ hasText: "não tem permissão" })).toBeVisible();
  expect(await (await apiSession(request, email)).status("/closing?due_month=3&due_year=2026")).toBe(403);
  expect(errors).toEqual([]);
});
