import { expect, test } from "@playwright/test";
import { login, watchErrors } from "./helpers";

test("J34 · a tela da Meta mostra worker parado com o site no ar, sem dado de lead", async ({ page }, info) => {
  const errors = watchErrors(page);
  await login(page);
  // O servidor já prova o alerta em g40-fila (worker real parado e religado); aqui, como ele chega à pessoa.
  await page.route("**/api/meta/overview", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    const alerts = [
      { code: "worker_stopped", severity: "critical", message: "O processador da fila está parado: o último sinal foi há 12 min." },
      { code: "failed_events", severity: "warning", message: "2 evento(s) com falha definitiva (8 tentativas). É preciso reenfileirar depois de corrigir a causa." },
    ];
    await route.fulfill({ response, json: { ...json, queue_health: { ...json.queue_health, status: "critical", alerts } } });
  });
  await page.goto("/green_meta_leads");
  const alert = page.getByTestId("queue-alert");
  await expect(alert).toContainText("A fila da Meta precisa de atenção.");
  await expect(alert).toContainText("o último sinal foi há 12 min");
  await expect(alert.getByRole("listitem")).toHaveCount(2);
  await expect(alert).toHaveClass(/alert-danger/);
  await page.screenshot({ path: `.tmp/g40/${info.project.name}-alerta.png`, fullPage: true });
  expect(errors).toEqual([]);
});

test("J34 · configurações da Meta mostram fila pronta, agendada, falhas e latência (indisponível sem concluídos)", async ({ page }, info) => {
  const errors = watchErrors(page);
  await login(page);
  await page.goto("/green_meta_leads/settings");
  const panel = page.locator(".green-crm-section-panel").filter({ hasText: "Fila e worker" });
  await expect(panel).toContainText("Prontos para processar:");
  await expect(panel).toContainText("Agendados para nova tentativa:");
  await expect(panel).toContainText("Evento pronto mais antigo:");
  await expect(panel).toContainText(/Últimas 24 h: \d+ concluído\(s\)/);
  await expect(panel).toContainText(/mediana (indisponível|\d+ (s|min)) · p95 (indisponível|\d+ (s|min))/);
  await expect(panel).toContainText("Último sinal do worker:");
  await page.screenshot({ path: `.tmp/g40/${info.project.name}-configuracoes.png`, fullPage: true });
  expect(errors).toEqual([]);
});
