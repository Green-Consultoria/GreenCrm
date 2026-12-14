/** Grades, versões e regras de comissão (lista, view_commission_grade, view_commission_grade_version e modais). */
import { useState } from "react";
import { Link, useParams } from "react-router";
import { ArrowLeft, Ban, Calculator, CirclePlus, CircleX, Copy, List, Pencil } from "lucide-react";
import { formatDate, multiplierPercent } from "@green/domain";
import { post } from "../api";
import { useSession } from "../session";
import { SimulateModal } from "./commission-preview";
import { DataTable, type Column } from "../table";
import { Badge, Field, FormModal, IconButton, Loading, Modal, Options, Page, useAction, useApi, useFields, useFresh, useLookups, useModal, type Lookups, offered } from "../ui";

const statusOptions = (values: string[]) => values.map((id) => ({ id, label: id }));
const statusBadge = (status: string, active: string) => <Badge className={status === active ? "bg-success" : "bg-secondary"}>{status}</Badge>;

function GradeModal({ grade, onClose }: { grade?: any; onClose: () => void }) {
  const f = useFields(grade ?? { status: "Ativa" });
  const { name, partner_name, description, status } = f.values;
  return (
    <FormModal title={grade ? "Editar grade" : "Nova grade"} onClose={onClose} onSubmit={() => post("/grades", { id: grade?.id, name, partner_name, description, status })}>
      <Field label="Nome"><input className="form-control" required {...f.bind("name")} /></Field>
      <Field label="Parceiro"><input className="form-control" placeholder="Ex.: Ramed, Serra" {...f.bind("partner_name")} /></Field>
      <Field label="Descrição"><textarea className="form-control" rows={3} {...f.bind("description")} /></Field>
      <Field label="Status"><select className="form-select" {...f.bind("status")}><Options blank={false} items={statusOptions(["Ativa", "Inativa"])} /></select></Field>
    </FormModal>
  );
}

