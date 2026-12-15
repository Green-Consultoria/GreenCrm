/** lista_ad_campaigns, lista_ad_sets, lista_ads, modal_ad e roi_por_venda. */
import { useState } from "react";
import { Link } from "react-router";
import { CirclePlus, Pencil, Search, Trash2, XCircle } from "lucide-react";
import { formatDate, formatMoney, formatNumber } from "@green/domain";
import { del, post, qs } from "../api";
import { useSession } from "../session";
import { DataTable, type Column } from "../table";
import { Badge, Field, FormModal, IconButton, Modal, moneyInput, Options, Page, SimpleTable, useAction, useApi, useFields, useFresh, useModal } from "../ui";

type Kind = "campaign" | "adset" | "ad";

const STATUS: Record<string, [label: string, badge: string]> = {
  active: ["Ativo", "bg-success"], paused: ["Pausado", "bg-warning"], archived: ["Arquivado", "bg-secondary"], unknown: ["—", "bg-light text-dark"],
};
const STATUS_OPTIONS = Object.entries(STATUS).map(([id, [label]]) => ({ id, label }));
const TYPE_LABEL: Record<Kind, string> = { campaign: "Campanha", adset: "Conjunto", ad: "Anúncio/Criativo" };

const PAGES: Record<Kind, { title: string; create: string; column: string; links: [string, string][] }> = {
  campaign: { title: "Anúncios — Campanhas", create: "Nova campanha", column: "Campanha", links: [["ad_sets", "Conjuntos"], ["ads", "Criativos"], ["roi", "ROI por venda"]] },
  adset: { title: "Anúncios — Conjuntos", create: "Novo conjunto", column: "Conjunto", links: [["ad_campaigns", "Campanhas"], ["ads", "Criativos"]] },
  ad: { title: "Anúncios — Criativos", create: "Novo criativo", column: "Criativo", links: [["ad_campaigns", "Campanhas"], ["ad_sets", "Conjuntos"]] },
};

const links = (list: [string, string][]) => list.map(([path, label]) => <Link key={path} className="btn btn-default" to={`/green_crm/${path}`}>{label}</Link>);
const useAdOptions = () => useApi<{ campaigns: { id: number; label: string }[]; adsets: { id: number; label: string }[] }>("/ads/options");

function AdModal({ kind, id, onClose }: { kind: Kind; id?: number; onClose: () => void }) {
  const options = useAdOptions();
  const record = useFresh<{ data: any }>(`/ads/${kind}/${id}`, !!id);
  if (!options.data || (id && !record.data)) return <Modal title={TYPE_LABEL[kind]} onClose={onClose}><div className="modal-body text-off">{record.error?.message ?? "Carregando…"}</div></Modal>;
  return <AdForm kind={kind} record={record.data?.data} options={options.data} onClose={onClose} />;
}

function AdForm({ kind, record, options, onClose }: { kind: Kind; record?: any; options: { campaigns: any[]; adsets: any[] }; onClose: () => void }) {
  const f = useFields(
    record
      ? { ...record, spend: moneyInput(record.spend), cpl: moneyInput(record.cpl), expected_commission: moneyInput(record.expected_commission) }
      : { status: "unknown" },
  );
  const input = (label: string, name: string, col: number, type = "text") => (
    <Field label={label} col={col}><input className="form-control" type={type} {...f.bind(name)} /></Field>
  );
  return (
    <FormModal title={record ? "Editar" : PAGES[kind].create} onClose={onClose} onSubmit={() => post(`/ads/${kind}`, { ...f.values, id: record?.id })}>
      <Field label={TYPE_LABEL[kind]}><input className="form-control" required {...f.bind("name")} /></Field>
      {input("ID externo (Meta)", "external_id", 8)}
      <Field label="Status" col={4}><select className="form-select" {...f.bind("status")}><Options blank={false} items={STATUS_OPTIONS} /></select></Field>
      {kind !== "campaign" && <Field label="Campanha"><select className="form-select" {...f.bind("campaign_id")}><Options items={options.campaigns} blank="- Campanha -" /></select></Field>}
      {kind === "ad" && (
        <>
          <Field label="Conjunto"><select className="form-select" {...f.bind("adset_id")}><Options items={options.adsets} blank="- Conjunto -" /></select></Field>
          {input("Thumb do criativo (URL)", "creative_thumb_url", 12)}
        </>
      )}
      <h5 className="mt-2">Métricas declaradas (digitadas)</h5>
      <p className="text-off small">Só o investimento e o período entram nos cálculos do CRM. Os demais campos são anotação.</p>
      {input("Investimento (R$)", "spend", 6)}
      {input("Gasto de", "spend_from", 3, "date")}
      {input("Gasto até", "spend_to", 3, "date")}
      {input("Leads", "leads", 6, "number")}
      {input("Impressões", "impressions", 6, "number")}
      {input("Alcance", "reach", 6, "number")}
      {input("Cliques", "clicks", 6, "number")}
      {input("CPL (R$)", "cpl", 6)}
      {input("CTR (%)", "ctr", 6)}
      {input("Vendas vinculadas", "sales_count", 6, "number")}
      {input("Comissão prevista (R$)", "expected_commission", 6)}
      {input("ROI", "roi", 6)}
    </FormModal>
  );
}

