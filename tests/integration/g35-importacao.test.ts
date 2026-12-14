/** G35 · prévia com totais por mês, limites de leitura, repetidos com decisão registrada e exceções do lote. */
import { deflateRawSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type Session, type TestApp } from "../support/app";
import { csv, HEADER, multipart, sheetRow, workbook, type SheetRow } from "../support/sheets";

let t: TestApp;
let admin: Session;
let outra: Session;

beforeAll(async () => {
  t = await createTestApp();
  admin = await t.admin();
  outra = await t.login({ email: "segunda@example.test", permissions: ["green_crm_view", "green_crm_manage_leads", "green_crm_manage_sales", "green_crm_view_commissions", "green_crm_manage_commissions"] });
});
afterAll(() => t.close());

async function upload(session: Session, content: Buffer, name = "vendidos.csv") {
  const body = multipart(name, content);
  const response = await t.app.inject({ method: "POST", url: "/api/imports/preview", payload: body.payload, headers: { authorization: `Bearer ${session.token}`, "content-type": body.contentType } });
  return { status: response.statusCode, body: response.json() };
}
const confirm = (session: Session, previewId: string, decision: object = {}) => session.post(`/api/imports/preview/${previewId}/confirm`, decision);
const row = (client: string, extra: SheetRow = {}) =>
  sheetRow({ client, saleDate: "10/02/2026", operator: "bradesco", plan: "Nacional III", value: "2.000,00", months: { 3: ["100%", "2.000,00"] }, ...extra });
const sales = async (client: string) =>
  Number((await t.owner.one("select count(*) as n from green.sales s join green.clients c on c.id=s.client_id where c.name=$1 and not s.deleted", [client]))!.n);

describe("G35 · totais por mês", () => {
  it("separa comissão calculada, valor informado e bônus, e o gravado confere com o banco", async () => {
    const content = csv([HEADER, row("Totais Um", { bonus: "100,00", months: { 3: ["100%", "2.000,00"], 4: ["50%", "900,00"] }, legacyTotal: "2.900,00" })]);
    const preview = await upload(admin, content);
    expect(preview.body.totals).toEqual({
      months: [
        { year: 2026, month: 2, installments: 1, commission: "0.00", sheet: "0.00", difference: "0.00", bonus: "100.00" },
        { year: 2026, month: 3, installments: 1, commission: "2000.00", sheet: "2000.00", difference: "0.00", bonus: "0.00" },
        { year: 2026, month: 4, installments: 1, commission: "1000.00", sheet: "900.00", difference: "-100.00", bonus: "0.00" },
      ],
      rows: 1, sale_value: "2000.00", commission: "3000.00", bonus: "100.00", expected: "3100.00", legacy_total: "2900.00",
    });
    expect(preview.body.repeated).toEqual({ lines: [], file: null });

    const report = (await confirm(admin, preview.body.preview_id)).body;
    expect(report.batch).toMatchObject({ success_rows: 1, skipped_rows: 0, repeated_decision: null, decision_reason: null });
    expect(report.batch.totals.recorded).toEqual(preview.body.totals);
    const stored = await t.owner.query(
      "select i.due_month, sum(i.expected_amount) as total from green.commission_installments i join green.sales s on s.id=i.sale_id join green.clients c on c.id=s.client_id where c.name='Totais Um' group by 1 order by 1",
    );
    expect(stored).toEqual([{ due_month: 2, total: "100.00" }, { due_month: 3, total: "2000.00" }, { due_month: 4, total: "1000.00" }]);
    // A prévia confirmada não guarda uma segunda cópia da planilha.
    expect((await t.owner.one("select jsonb_array_length(rows) as n from green.import_previews where id=$1", [preview.body.preview_id]))!.n).toBe(0);
  });

  it("linha que falha ao gravar fica registrada como exceção e sai do total gravado", async () => {
    const preview = await upload(admin, csv([HEADER, row("Cabe no cadastro"), row("N".repeat(600))]));
    expect(preview.body.has_errors).toBe(false);
    const report = (await confirm(admin, preview.body.preview_id)).body;
    expect(report.batch).toMatchObject({ total_rows: 2, success_rows: 1, error_rows: 1 });
    expect(report.rows[1]).toMatchObject({ action: "Erro", target_id: 0 });
    expect(report.rows[1].error_message).toContain("Erro ao gravar a linha");
    expect([report.batch.totals.planned.commission, report.batch.totals.recorded.commission]).toEqual(["4000.00", "2000.00"]);
  });
});