export function GradesPage() {
  const modal = useModal();
  const action = useAction();
  const manage = useSession().me.abilities.manageCommissionGrades;
  const list = useApi<{ data: any[] }>("/grades");

  const columns: Column<any>[] = [
    { title: "Nome", value: (g) => g.name, cell: (g) => <Link to={`/green_crm/commission_grade/${g.id}`}>{g.name}</Link> },
    { title: "Parceiro", value: (g) => g.partner_name || "-" },
    { title: "Status", value: (g) => g.status, cell: (g) => statusBadge(g.status, "Ativa") },
    { title: "Versões", value: (g) => Number(g.versions_count), className: "text-center" },
    { title: "Atualizado em", value: (g) => formatDate(g.updated_at, true), sort: (g) => g.updated_at ?? "" },
    {
      title: "Ações",
      className: "option",
      cell: (g) => (
        <div className="green-crm-action-group">
          <Link className="btn btn-default btn-sm" title="Ver versões" aria-label="Ver versões" to={`/green_crm/commission_grade/${g.id}`}><List size={16} /></Link>
          {manage && (
            <>
              <IconButton title="Editar" onClick={() => modal((close) => <GradeModal grade={g} onClose={close} />)}><Pencil size={16} /></IconButton>
              {g.status === "Ativa" && (
                <IconButton title="Inativar" onClick={() => action(() => post(`/grades/${g.id}/inactivate`), { title: "Inativar esta grade?", label: "Inativar" })}><Ban size={16} /></IconButton>
              )}
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    <Page
      title="Grades de comissão"
      subtitle="Grades/tabelas de comissão por parceiro (ex.: Ramed, Serra). Cada grade tem versões com vigência; vendas congelam a versão usada."
      actions={manage && <button type="button" className="btn btn-primary" onClick={() => modal((close) => <GradeModal onClose={close} />)}><CirclePlus size={16} /> Nova grade</button>}
    >
      <div className="green-crm-content-panel"><DataTable columns={columns} rows={list.data?.data} error={list.error} onRefresh={() => list.refetch()} /></div>
    </Page>
  );
}

function VersionModal({ gradeId, version, onClose }: { gradeId: number; version?: any; onClose: () => void }) {
  const f = useFields(version ?? { status: "Ativa" });
  const { version_name, valid_from, valid_until, source_file_name, notes, status } = f.values;
  return (
    <FormModal
      title={version ? "Editar versão" : "Nova versão"}
      onClose={onClose}
      onSubmit={() => post("/grade-versions", { id: version?.id, grade_id: gradeId, version_name, valid_from, valid_until, source_file_name, notes, status })}
    >
      <Field label="Nome da versão"><input className="form-control" required placeholder="Ex.: Junho 2026 - 03062026" {...f.bind("version_name")} /></Field>
      <Field label="Vigência início" col={6}><input className="form-control" type="date" {...f.bind("valid_from")} /></Field>
      <Field label="Vigência fim" col={6} hint="Deixe em branco se ainda vigente."><input className="form-control" type="date" {...f.bind("valid_until")} /></Field>
      <Field label="Arquivo/origem"><input className="form-control" placeholder="Nome do PDF/planilha de origem" {...f.bind("source_file_name")} /></Field>
      <Field label="Observações"><textarea className="form-control" rows={2} {...f.bind("notes")} /></Field>
      <Field label="Status"><select className="form-select" {...f.bind("status")}><Options blank={false} items={statusOptions(["Ativa", "Inativa"])} /></select></Field>
    </FormModal>
  );
}

function DuplicateModal({ id, onClose }: { id: number; onClose: () => void }) {
  const f = useFields({});
  return (
    <FormModal title="Duplicar versão" submitLabel="Duplicar" size="md" onClose={onClose} onSubmit={() => post(`/grade-versions/${id}/duplicate`, f.values)}>
      <Field label="Nome da nova versão (cópia)"><input className="form-control" autoFocus {...f.bind("version_name")} /></Field>
    </FormModal>
  );
}

export function GradePage() {
  const id = Number(useParams().id);
  const data = useApi<{ grade: any; versions: any[] }>(`/grades/${id}`);
  const modal = useModal();
  const action = useAction();
  const manage = useSession().me.abilities.manageCommissionGrades;

  const columns: Column<any>[] = [
    { title: "Versão", value: (v) => v.version_name, cell: (v) => <Link to={`/green_crm/commission_grade_version/${v.id}`}>{v.version_name}</Link> },
    { title: "Vigência início", value: (v) => formatDate(v.valid_from), sort: (v) => v.valid_from ?? "" },
    { title: "Vigência fim", value: (v) => formatDate(v.valid_until), sort: (v) => v.valid_until ?? "" },
    { title: "Status", value: (v) => v.status, cell: (v) => statusBadge(v.status, "Ativa") },
    { title: "Regras", value: (v) => Number(v.rules_count), className: "text-center" },
    { title: "Vendas", value: (v) => Number(v.sales_count), className: "text-center" },
    { title: "Arquivo/origem", value: (v) => v.source_file_name || "-" },
    {
      title: "Ações",
      className: "option",
      cell: (v) => (
        <div className="green-crm-action-group">
          <Link className="btn btn-default btn-sm" title="Ver regras" aria-label="Ver regras" to={`/green_crm/commission_grade_version/${v.id}`}><List size={16} /></Link>
          {manage && (
            <>
              <IconButton title="Editar" onClick={() => modal((close) => <VersionModal gradeId={id} version={v} onClose={close} />)}><Pencil size={16} /></IconButton>
              <IconButton title="Duplicar versão" onClick={() => modal((close) => <DuplicateModal id={v.id} onClose={close} />)}><Copy size={16} /></IconButton>
              {v.status === "Ativa" && (
                <IconButton title="Inativar" onClick={() => action(() => post(`/grade-versions/${v.id}/inactivate`), { title: "Inativar esta versão?", label: "Inativar" })}><Ban size={16} /></IconButton>
              )}
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    <Loading query={data}>
      {({ grade, versions }) => (
        <Page
          title={<><Link to="/green_crm/commission_grades" className="text-off me-2" aria-label="Voltar para as grades"><ArrowLeft size={18} /></Link>{grade.name}{grade.partner_name ? ` (${grade.partner_name})` : ""}</>}
          actions={<>
            <button type="button" className="btn btn-default" onClick={() => modal((close) => <SimulateModal gradeId={id} onClose={close} />)}><Calculator size={16} /> Simular comissão</button>
            {manage && <button type="button" className="btn btn-primary" onClick={() => modal((close) => <VersionModal gradeId={id} onClose={close} />)}><CirclePlus size={16} /> Nova versão</button>}
          </>}
        >
          <div className="green-crm-content-panel">
            <div className="text-off mb-2">Versões da grade. Cada venda usa a versão vigente na data da venda e a congela; alterar/criar versões não muda vendas antigas.</div>
            <DataTable columns={columns} rows={versions} onRefresh={() => data.refetch()} />
          </div>
        </Page>
      )}
    </Loading>
  );
}

// ---- Regras ----

interface Installment { key: number; installment_no: number; installment_label: string; commission_rate: string; due_offset_months: number; notes: string }
let installmentKey = 0;
const blankInstallment = (n: number): Installment => ({ key: ++installmentKey, installment_no: n, installment_label: `${n}ª`, commission_rate: "", due_offset_months: n - 1, notes: "" });

function RuleModal({ versionId, ruleId, onClose }: { versionId: number; ruleId?: number; onClose: () => void }) {
  const lookups = useLookups();
  const current = useFresh<{ rule: any; installments: any[] }>(`/grade-rules/${ruleId}`, !!ruleId);
  if (!lookups.data || (ruleId && !current.data)) {
    return <Modal title="Regra" onClose={onClose} size="xl"><div className="modal-body text-off">Carregando…</div></Modal>;
  }
  return <RuleForm versionId={versionId} rule={current.data?.rule} installments={current.data?.installments ?? []} lookups={lookups.data} onClose={onClose} />;
}

function RuleForm({ versionId, rule, installments, lookups, onClose }: { versionId: number; rule?: any; installments: any[]; lookups: Lookups; onClose: () => void }) {
  const f = useFields(rule ?? { status: "Ativo" });
  const [rows, setRows] = useState<Installment[]>(() =>
    installments.length
      ? installments.map((i) => ({
          key: ++installmentKey, installment_no: i.installment_no, installment_label: i.installment_label ?? "",
          commission_rate: i.commission_rate ?? "", due_offset_months: i.due_offset_months ?? 0, notes: i.notes ?? "",
        }))
      : [blankInstallment(1)],
  );
  const change = (key: number, patch: Partial<Installment>) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const fields = ["operator_id", "operator_name_text", "plan_id", "product_name", "product_type", "lives_range_text", "total_multiplier", "notes", "status"];

  return (
    <FormModal
      title={rule ? "Editar regra" : "Nova regra"}
      submitLabel="Salvar regra"
      size="xl"
      onClose={onClose}
      onSubmit={() =>
        post("/grade-rules", {
          id: rule?.id,
          grade_version_id: versionId,
          ...Object.fromEntries(fields.map((k) => [k, f.values[k] ?? ""])),
          installments: rows.map(({ key, ...row }) => row),
        })
      }
    >
      <Field label="Operadora (cadastrada)" col={6}><select className="form-select" {...f.bind("operator_id")}><Options items={offered(lookups.operators, f.values.operator_id).map((o) => ({ id: o.id, label: o.name }))} /></select></Field>
      <Field label="Operadora (texto livre)" col={6}><input className="form-control" placeholder="Use quando a operadora ainda não está cadastrada" {...f.bind("operator_name_text")} /></Field>
      <Field label="Plano (cadastrado)" col={6}>
        <select className="form-select" {...f.bind("plan_id")}>
          <Options items={offered(lookups.plans, f.values.plan_id).map((p) => ({ id: p.id, label: [p.operator_name, p.name].filter(Boolean).join(" - ") }))} />
        </select>
      </Field>
      <Field label="Produto/linha" col={6}><input className="form-control" placeholder="Ex.: Individual, Sênior, PME, Odonto" {...f.bind("product_name")} /></Field>
      <Field label="Tipo de produto" col={6}><input className="form-control" placeholder="Ex.: Saúde, Odonto, PME, Adesão" {...f.bind("product_type")} /></Field>
      <Field label="Faixa de vidas" col={6}><input className="form-control" placeholder="Ex.: 2 a 29 vidas" {...f.bind("lives_range_text")} /></Field>
      <Field label="Comissão total (multiplicador)"><input className="form-control" placeholder="Ex.: 3,5 para 350% (deixe em branco para somar das parcelas)" {...f.bind("total_multiplier")} /></Field>
      <Field label="Observações"><textarea className="form-control" rows={2} {...f.bind("notes")} /></Field>
      <Field label="Status"><select className="form-select" {...f.bind("status")}><Options blank={false} items={statusOptions(["Ativo", "Inativo"])} /></select></Field>
      <div className="col-12">
        <h5>Distribuição das parcelas</h5>
        <div className="text-off mb-2">Use multiplicador decimal: 100% = 1,0 · 75% = 0,75 · 50% = 0,5. "Offset (meses)" = quantos meses após a venda a parcela vence.</div>
        <div className="table-responsive">
          <table className="table table-bordered green-schedule-table">
            <thead><tr><th>Nº</th><th>Label</th><th>Percentual</th><th>Offset (meses)</th><th>Observação</th><th /></tr></thead>
            <tbody>
              {rows.map((row, index) => {
                const cell = (name: keyof Installment, title: string, props: Record<string, unknown> = {}) => (
                  <input className="form-control" aria-label={`${title} da parcela ${index + 1}`} value={row[name]} onChange={(e) => change(row.key, { [name]: e.target.value } as Partial<Installment>)} {...props} />
                );
                return (
                  <tr key={row.key}>
                    <td>{cell("installment_no", "Número", { type: "number", min: 1 })}</td>
                    <td>{cell("installment_label", "Label", { placeholder: "Ex.: 1ª, 13ª, 25ª" })}</td>
                    <td>{cell("commission_rate", "Percentual", { placeholder: "1,0" })}</td>
                    <td>{cell("due_offset_months", "Offset", { type: "number", min: 0 })}</td>
                    <td>{cell("notes", "Observação")}</td>
                    <td className="text-center"><IconButton title={`Remover parcela ${index + 1}`} onClick={() => rows.length > 1 && setRows(rows.filter((r) => r.key !== row.key))}><CircleX size={16} /></IconButton></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <button type="button" className="btn btn-default btn-sm" onClick={() => setRows([...rows, blankInstallment(rows.length + 1)])}><CirclePlus size={16} /> Adicionar parcela</button>
      </div>
    </FormModal>
  );
}

export function VersionPage() {
  const id = Number(useParams().id);
  const data = useApi<{ version: any; rules: any[] }>(`/grade-versions/${id}`);
  const modal = useModal();
  const action = useAction();
  const manage = useSession().me.abilities.manageCommissionGrades;

  const columns: Column<any>[] = [
    { title: "Operadora", value: (r) => r.operator_display_name || "-" },
    { title: "Produto/plano", value: (r) => r.product_name || r.plan_registered_name || "-" },
    { title: "Tipo", value: (r) => r.product_type || "-" },
    { title: "Faixa de vidas", value: (r) => r.lives_range_text || "-" },
    { title: "Comissão total", value: (r) => multiplierPercent(r.total_multiplier), sort: (r) => Number(r.total_multiplier ?? 0), className: "text-end" },
    { title: "Distribuição", value: (r) => `${Number(r.installments_count)} parcela(s)`, className: "text-center" },
    { title: "Status", value: (r) => r.status, cell: (r) => statusBadge(r.status, "Ativo") },
    {
      title: "Ações",
      className: "option",
      cell: (r) =>
        manage && (
          <div className="green-crm-action-group">
            <IconButton title="Editar" onClick={() => modal((close) => <RuleModal versionId={id} ruleId={r.id} onClose={close} />)}><Pencil size={16} /></IconButton>
            {r.status === "Ativo" && (
              <IconButton title="Inativar" onClick={() => action(() => post(`/grade-rules/${r.id}/inactivate`), { title: "Inativar esta regra?", label: "Inativar" })}><Ban size={16} /></IconButton>
            )}
          </div>
        ),
    },
  ];

  return (
    <Loading query={data}>
      {({ version, rules }) => (
        <Page
          title={<><Link to={`/green_crm/commission_grade/${version.grade_id}`} className="text-off me-2" aria-label="Voltar para a grade"><ArrowLeft size={18} /></Link>Regras: {version.grade_name} / {version.version_name}</>}
          actions={<>
            <button type="button" className="btn btn-default" onClick={() => modal((close) => <SimulateModal gradeId={version.grade_id} onClose={close} />)}><Calculator size={16} /> Simular comissão</button>
            {manage && <button type="button" className="btn btn-primary" onClick={() => modal((close) => <RuleModal versionId={id} onClose={close} />)}><CirclePlus size={16} /> Nova regra</button>}
          </>}
        >
          <div className="green-crm-content-panel">
            <div className="text-off mb-2">
              Vigência: {formatDate(version.valid_from)} até {version.valid_until ? formatDate(version.valid_until) : "atual"}.
              {version.notes ? ` · ${version.notes}` : ""}
            </div>
            <DataTable columns={columns} rows={rules} onRefresh={() => data.refetch()} />
          </div>
        </Page>
      )}
    </Loading>
  );
}
