import { expect, test } from "@playwright/test";
import { createLead, dialog, drag, goTo, login, watchErrors } from "./helpers";

test("J03 · perda exige motivo, Vendido direto é recusado e o histórico não duplica", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const lost = `Funil Perdido ${info.project.name}`;
  const won = `Funil Vendido ${info.project.name}`;
  const { id, session } = await createLead(request, lost);
  await createLead(request, won);
  await login(page);
  await goTo(page, "Funil / Kanban");

  const column = (name: string) => page.getByRole("region", { name, exact: true });
  const card = (name: string) => page.getByRole("article").filter({ hasText: name });
  await expect(column("Novo").getByRole("article").filter({ hasText: lost })).toBeVisible();

  // Sem motivo: fecha a janela e o cartão não sai do lugar.
  await drag(page, card(lost), column("Perdido"));
  await dialog(page).getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(column("Novo").getByRole("article").filter({ hasText: lost })).toBeVisible();

  await drag(page, card(lost), column("Perdido"));
  await dialog(page).getByRole("textbox", { name: "Motivo da perda" }).fill("Preço");
  await dialog(page).getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(column("Perdido").getByRole("article").filter({ hasText: lost })).toBeVisible();

  await drag(page, card(won), column("Vendido"));
  await expect(page.getByText("Crie uma venda para marcar lead como Vendido.")).toBeVisible();
  await expect(column("Novo").getByRole("article").filter({ hasText: won })).toBeVisible();

  // A API recusa as mesmas duas tentativas.
  const lookups = await session.get("/lookups");
  const statusId = (title: string) => lookups.statuses.find((s: any) => s.title === title).id;
  expect((await session.post("/kanban/move", { lead_id: id, status_id: statusId("Vendido") })).status).toBe(409);

  await page.reload();
  await expect(column("Perdido").getByRole("article").filter({ hasText: lost })).toBeVisible();
  const record = await session.get(`/leads/${id}`);
  const changes = record.interactions.filter((i: any) => i.subject === "Status alterado");
  expect(changes).toHaveLength(1);
  expect(changes[0].description).toContain("Motivo da perda: Preço");
  expect(errors).toEqual([]);
});
