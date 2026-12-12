import { expect, test } from "@playwright/test";
import { dialog, goTo, login, submit, watchErrors } from "./helpers";

test("J02 · cadastra PF e PJ, edita contatos e vidas, abre as 11 abas e persiste após recarregar", async ({ page }, info) => {
  const errors = watchErrors(page);
  const tag = info.project.name;
  const pf = `Pessoa Sintética ${tag}`;
  const pj = `Empresa Sintética ${tag}`;
  await login(page);
  await goTo(page, "Leads");

  await page.getByRole("button", { name: "Novo cliente" }).click();
  await dialog(page).getByRole("textbox", { name: "Nome", exact: true }).fill(pf);
  await dialog(page).getByRole("combobox", { name: "Tipo", exact: true }).selectOption("PF");
  await dialog(page).getByRole("textbox", { name: "WhatsApp/Telefone" }).fill(tag === "desktop" ? "11987650001" : "11987650002");
  await dialog(page).getByRole("combobox", { name: "Operadora atual" }).selectOption({ label: "AMIL" });
  await dialog(page).getByRole("textbox", { name: "Valor pago" }).fill("1.234,56");
  await dialog(page).getByRole("textbox", { name: "Valor proposta" }).fill("999,90");
  await submit(page);
  await expect(page.getByText("Lead salvo com sucesso.")).toBeVisible();

  await page.getByRole("button", { name: "Novo cliente" }).click();
  await dialog(page).getByRole("textbox", { name: "Nome", exact: true }).fill(pj);
  await dialog(page).getByRole("combobox", { name: "Tipo", exact: true }).selectOption("PJ");
  await dialog(page).getByRole("textbox", { name: "CPF/CNPJ" }).fill(tag === "desktop" ? "11.222.333/0001-81" : "22.333.444/0001-81");
  await submit(page);

  await page.getByRole("searchbox", { name: "Buscar na tabela" }).fill(pf);
  const row = page.getByRole("row").filter({ hasText: pf });
  await expect(row).toContainText("1.234,56");
  await expect(row).toContainText("999,90");
  await row.getByRole("link", { name: "Abrir ficha" }).click();

  await expect(page.getByRole("tab")).toHaveText([
    "Resumo", "Dados do cliente", "Contatos", "Vidas", "Necessidade / plano atual", "Cotações", "Vendas", "Comissões", "Histórico", "Tarefas", "Auditoria",
  ]);
  const panel = page.getByRole("tabpanel");
  const tab = (name: string) => page.getByRole("tab", { name, exact: true }).click();
  for (const name of await page.getByRole("tab").allTextContents()) {
    await tab(name);
    await expect(panel).toBeVisible();
  }

  await tab("Contatos");
  await panel.getByRole("button", { name: "Adicionar contato" }).click();
  await dialog(page).getByRole("textbox", { name: "Nome" }).fill("Contato Secundário");
  await dialog(page).getByRole("textbox", { name: "Email" }).fill(`contato.${tag}@example.test`);
  await submit(page);
  const contact = panel.getByRole("row").filter({ hasText: "Contato Secundário" });
  await contact.getByRole("button", { name: "Editar contato" }).click();
  await dialog(page).getByRole("textbox", { name: "Cargo/função" }).fill("Financeiro");
  await submit(page);
  await expect(contact).toContainText("Financeiro");

  await tab("Vidas");
  await panel.getByRole("button", { name: "Adicionar vida" }).click();
  await dialog(page).getByRole("textbox", { name: "Nome" }).fill("Dependente Um");
  await dialog(page).getByRole("spinbutton", { name: "Idade" }).fill("10");
  await submit(page);
  const life = panel.getByRole("row").filter({ hasText: "Dependente Um" });
  await life.getByRole("button", { name: "Editar vida" }).click();
  await dialog(page).getByRole("textbox", { name: "Parentesco" }).fill("Filho");
  await submit(page);
  await expect(life).toContainText("Filho");

  await tab("Histórico");
  await panel.getByRole("button", { name: "Registrar interação" }).click();
  await dialog(page).getByRole("textbox", { name: "Assunto" }).fill("Ligação de teste");
  await dialog(page).getByRole("textbox", { name: "Descricao" }).fill("Cliente pediu proposta.");
  await submit(page);
  await expect(panel.getByRole("row").filter({ hasText: "Ligação de teste" })).toBeVisible();

  await tab("Tarefas");
  await panel.getByRole("button", { name: "Criar tarefa" }).click();
  await dialog(page).getByRole("textbox", { name: "Título" }).fill("Retornar contato");
  await submit(page);
  const task = panel.getByRole("row").filter({ hasText: "Retornar contato" });
  await task.getByRole("button", { name: "Concluir" }).click();
  await expect(page.getByText("Tarefa concluida.")).toBeVisible();
  await expect(task.getByRole("button", { name: "Concluir" })).toHaveCount(0);

  await tab("Auditoria");
  await expect(panel.getByRole("row").filter({ hasText: "lead #" }).first()).toBeVisible();

  await page.reload();
  await expect(page.getByRole("tab", { name: "Auditoria" })).toHaveAttribute("aria-selected", "true");
  await tab("Contatos");
  await expect(contact).toContainText("Financeiro");
  await tab("Vidas");
  await expect(life).toContainText("Filho");
  expect(errors).toEqual([]);
});
