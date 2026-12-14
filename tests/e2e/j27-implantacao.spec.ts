import { expect, test } from "@playwright/test";
import { apiSession, dialog, login, submit, watchErrors } from "./helpers";

test("J27 · a implantação segue os itens obrigatórios e reabrir pede motivo", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const session = await apiSession(request);
  const amil = (await session.get("/lookups")).operators.find((o: any) => o.name === "AMIL").id;
  const made = await session.post("/sales", { quick_client_name: `Implantação ${info.project.name}`, sale_date: "2026-03-02", sale_value: "700,00", operator_id: amil });
  expect(made.status).toBe(200);
  const items = (await session.get(`/sales/${made.body.id}/checklist`)).items as { id: number; item_key: string }[];
  // Tudo que é obrigatório, menos o item que declara a conclusão e a proposta assinada.
  for (const item of items.filter((i) => !["implantacao_concluida", "proposta_assinada", "carteirinha_enviada"].includes(i.item_key))) {
    expect((await session.post(`/checklist/${item.id}`, { status: "concluido" })).status).toBe(200);
  }

  await login(page);
  await page.goto(`/green_crm/sales/${made.body.id}`);
  const implantation = page.getByRole("region", { name: "Implantação" });
  await expect(implantation).toContainText("Para concluir a implantação faltam: Proposta assinada, Implantação concluída.");

  const row = (title: string) => implantation.getByRole("row").filter({ hasText: title });
  await row("Proposta assinada").getByRole("textbox", { name: "Nota: Proposta assinada" }).fill("Falta o sócio assinar.");
  await row("Proposta assinada").getByLabel("Prazo: Proposta assinada").fill("2026-03-10");
  await row("Proposta assinada").getByRole("button", { name: "Salvar item: Proposta assinada" }).click();
  await expect(row("Proposta assinada")).toContainText("Vencido");

  await implantation.getByRole("combobox", { name: "Status: Implantação concluída" }).selectOption("concluido");
  await implantation.getByRole("button", { name: "Salvar item: Implantação concluída" }).click();
  await expect(page.getByText("Para concluir a implantação faltam: Proposta assinada.").first()).toBeVisible();
  await expect(implantation.getByRole("button", { name: "Reabrir implantação" })).toHaveCount(0);

  await implantation.getByRole("combobox", { name: "Status: Proposta assinada" }).selectOption("concluido");
  await implantation.getByRole("button", { name: "Salvar item: Proposta assinada" }).click();
  await expect(implantation).toContainText("Implantação concluída. Para voltar um item obrigatório");

  await implantation.getByRole("button", { name: "Reabrir implantação" }).click();
  await dialog(page).getByRole("textbox", { name: "Motivo" }).fill("Operadora devolveu a proposta.");
  await submit(page, "Reabrir");
  await expect(implantation.getByRole("list", { name: "Reaberturas" })).toContainText("Operadora devolveu a proposta.");
  await expect(implantation).toContainText("Para concluir a implantação faltam: Implantação concluída.");

  await page.goto("/green_crm/settings/implantation");
  await expect(page.getByRole("checkbox", { name: "Implantação concluída" })).toBeDisabled();
  await expect(page.getByRole("checkbox", { name: "Carteirinha enviada ao cliente" })).not.toBeChecked();
  expect(errors).toEqual([]);
});
