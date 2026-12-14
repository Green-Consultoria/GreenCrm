/** lista_data_quality.php. */
import { Link, useSearchParams } from "react-router";
import { DollarSign, Eye, ShoppingCart, Target, Users } from "lucide-react";
import { DataTable, useServerList, type Column } from "../table";
import { Badge, IconButton, Page, useModal } from "../ui";
import { KpiCard } from "./dashboard";
import { SaleModal } from "./sales";

const TYPE_BADGE: Record<string, string> = { client: "bg-info", lead: "bg-primary", sale: "bg-warning", commission: "bg-danger" };
const SEVERITY_BADGE: Record<string, string> = { alta: "bg-danger", media: "bg-warning", baixa: "bg-info" };
const SEVERITY_ORDER: Record<string, number> = { alta: 1, media: 2, baixa: 3 };
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function DataQualityPage() {
  const modal = useModal();
  const [params] = useSearchParams();
  const list = useServerList<any, { summary: Record<string, number>; pending_days: number }>("/data-quality", { pending_days: params.get("pending_days") }, "dados-pendentes");

  const openLead = (id: number, title = "Abrir lead") => <Link to={`/green_crm/lead/${id}`} className="btn btn-sm btn-default" title={title} aria-label={title}><Eye size={16} /></Link>;
  const openSale = (id: number, title = "Abrir venda") => (
    <IconButton title={title} onClick={() => modal((close) => <SaleModal id={id} onClose={close} />)}><ShoppingCart size={16} /></IconButton>
  );
  const actions = (r: any) => {
    if (r.type_key === "lead") return openLead(r.lead_id);
    if ((r.type_key === "sale" || r.type_key === "commission") && r.sale_id) return <div className="green-crm-action-group">{openSale(r.sale_id)}{r.lead_id && openLead(r.lead_id)}</div>;
    if (r.lead_id) return openLead(r.lead_id, "Abrir lead do cliente");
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
        <DataTable columns={columns} server={list} rowKey={(r) => `${r.type_key}-${r.record_id}-${r.problem}`} exportName="dados-pendentes" />
      </div>
    </Page>
  );
}
