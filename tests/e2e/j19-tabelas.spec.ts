import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { createLead, dialog, goTo, login, submit, watchErrors } from "./helpers";

test("G17 · colunas ficam salvas por usuário e a seleção atravessa as páginas até o arquivo", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const mark = `Selecao ${info.project.name}`;
  const { session } = await createLead(request, `${mark} 00`);
  const lookups = await session.get("/lookups");
  const novo = lookups.statuses.find((s: any) => s.title === "Novo").id;
  for (let i = 1; i <= 26; i++) expect((await session.post("/leads", { name: `${mark} ${String(i).padStart(2, "0")}`, status_id: novo })).status).toBe(200);

  // No celular a lista vira cartões sem cabeçalho: as células é que dizem quais colunas estão na tela.
  const cells = (title: string) => page.locator(`td[data-green-label="${title}"]`);
  await login(page);
  await goTo(page, "Leads");
  await page.getByRole("searchbox", { name: "Buscar clientes" }).fill(mark);
  await expect(page.getByTestId("lead-total")).toHaveText("27 cliente(s)");
  // O que foi digitado é nome de cliente: não vai para o endereço.
  expect(decodeURIComponent(page.url())).not.toContain("Selecao");

  await page.getByText("Colunas", { exact: true }).click();
  await page.getByRole("group", { name: "Colunas visíveis" }).getByLabel("Telefone").uncheck();
  await expect(cells("Telefone")).toHaveCount(0);
  await page.locator("summary").filter({ hasText: "Colunas (" }).click();
  await expect(page.getByRole("group", { name: "Colunas visíveis" })).toBeHidden();

  // Um da primeira página e um da segunda.
  await page.getByRole("checkbox", { name: `Selecionar ${mark} 26` }).check();
  await page.getByRole("button", { name: "Próxima" }).click();
  await page.getByRole("checkbox", { name: `Selecionar ${mark} 01` }).check();
  await expect(page.getByRole("status").filter({ hasText: "selecionado" })).toContainText("2 selecionado(s)");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Exportar selecionados" }).click()]);
  const csv = await readFile(await download.path(), "utf8");
  expect(csv.split("\r\n")).toHaveLength(3);
  expect(csv).toContain(`${mark} 01`);
  expect(csv).toContain(`${mark} 26`);

  await page.reload();
  await expect(cells("Cliente").first()).toBeVisible();
  await expect(cells("Telefone")).toHaveCount(0);
  // Outra pessoa, no mesmo navegador, não herda a escolha.
  await page.getByRole("button", { name: "Sair" }).click();
  await login(page, "equipe@example.test");
  await goTo(page, "Leads");
  await expect(cells("Cliente").first()).toBeVisible();
  await expect(cells("Telefone").first()).toBeAttached();
  expect(errors).toEqual([]);
});

test("G39 · o funil move pelo teclado, e a tarefa encontra a oportunidade pela busca", async ({ page, request }, info) => {
  const errors = watchErrors(page);
  const name = `Teclado Funil ${info.project.name}`;
  await createLead(request, name);
  await login(page);
  await goTo(page, "Funil / Kanban");
  const column = (title: string) => page.getByRole("region", { name: title, exact: true });
  await page.getByRole("searchbox", { name: "Buscar no funil" }).fill(name);
  await expect(column("Novo").getByRole("article")).toHaveCount(1);
  await column("Novo").getByRole("combobox", { name: `Mover ${name} para` }).selectOption({ label: "Em atendimento" });
  await expect(column("Em atendimento").getByRole("article").filter({ hasText: name })).toBeVisible();
  await expect(column("Novo").getByRole("article")).toHaveCount(0);

  await goTo(page, "Tarefas e lembretes");
  await page.getByRole("button", { name: "Nova tarefa" }).click();
  await dialog(page).getByRole("searchbox", { name: "Lead" }).fill(name);
  await dialog(page).getByRole("button", { name: new RegExp(name) }).click();
  await dialog(page).getByLabel("Título").fill(`Ligar ${info.project.name}`);
  await submit(page);

  // Busca da tabela no servidor, com a linha ligada à oportunidade escolhida.
  await page.getByRole("searchbox", { name: "Buscar na tabela" }).fill(`Ligar ${info.project.name}`);
  const row = page.getByRole("row").filter({ hasText: `Ligar ${info.project.name}` });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(name);
  await expect(page.getByText("1 registro(s)")).toBeVisible();
  // Editar não desfaz o vínculo.
  await row.getByRole("button", { name: "Editar" }).click();
  await expect(dialog(page)).toContainText(name);
  await submit(page);
  await expect(row).toContainText(name);
  expect(errors).toEqual([]);
});