describe("G35 · o que já foi gravado exige decisão", () => {
  const file = csv([HEADER, row("Repetido Arquivo")]);
  let first: number;

  it("o mesmo arquivo de novo é apontado e não confirma sem escolha", async () => {
    const preview = await upload(admin, file);
    expect(preview.body.repeated).toEqual({ lines: [], file: null });
    first = (await confirm(admin, preview.body.preview_id)).body.batch.id;

    const again = await upload(admin, file);
    expect(again.body.repeated).toMatchObject({ lines: [2], file: { batch_id: first, imported_by: "admin" } });
    const blocked = await confirm(admin, again.body.preview_id);
    expect(blocked.status).toBe(422);
    expect(blocked.body.message).toBe("Esta planilha repete o que já foi importado. Escolha ignorar as linhas repetidas ou importar mesmo assim.");
    expect((await confirm(admin, again.body.preview_id, { repeated: "import", reason: "curto" })).status).toBe(422);
    expect(await sales("Repetido Arquivo")).toBe(1);

    // A prévia continua pendente depois da recusa; ignorar grava o lote com a escolha e nada novo.
    const report = (await confirm(admin, again.body.preview_id, { repeated: "skip" })).body;
    expect(report.batch).toMatchObject({ total_rows: 1, success_rows: 0, error_rows: 0, skipped_rows: 1, repeated_decision: "skip" });
    expect(report.rows[0]).toMatchObject({ action: "Ignorada (repetida)", target_id: 0 });
    expect(report.rows[0].warning_message).toMatch(/Já existe a venda SALE-\d{4}-\d{6}/);
    expect(await sales("Repetido Arquivo")).toBe(1);
  });

  it("outro arquivo com a mesma venda ignora só a repetida", async () => {
    const preview = await upload(admin, csv([HEADER, row("Repetido Arquivo"), row("Venda Nova")]));
    expect(preview.body.repeated).toEqual({ lines: [2], file: null });
    const report = (await confirm(admin, preview.body.preview_id, { repeated: "skip" })).body;
    expect(report.batch).toMatchObject({ success_rows: 1, skipped_rows: 1 });
    expect([await sales("Repetido Arquivo"), await sales("Venda Nova")]).toEqual([1, 1]);
  });

  it("importar mesmo assim cria outra venda e guarda o motivo no lote e na auditoria", async () => {
    const preview = await upload(admin, file);
    const reason = "Segundo contrato do mesmo cliente, conferido com o financeiro.";
    const report = (await confirm(admin, preview.body.preview_id, { repeated: "import", reason })).body;
    expect(report.batch).toMatchObject({ success_rows: 1, skipped_rows: 0, repeated_decision: "import", decision_reason: reason });
    expect(await sales("Repetido Arquivo")).toBe(2);
    const entry = await t.owner.one("select * from green.audit_logs where entity_type='import' and entity_id=$1", [report.batch.id]);
    expect(JSON.stringify(entry)).toContain(reason);
    expect((await admin.get(`/api/imports/${report.batch.id}`)).body.batch).toMatchObject({ imported_by_name: "admin", decision_reason: reason });
  });

  it("linha repetida dentro do próprio arquivo também pede decisão", async () => {
    const preview = await upload(admin, csv([HEADER, row("Em Dobro"), row("Em Dobro")]));
    expect(preview.body.repeated).toEqual({ lines: [3], file: null });
    expect((await confirm(admin, preview.body.preview_id)).status).toBe(422);
    expect((await confirm(admin, preview.body.preview_id, { repeated: "skip" })).status).toBe(200);
    expect(await sales("Em Dobro")).toBe(1);
  });

  it("duas pessoas com prévias da mesma planilha: a segunda precisa gerar de novo", async () => {
    const content = csv([HEADER, row("Corrida de Prévias")]);
    const a = await upload(admin, content);
    const b = await upload(outra, content);
    const results = await Promise.all([confirm(admin, a.body.preview_id), confirm(outra, b.body.preview_id)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 409)!.body.message).toBe("Outra importação gravou dados iguais depois desta prévia. Gere a prévia de novo.");
    expect(await sales("Corrida de Prévias")).toBe(1);
  });

  it("confirmar de novo a mesma prévia não grava outra vez", async () => {
    const preview = await upload(admin, csv([HEADER, row("Uma Vez Só")]));
    expect((await confirm(admin, preview.body.preview_id)).status).toBe(200);
    expect((await confirm(admin, preview.body.preview_id, { repeated: "import", reason: "insistindo na mesma prévia" })).status).toBe(409);
    expect(await sales("Uma Vez Só")).toBe(1);
  });
});

/** ZIP mínimo montado à mão, com o tamanho declarado mentindo para menos. */
function zip(name: string, content: Buffer) {
  const data = deflateRawSync(content);
  const file = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(100, 22);
  local.writeUInt16LE(file.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(100, 24);
  central.writeUInt16LE(file.length, 28);
  const body = Buffer.concat([local, file, data]);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + file.length, 12);
  end.writeUInt32LE(body.length, 16);
  return Buffer.concat([body, central, file, end]);
}

describe("G35 · limites de leitura", () => {
  it("recusa o que infla além do limite, mesmo declarando tamanho pequeno", async () => {
    const bomb = zip("xl/worksheets/sheet1.xml", Buffer.alloc(70 * 1024 * 1024, 32));
    expect(bomb.length).toBeLessThan(1024 * 1024);
    for (const name of ["bomba.xlsx", "bomba.xls", "bomba.csv"]) {
      const res = await upload(admin, bomb, name);
      expect([res.status, res.body.message]).toEqual([413, "A planilha descompactada passa de 60 MB. Divida o arquivo."]);
    }
  });

  it("CSV respeita o teto de linhas, de colunas e de tamanho da célula", async () => {
    const many = await upload(admin, csv([HEADER, ...Array.from({ length: 5001 }, (_, i) => row(`Linha ${i}`))]));
    expect(many.body.message).toBe("A planilha passa de 5000 linhas. Divida o arquivo.");
    const huge = await upload(admin, csv([HEADER, row("X".repeat(2001))]));
    expect(huge.body.message).toBe("A linha 2 tem uma célula com mais de 2000 caracteres.");
    const separators = await upload(admin, Buffer.from(";".repeat(3_000_000)));
    expect(separators.body.message).toBe("A planilha não tem linhas para importar.");
    const wide = await upload(admin, csv([HEADER, [...row("Muitas Colunas"), ...Array.from({ length: 500 }, () => "x")]]));
    expect(wide.body.rows[0].raw).toHaveLength(60);
  });

  it("um XLSX comum passa pela conferência", async () => {
    const res = await upload(admin, workbook({ 2026: [HEADER, row("Planilha Comum")] }, "xlsx"), "comum.xlsx");
    expect(res.status).toBe(200);
    expect(res.body.rows[0].client).toBe("Planilha Comum");
  });
});