export function AdsPage({ kind }: { kind: Kind }) {
  const page = PAGES[kind];
  const modal = useModal();
  const action = useAction();
  const { me } = useSession();
  const manage = me.abilities.manageSettings;
  const options = useAdOptions();
  const filters = useFields({});
  const [applied, setApplied] = useState<Record<string, unknown>>({});
  const list = useApi<{ data: any[]; unattributed?: any[] }>(`/ads/${kind}${qs(applied)}`);

  const text = (title: string, key: string): Column<any> => ({ title, value: (r) => r[key] || "-" });
  const money = (title: string, key: string): Column<any> => ({ title, className: "text-end", value: (r) => formatMoney(r[key]), sort: (r) => Number(r[key] ?? 0) });
  const count = (title: string, key: string): Column<any> => ({ title, className: "text-center", value: (r) => r[key] ?? 0, sort: (r) => Number(r[key] ?? 0) });
  const status: Column<any> = {
    title: "Status", className: "text-center", value: (r) => STATUS[r.status]?.[0],
    cell: (r) => <Badge className={STATUS[r.status]?.[1] ?? "bg-secondary"}>{STATUS[r.status]?.[0] ?? "—"}</Badge>,
  };
  const actions: Column<any> = {
    title: "Ações",
    className: "option",
    cell: (r) =>
      manage ? (
        <div className="green-crm-action-group">
          <IconButton title="Editar" onClick={() => modal((close) => <AdModal kind={kind} id={r.id} onClose={close} />)}><Pencil size={16} /></IconButton>
          <IconButton title="Excluir" onClick={() => action(() => del(`/ads/${kind}/${r.id}`), { title: "Excluir registro?", label: "Excluir" })}><Trash2 size={16} /></IconButton>
        </div>
      ) : "-",
  };

  const columns: Column<any>[] = [
    { ...text(page.column, "name"), className: "green-col-client" },
    ...(kind !== "campaign" ? [text("Campanha", "campaign_name")] : []),
    ...(kind === "ad" ? [text("Conjunto", "adset_name")] : []),
    text("ID externo", "external_id"),
    status,
    money("Investimento", "spend"),
    count("Leads", "leads"),
    ...(kind !== "ad" ? [money("CPL", "cpl")] : []),
    count("Vendas", "sales_count"),
    ...(kind !== "adset" ? [money("Comissão prevista", "expected_commission")] : []),
    ...(kind === "campaign" ? [{ title: "ROI", className: "text-center", value: (r: any) => (r.roi === null ? "-" : `${formatNumber(r.roi)}x`), sort: (r: any) => Number(r.roi ?? 0) }] : []),
    { title: "Período do gasto", value: (r) => (r.spend_from || r.spend_to ? `${r.spend_from ? formatDate(r.spend_from) : "início"} a ${r.spend_to ? formatDate(r.spend_to) : "hoje"}` : "todo o histórico") },
    count("Leads no CRM", "record_leads"),
    count("Vendas no CRM", "record_sales"),
    ...(me.abilities.viewCommissions ? [money("Prevista no CRM", "record_commission"), money("Recebida no CRM", "record_received")] : []),
    { title: "Custo por lead no CRM", className: "text-end", value: (r) => (r.record_cpl === null ? "Indisponível" : formatMoney(r.record_cpl)), sort: (r) => Number(r.record_cpl ?? -1) },
    ...(me.abilities.viewCommissions
      ? [{ title: "Retorno no CRM", className: "text-end", value: (r: any) => (r.record_return === null ? "Indisponível" : `${formatNumber(r.record_return)}%`), sort: (r: any) => Number(r.record_return ?? -1e9) }]
      : []),
    actions,
  ];

  return (
    <Page
      title={page.title}
      actions={
        <>
          {manage && <button type="button" className="btn btn-primary" onClick={() => modal((close) => <AdModal kind={kind} onClose={close} />)}><CirclePlus size={16} /> {page.create}</button>}
          {links(page.links)}
        </>
      }
    >
      <div className="green-crm-content-panel">
        <div className="text-off mb-2">
          Colunas sem "no CRM" são digitadas no cadastro. As "no CRM" são calculadas dos leads atribuídos pelo ID da Meta e criados no período do gasto.
          Retorno é o recebido menos o investimento, dividido pelo investimento; não é lucro. Sem investimento ou sem leads, o indicador fica indisponível.
        </div>
        <form className="row align-items-end" onSubmit={(e) => { e.preventDefault(); setApplied({ ...filters.values }); }}>
          {kind !== "campaign" && <Field label="Campanha" col={3}><select className="form-select" {...filters.bind("campaign_id")}><Options items={options.data?.campaigns ?? []} blank="- Campanha -" /></select></Field>}
          <Field label="Status" col={3}><select className="form-select" {...filters.bind("status")}><Options items={STATUS_OPTIONS} blank="Status" /></select></Field>
          <Field label="Busca" col={3}><input className="form-control" {...filters.bind("search")} /></Field>
          <div className="col-md-2 mb-3 green-crm-filter-actions">
            <button type="submit" className="btn btn-primary" title="Aplicar" aria-label="Aplicar"><Search size={16} /></button>
            <button type="button" className="btn btn-default" title="Limpar" aria-label="Limpar" onClick={() => { filters.set({ campaign_id: "", status: "", search: "" }); setApplied({}); }}><XCircle size={16} /></button>
          </div>
        </form>
        <DataTable columns={columns} rows={list.data?.data} error={list.error} onRefresh={() => list.refetch()} />
        {!!list.data?.unattributed?.length && (
          <section className="green-crm-section-panel mt-3" aria-label="Leads não atribuídos" data-testid="ads-unattributed">
            <h4>Leads não atribuídos a nenhuma campanha cadastrada</h4>
            <p className="text-off">Vieram de anúncio, mas o ID da campanha, do conjunto ou do anúncio não está no cadastro. Cadastre o ID externo para atribuí-los.</p>
            <SimpleTable
              head={["ID da campanha", "Nome informado pela Meta", "Leads", "Vendas"]}
              empty=""
              rows={list.data.unattributed.map((r, i) => ({ key: i, cells: [r.campaign_id || "sem identificação", r.campaign_name || "-", r.leads, r.sales] }))}
            />
          </section>
        )}
      </div>
    </Page>
  );
}

