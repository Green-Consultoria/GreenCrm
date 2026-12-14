import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type Session, type TestApp } from "../support/app";
import { csv, HEADER, multipart, sheetRow, workbook } from "../support/sheets";

// Um CNPJ por formato: o mesmo documento deduplicaria o cliente entre os casos.
const DOCUMENTS = { xlsx: "11.222.333/0001-81", xls: "22.333.444/0001-81", csv: "33.444.555/0001-81" };
let t: TestApp;
let admin: Session;
let other: Session;

beforeAll(async () => {
  t = await createTestApp();
  admin = await t.admin();
  // Pode importar, mas não confirma a prévia de outra pessoa.
  other = await t.login({ email: "outra@example.test", permissions: ["green_crm_view", "green_crm_manage_leads", "green_crm_manage_sales", "green_crm_view_commissions", "green_crm_manage_commissions"] });
});
afterAll(() => t.close());

async function upload(session: Session, name: string, content: Buffer) {
  const body = multipart(name, content);
  const response = await t.app.inject({
    method: "POST", url: "/api/imports/preview", payload: body.payload,
    headers: { authorization: `Bearer ${session.token}`, "content-type": body.contentType },
  });
  return { status: response.statusCode, body: response.json() };
}
const count = async (table: string) => Number((await t.owner.one(`select count(*) as n from green.${table} where not deleted`))!.n);
const good = (client: string, extra = {}) =>
  sheetRow({ client, saleDate: "10/02/2026", operator: "bradesco", plan: "Nacional III", value: "2.000,00", months: { 3: ["100%", "2.000,00"] }, ...extra });

describe("J08 · importação XLSX, XLS e CSV", () => {
  for (const format of ["xlsx", "xls", "csv"] as const) {
    it(`${format}: prévia não grava, confirmação concilia e não repete`, async () => {
      const rows = [HEADER, good(`Cliente ${format} Um`, { document: DOCUMENTS[format] }), good(`Cliente ${format} Dois`, { bonus: "100,00" })];
      const content = format === "csv" ? csv(rows) : workbook({ 2026: rows }, format);
      const before = { sales: await count("sales"), clients: await count("clients"), parts: await count("commission_installments") };

      const preview = await upload(admin, `vendidos.${format}`, content);
      expect(preview.status).toBe(200);
      expect(preview.body.has_errors).toBe(false);
      expect(preview.body.rows.map((r: any) => [r.client, r.sale_value, r.sale_date])).toEqual([
        [`Cliente ${format} Um`, "2000.00", "2026-02-10"],
        [`Cliente ${format} Dois`, "2000.00", "2026-02-10"],
      ]);
      expect(await count("sales")).toBe(before.sales);
      expect(await count("clients")).toBe(before.clients);

      // Outro usuário não confirma a prévia alheia.
      expect((await other.post(`/api/imports/preview/${preview.body.preview_id}/confirm`)).status).toBe(409);

      // Duas confirmações ao mesmo tempo: só uma grava.
      const results = await Promise.all([1, 2].map(() => admin.post(`/api/imports/preview/${preview.body.preview_id}/confirm`)));
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      const report = results.find((r) => r.status === 200)!.body;
      expect(report.batch).toMatchObject({ total_rows: 2, success_rows: 2, error_rows: 0 });
      expect(report.rows.map((r: any) => r.action)).toEqual(["Criar venda", "Criar venda"]);

      expect(await count("sales")).toBe(before.sales + 2);
      expect(await count("clients")).toBe(before.clients + 2);
      // 1 parcela em cada venda + o bônus da segunda.
      expect(await count("commission_installments")).toBe(before.parts + 3);
      expect((await admin.get(`/api/imports/${report.batch.id}`)).body.rows).toHaveLength(2);
    });
  }

  it("linha com erro bloqueia a confirmação inteira", async () => {
    const sales = await count("sales");
    const preview = await upload(admin, "erro.csv", csv([HEADER, good("Boa"), good("", { value: "abc" })]));
    expect(preview.body.has_errors).toBe(true);
    expect(preview.body.rows[1].errors).toEqual(["CLIENTE vazio", "VALOR VENDA invalido"]);
    const confirm = await admin.post(`/api/imports/preview/${preview.body.preview_id}/confirm`);
    expect(confirm.status).toBe(400);
    expect(confirm.body.message).toBe("Corrija os erros bloqueantes antes de confirmar a importacao.");
    expect(await count("sales")).toBe(sales);
  });

  it("escolhe a aba anual, aceita célula de data do Excel e não duplica o cliente pelo documento", async () => {
    const dated = good("Cliente xlsx Um renomeado", { document: "11222333000181" });
    const rows = [HEADER, dated];
    // 45689 = 01/02/2025 como número de série do Excel, formatado como data.
    const cell = { t: "n", v: 45689, z: "dd/mm/yyyy" } as unknown as Date;
    const content = workbook({ Resumo: [["ignorar"]], 2025: rows.map((r, i) => (i ? [r[0]!, r[1]!, cell, ...r.slice(3)] : r)) }, "xlsx");
    const clients = await count("clients");
    const preview = await upload(admin, "anual.xlsx", content);
    expect(preview.body.rows[0].sale_date).toBe("2025-02-01");
    await admin.post(`/api/imports/preview/${preview.body.preview_id}/confirm`);
    expect(await count("clients")).toBe(clients);
    expect((await t.owner.one("select name from green.clients where document_number='11222333000181'"))!.name).toBe("Cliente xlsx Um renomeado");
  });

  it("recusa outros formatos, arquivo corrompido e planilha vazia", async () => {
    expect((await upload(admin, "a.pdf", Buffer.from("x"))).body.message).toBe("Envie um arquivo XLSX, XLS ou CSV.");
    expect((await upload(admin, "a.xlsx", Buffer.from("PK\u0003\u0004quebrado"))).body.message).toBe("Nao foi possivel ler a planilha.");
    expect((await upload(admin, "a.csv", csv([HEADER]))).status).toBe(400);
  });
});
