/** lista_data_quality.php. */
import { Link, useSearchParams } from "react-router";
import { DollarSign, Eye, ShoppingCart, Target, Users, Wrench } from "lucide-react";
import { useAbilities } from "../session";
import { DataTable, useServerList, type Column } from "../table";
import { Badge, IconButton, Options, Page, useModal } from "../ui";
import { KpiCard } from "./dashboard";
import { FollowupModal, LeadModal } from "./lead-modals";
import { SaleModal } from "./sales";

const TYPE_BADGE: Record<string, string> = { client: "bg-info", lead: "bg-primary", sale: "bg-warning", commission: "bg-danger" };
const SEVERITY_BADGE: Record<string, string> = { alta: "bg-danger", media: "bg-warning", baixa: "bg-info" };
const SEVERITY_ORDER: Record<string, number> = { alta: 1, media: 2, baixa: 3 };
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function DataQualityPage() {
  const modal = useModal();
  const may = useAbilities();
  const [params, setParams] = useSearchParams();
  const responsible = params.get("responsavel") ?? "";
  const list = useServerList<any, { summary: Record<string, number>; pending_days: number; members: { id: number; name: string }[] }>(
    "/data-quality", { pending_days: params.get("pending_days"), responsible_id: responsible }, "dados-pendentes",
  );

  const openLead = (id: number, title = "Abrir lead") => <Link to={`/green_crm/lead/${id}`} className="btn btn-sm btn-default" title={title} aria-label={title}><Eye size={16} /></Link>;
  const openSale = (id: number, title = "Abrir venda") => (
    <IconButton title={title} onClick={() => modal((close) => <SaleModal id={id} onClose={close} />)}><ShoppingCart size={16} /></IconButton>
  );
  /** Abre direto o que resolve a pendência: o retorno para "sem próximo follow-up", o cadastro para o resto. */
  const fix = (r: any) => (
    <IconButton
      title="Corrigir"
      onClick={() => modal((close) => (r.problem === "sem proximo follow-up" ? <FollowupModal leadId={r.lead_id} done={false} onClose={close} /> : <LeadModal id={r.lead_id} onClose={close} />))}
    >
      <Wrench size={16} />
    </IconButton>
  );
  const actions = (r: any) => {
    if (r.type_key === "lead") return <div className="green-crm-action-group">{may.manageLeads && fix(r)}{openLead(r.lead_id)}</div>;
    if ((r.type_key === "sale" || r.type_key === "commission") && r.sale_id) return <div className="green-crm-action-group">{openSale(r.sale_id)}{r.lead_id && openLead(r.lead_id)}</div>;
    if (r.lead_id) return <div className="green-crm-action-group">{may.manageLeads && fix(r)}{openLead(r.lead_id, "Abrir lead do cliente")}</div>;
    if (r.sale_id) return openSale(r.sale_id, "Abrir venda do cliente");
    return <span className="text-off">Sem lead/venda</span>;
  };

  const columns: Column<any>[] = [
    { title: "Tipo", field: "type", value: (r) => r.type, cell: (r) => <Badge className={TYPE_BADGE[r.type_key]!}>{r.type}</Badge> },
    { title: "Registro", field: "record_label", value: (r) => r.record_label },
    { title: "Cliente", field: "client_name", className: "green-col-client", value: (r) => r.client_name },
    { title: "Problema", field: "problem", value: (r) => r.problem },
    { title: "Gravidade", field: "severity", value: (r) => capitalize(r.severity), sort: (r) => SEVERITY_ORDER[r.severity]!, cell: (r) => <Badge className={SEVERITY_BADGE[r.severity]!}>{capitalize(r.severity)}</Badge> },
    { title: "Acao sugerida", field: "suggested_action", value: (r) => r.suggested_action },
    { title: "Responsável", field: "responsible_name", value: (r) => r.responsible_name || "-" },
    { title: "Idade (dias)", field: "age_days", className: "text-center", value: (r) => r.age_days, sort: (r) => r.age_days },
    { title: "Ações", className: "option", cell: actions },
  ];

  const summary = list.query.data?.summary;
  return (
    <Page title="Dados Pendentes">
      <div className="green-crm-content-panel">
        <div className="row">
          <KpiCard col="col-lg-3 col-sm-6" label="Clientes incompletos" value={summary?.clients ?? "-"} icon={Users} color="info" />
          <KpiCard col="col-lg-3 col-sm-6" label="Leads incompletos" value={summary?.leads ?? "-"} icon={Target} color="primary" />
          <KpiCard col="col-lg-3 col-sm-6" label="Vendas com pendencia" value={summary?.sales ?? "-"} icon={ShoppingCart} color="warning" />
          <KpiCard col="col-lg-3 col-sm-6" label="Comissoes divergentes" value={summary?.commissions ?? "-"} icon={DollarSign} color="danger" />
        </div>
        {list.query.data && <div className="text-off mb-3">Implantacao pendente antiga: mais de {list.query.data.pending_days} dias.</div>}
        <div className="row">
          <label className="col-md-3 mb-3">
            <span className="d-block mb-1">Responsável</span>
            <select
              className="form-select"
              value={responsible}
              onChange={(e) => setParams((next) => { if (e.target.value) next.set("responsavel", e.target.value); else next.delete("responsavel"); return next; }, { replace: true })}
            >
              <Options items={(list.query.data?.members ?? []).map((m) => ({ id: m.id, label: m.name }))} blank="Todos" />
            </select>
          </label>
        </div>
        <DataTable columns={columns} server={list} rowKey={(r) => `${r.type_key}-${r.record_id}-${r.problem}`} exportName="dados-pendentes" />
      </div>
    </Page>
  );
}