export function RoiPage() {
  const list = useApi<{ data: any[] }>("/ads/roi");
  const columns: Column<any>[] = [
    { title: "Venda", value: (r) => r.sale_code || `#${r.sale_id}` },
    { title: "Cliente", className: "green-col-client", value: (r) => r.client_name },
    { title: "Operadora", value: (r) => r.operator_name || "-" },
    { title: "Plano", value: (r) => r.plan_name || "-" },
    { title: "Campanha (ID)", value: (r) => r.campaign_id || "-" },
    { title: "Anúncio (ID)", value: (r) => r.ad_id || "-" },
    { title: "Valor venda", className: "text-end", value: (r) => formatMoney(r.sale_value), sort: (r) => Number(r.sale_value) },
    { title: "Comissão prevista", className: "text-end", value: (r) => formatMoney(r.expected_commission), sort: (r) => Number(r.expected_commission) },
    { title: "Comissão recebida", className: "text-end", value: (r) => formatMoney(r.received_commission), sort: (r) => Number(r.received_commission) },
    { title: "Data", value: (r) => formatDate(r.sale_date), sort: (r) => r.sale_date ?? "" },
  ];
  // Soma em centavos para não acumular erro de ponto flutuante.
  const total = (key: string) => (list.data?.data ?? []).reduce((sum, r) => sum + Math.round(Number(r[key]) * 100), 0) / 100;
  return (
    <Page title="Anúncios — ROI por venda" actions={<>{links([["ad_campaigns", "Campanhas"], ["ads", "Criativos"]])}</>}>
      <div className="green-crm-content-panel">
        <div className="text-off mb-2">Vendas cujo lead veio de campanha/anúncio rastreado, com a comissão prevista somada. Base para o ROI consolidado da próxima etapa.</div>
        {list.data && (
          <div className="mb-2" data-testid="roi-totals">
            <strong>{list.data.data.length} venda(s)</strong> · Valor vendido {formatMoney(total("sale_value"))} · Comissão prevista {formatMoney(total("expected_commission"))} · Recebida {formatMoney(total("received_commission"))}
          </div>
        )}
        <DataTable columns={columns} rows={list.data?.data} rowKey={(r) => r.sale_id} error={list.error} onRefresh={() => list.refetch()} />
      </div>
    </Page>
  );
}
