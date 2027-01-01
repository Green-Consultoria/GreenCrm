/** Green_meta_leads: index.php, modal_lead.php e settings.php. */
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { ArrowLeft, Check, Clock, Copy, Eye, Link2, MessageCircle, RefreshCw, Settings, Share2, TriangleAlert, UserPlus } from "lucide-react";
import { formatDate } from "@green/domain";
import { api, post } from "../api";
import { usePanel } from "../panel";
import { useSession } from "../session";
import { DataTable, useServerList, type Column } from "../table";
import { Badge, Field, IconButton, Loading, Modal, Options, Page, useAction, useFields, useFresh, useModal, useToast } from "../ui";
import { KpiCard } from "./dashboard";

const STATUS_BADGE: Record<string, string> = { created: "bg-success", linked: "bg-info", duplicate: "bg-secondary", error: "bg-danger", pending: "bg-warning" };

interface Run {
  id: number;
  status: string;
  finished_at: string | null;
  locked_at: string | null;
  total: number | null;
  processed: number;
  errors: number;
  message: string | null;
}

/** G40: estado da fila calculado no servidor (alertas, sinal do worker, idade, falhas e latência). */
interface QueueHealth {
  status: "ok" | "warning" | "critical";
  alerts: { code: string; severity: "critical" | "warning"; message: string }[];
  worker: { beat_at: string | null; seconds_ago: number | null; processed: number; errors: number };
  events: {
    pending_ready: number; scheduled_retry: number; processing: number; stuck_processing: number; failed: number; failed_24h: number;
    completed_24h: number; retried_24h: number; oldest_ready_seconds: number;
  };
  latency_seconds: { p50: number | null; p95: number | null; max: number | null };
  sync: { queued: number; oldest_queued_seconds: number };
}

interface Overview {
  summary: Record<string, number>;
  queue_health: QueueHealth;
  last_run: Run | null;
  worker_seconds_ago: number | null;
  campaigns: string[];
  forms: { id: string; label: string }[];
  token_configured: boolean;
}

/** Pedido na fila ou em execução. Execuções antigas, sem sinal do processador, não contam. */
const isActive = (run: Run | null | undefined) => run?.status === "queued" || (run?.status === "running" && !!run.locked_at);
const RUN_LABEL: Record<string, string> = { queued: "na fila", running: "em andamento" };

function SyncProgress({ run, workerSecondsAgo }: { run: Run; workerSecondsAgo: number | null }) {
  const silent = workerSecondsAgo === null || workerSecondsAgo > 180;
  const text = run.status === "queued"
    ? `Sincronização na fila.${silent ? " O processador não dá sinal: a busca começa quando ele voltar." : ""}`
    : run.total === null ? "Buscando leads na Meta…" : `Sincronizando: ${run.processed + run.errors} de ${run.total}.`;
  return <div className="alert alert-info" role="status">{text}</div>;
}

const span = (seconds: number | null) => (seconds === null ? "indisponível" : seconds >= 120 ? `${Math.round(seconds / 60)} min` : `${Math.round(seconds)} s`);

/** Worker parado ou fila atrasada aparece aqui, com o site no ar: quem usa a tela não descobre pelo silêncio. */
function QueueAlerts({ health }: { health: QueueHealth | undefined }) {
  if (!health?.alerts.length) return null;
  const critical = health.status === "critical";
  return (
    <div className={`alert ${critical ? "alert-danger" : "alert-warning"}`} role="alert" data-testid="queue-alert">
      <strong>{critical ? "A fila da Meta precisa de atenção." : "Aviso sobre a fila da Meta."}</strong>
      <ul className="mb-0">{health.alerts.map((a) => <li key={a.code} data-code={a.code}>{a.message}</li>)}</ul>
    </div>
  );
}

function extraFields(json: string | null): [string, string][] {
  try {
    return Object.entries(JSON.parse(json || "{}")).map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : String(v)]);
  } catch {
    return [];
  }
}

function DetailModal({ id, onClose }: { id: number; onClose: () => void }) {
  const lead = useFresh<{ data: any }>(`/meta/leads/${id}`);
  return (
    <Modal title="Detalhes" onClose={onClose}>
      <div className="modal-body">
        <Loading query={lead}>
          {({ data: d }) => (
            <>
              <h5 className="mb-3">Lead capturado — Facebook Lead Ads</h5>
              <table className="table table-bordered">
                <tbody>
                  {([
                    ["Nome", d.full_name],
                    ["Telefone", d.phone_original || d.phone_normalized],
                    ["Email", d.email],
                    ["Região", d.region],
                    ["Campanha", d.campaign_name],
                    ["Anúncio", d.ad_name],
                    ["Formulário", d.form_name || d.facebook_form_id],
                    ["Facebook Lead ID", d.facebook_lead_id],
                    ["Capturado em", d.facebook_created_time && formatDate(d.facebook_created_time, true)],
                    ["Status do processamento", `${d.process_status}${d.process_message ? ` — ${d.process_message}` : ""}`],
                  ] as const).map(([label, value]) => <tr key={label}><th style={{ width: "32%" }}>{label}</th><td>{value || "-"}</td></tr>)}
                  <tr>
                    <th>Lead no Green CRM</th>
                    <td>
                      {d.green_lead_id ? (
                        <>
                          <Link to={`/green_crm/lead/${d.green_lead_id}`} onClick={onClose}>Abrir Lead #{d.green_lead_id}</Link>
                          {d.lead_code && <span className="text-off"> ({d.lead_code})</span>}
                        </>
                      ) : d.has_lead ? "Vinculado a uma oportunidade fora do seu acesso" : "-"}
                    </td>
                  </tr>
                </tbody>
              </table>
              {extraFields(d.extra_fields).length > 0 && (
                <>
                  <h5 className="mb-2">Outros campos do formulário</h5>
                  <table className="table table-bordered">
                    <tbody>{extraFields(d.extra_fields).map(([k, v]) => <tr key={k}><th style={{ width: "32%" }}>{k}</th><td>{v}</td></tr>)}</tbody>
                  </table>
                </>
              )}
            </>
          )}
        </Loading>
      </div>
      <div className="modal-footer"><button type="button" className="btn btn-default" onClick={onClose}>Fechar</button></div>
    </Modal>
  );
}

export function MetaLeadsPage() {
  const { me } = useSession();
  const modal = useModal();
  const action = useAction();
  const toast = useToast();
  const queryClient = useQueryClient();
  const overview = useQuery<Overview>({
    queryKey: ["/meta/overview"],
    queryFn: () => api<Overview>("/meta/overview"),
    refetchInterval: (query) => (isActive(query.state.data?.last_run) ? 2000 : false),
  });
  const filters = useFields({});
  const [requested, setRequested] = useState<number | null>(null);
  const [asking, setAsking] = useState(false);
  const panel = usePanel();
  const list = useServerList("/meta/leads", { ...filters.values, ...panel.filters }, "leads-meta");
  const { metaSync, admin } = me.abilities;

  const sync = async () => {
    setAsking(true);
    await action(async () => {
      const result = await api<{ message: string; run_id: number }>("/meta/sync", { method: "POST", body: {} });
      setRequested(result.run_id);
      toast(result.message);
    });
    setAsking(false);
  };

  // Quem pediu é avisado do resultado; a lista e os totais se atualizam sozinhos.
  const run = overview.data?.last_run;
  useEffect(() => {
    if (!requested || run?.id !== requested || isActive(run)) return;
    setRequested(null);
    toast(`Sincronização ${run.status === "failed" ? "falhou" : "concluída"}. ${run.message ?? ""}`, run.status === "failed" ? "danger" : "success");
    void queryClient.invalidateQueries();
  }, [requested, run, toast, queryClient]);
  const syncing = asking || isActive(run);

  const open = (id: number) => modal((close) => <DetailModal id={id} onClose={close} />);
  const captured = (r: any) => r.facebook_created_time || r.imported_at;
  const columns: Column<any>[] = [
    { title: "Captura", field: "captured", value: (r) => formatDate(captured(r), true), sort: (r) => captured(r) ?? "" },
    { title: "Nome", field: "full_name", className: "green-col-client", value: (r) => r.full_name || "Sem nome", cell: (r) => <button type="button" className="btn btn-link p-0 text-start" onClick={() => open(r.id)}>{r.full_name || "Sem nome"}</button> },
    { title: "Telefone", field: "phone", value: (r) => r.phone_original || r.phone_normalized || "-" },
    { title: "Email", field: "email", value: (r) => r.email || "-" },
    { title: "Regiao", field: "region", value: (r) => r.region || "-" },
    { title: "Campanha", field: "campaign_name", value: (r) => r.campaign_name || "-" },
    { title: "Formulario", field: "form_name", value: (r) => r.form_name || r.facebook_form_id || "-" },
    { title: "Status", field: "process_status", value: (r) => r.process_status, cell: (r) => <Badge className={STATUS_BADGE[r.process_status] ?? "bg-secondary"}>{r.process_status}</Badge> },
    {
      title: "Lead Green",
      value: (r) => (r.green_lead_id ? `Lead #${r.green_lead_id}` : r.has_lead ? "Vinculado" : r.process_message ? "falha" : "-"),
      cell: (r) =>
        r.green_lead_id ? <Link to={`/green_crm/lead/${r.green_lead_id}`}>Lead #{r.green_lead_id}</Link>
          : r.has_lead ? "Vinculado"
          : r.process_message ? <span className="text-danger" title={r.process_message}>falha</span> : "-",
    },
    {
      title: "Ações",
      className: "option",
      cell: (r) => (
        <div className="green-crm-action-group">
          <IconButton title="Detalhes" onClick={() => open(r.id)}><Eye size={16} /></IconButton>
          {r.phone_normalized && (
            <a className="btn btn-sm btn-default" title="Abrir WhatsApp" aria-label="Abrir WhatsApp" href={`https://wa.me/${r.phone_normalized}`} target="_blank" rel="noopener noreferrer"><MessageCircle size={16} /></a>
          )}
          {metaSync && (r.process_status === "error" || !r.has_lead) && (
            <IconButton title="Reprocessar lead" onClick={() => action(async () => {
              const result = await api<{ success: boolean; message: string }>("/meta/reprocess", { method: "POST", body: { id: r.id } });
              toast(result.message, result.success ? "success" : "danger");
            })}><RefreshCw size={16} /></IconButton>
          )}
        </div>
      ),
    },
  ];

  const summary = overview.data?.summary ?? {};
  const lastRun = run;
  const card = "col-xl-2 col-md-4 col-sm-6";
  return (
    <Page
      title="Trafego Pago / Facebook Leads"
      actions={
        <>
          {admin && <Link className="btn btn-default" to="/green_meta_leads/settings"><Settings size={16} /> Configurações</Link>}
          {metaSync && (
            <button type="button" className="btn btn-primary" disabled={syncing} onClick={sync}>
              <RefreshCw size={16} /> {syncing ? "Sincronizando..." : "Sincronizar com Facebook"}
            </button>
          )}
        </>
      }
    >
      <div className="green-crm-content-panel">
        {panel.banner}
        {overview.data && !overview.data.token_configured && (
          <div className="alert alert-warning">
            Page Access Token de produção ainda não configurado no ambiente do servidor.{" "}
            {admin ? <>Acesse <Link to="/green_meta_leads/settings">Configurações</Link> para conferir a integração; credenciais são mantidas somente no ambiente do servidor.</> : "Solicite a um administrador que configure a integração."}
          </div>
        )}
        <QueueAlerts health={overview.data?.queue_health} />
        {isActive(run) && <SyncProgress run={run!} workerSecondsAgo={overview.data!.worker_seconds_ago} />}
        <div className="row">
          <KpiCard col={card} label="Total captados" value={summary.total ?? "-"} icon={Share2} color="primary" />
          <KpiCard col={card} label="Criados no CRM" value={summary.created ?? "-"} icon={UserPlus} color="success" />
          <KpiCard col={card} label="Vinculados" value={summary.linked ?? "-"} icon={Link2} color="info" />
          <KpiCard col={card} label="Duplicados (ult. sync)" value={summary.duplicated ?? "-"} icon={Copy} color="info" />
          <KpiCard col={card} label="Erros" value={summary.errors ?? "-"} icon={TriangleAlert} color="danger" />
          <KpiCard col={card} label={`Última sincronização${lastRun ? ` (${RUN_LABEL[lastRun.status] ?? lastRun.status})` : ""}`} value={lastRun?.finished_at ? <span className="fs-6">{formatDate(lastRun.finished_at, true).split(" ").map((part) => <span key={part} className="d-block text-nowrap">{part}</span>)}</span> : "-"} icon={Clock} color="warning" />
        </div>
        <div className="text-off mb-3">Leads captados pelo Facebook Lead Ads e enviados automaticamente ao pipeline de Leads do Green CRM. Esta tela mostra a origem de trafego pago e o status de cada lead no funil.</div>
        <div className="row align-items-end">
          <Field label="Captura de" col={2}><input className="form-control" type="date" {...filters.bind("captured_from")} /></Field>
          <Field label="Captura até" col={2}><input className="form-control" type="date" {...filters.bind("captured_to")} /></Field>
          <Field label="Status do processamento" col={2}>
            <select className="form-select" {...filters.bind("process_status")}>
              <Options items={[{ id: "created", label: "Criado" }, { id: "linked", label: "Vinculado" }, { id: "error", label: "Erro" }, { id: "pending", label: "Pendente" }]} />
            </select>
          </Field>
          <Field label="Campanha" col={3}><select className="form-select" {...filters.bind("campaign_name")}><Options items={(overview.data?.campaigns ?? []).map((c) => ({ id: c, label: c }))} /></select></Field>
          <Field label="Formulario" col={3}><select className="form-select" {...filters.bind("facebook_form_id")}><Options items={overview.data?.forms ?? []} /></select></Field>
        </div>
        <DataTable columns={columns} server={list} exportName="leads-facebook" />
      </div>
    </Page>
  );
}

function SettingsForm({ data }: { data: any }) {
  const toast = useToast();
  const f = useFields({ green_meta_form_ids: data.form_ids, green_meta_since_days: data.since_days });
  return (
    <form onSubmit={async (e) => {
      e.preventDefault();
      try {
        toast((await post("/meta/settings", f.values)).message);
      } catch (error) {
        toast((error as Error).message, "danger");
      }
    }}>
      <div className="row">
        <div className="col-12 mb-3">Versão da Graph API: <strong>{data.graph_version}</strong> (variável META_GRAPH_API_VERSION)</div>
        <Field label="Form IDs" col={8} hint="Vazio: busca todos os formulários das páginas configuradas. Para limitar, informe os IDs separados por vírgula."><input className="form-control" placeholder="1234567890, 0987654321" {...f.bind("green_meta_form_ids")} /></Field>
        <Field label="Janela de busca (dias)" col={4} hint="A Meta só libera os últimos 90 dias."><input className="form-control" type="number" min={1} {...f.bind("green_meta_since_days")} /></Field>
      </div>
      <button type="submit" className="btn btn-primary"><Check size={16} /> Salvar formulários</button>
    </form>
  );
}

function Requeue({ count, onDone }: { count: number; onDone: () => Promise<unknown> }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" className="btn btn-default mt-2" disabled={busy} onClick={async () => {
      setBusy(true);
      try {
        toast((await post("/meta/requeue")).message);
        await onDone();
      } catch (error) {
        toast((error as Error).message, "danger");
      }
      setBusy(false);
    }}>
      <RefreshCw size={16} /> Tentar de novo {count} evento(s) com falha
    </button>
  );
}

export function MetaSettingsPage() {
  const settings = useFresh<any>("/meta/settings");
  return (
    <Page title="Configurações — Leads Facebook" actions={<Link className="btn btn-default" to="/green_meta_leads"><ArrowLeft size={16} /> Voltar</Link>}>
      <div className="green-crm-content-panel">
        <div className="text-off mb-3">As credenciais da Meta são lidas somente do ambiente do servidor. Os leads recuperados são criados no Green CRM com origem <strong>Facebook Lead Ads</strong>.</div>
        <Loading query={settings}>
          {(data) => (
            <>
              <div className="alert alert-info text-break">
                <strong>Webhook:</strong> {data.webhook_url}<br />
                <strong>App Secret:</strong> {data.app_secret_configured ? "configurado" : "pendente"}<br />
                <strong>Token de verificação:</strong> {data.verify_token_configured ? "configurado no ambiente" : "pendente"}<br />
                <strong>Page Access Token:</strong> {data.token_configured ? "configurado" : "pendente"}<br />
                <strong>ID da Página:</strong> {data.page_count > 1 ? `${data.page_count} páginas configuradas` : data.page_id_configured ? "configurado" : "pendente"}
              </div>
              <div className="green-crm-section-panel">
                <h4>Fila e worker</h4>
                <QueueAlerts health={data.queue_health} />
                <div>Pendentes: {data.queue.pending} · Em processamento: {data.queue.processing} · Com falha definitiva: {data.queue.failed}</div>
                <div>Prontos para processar: {data.queue_health.events.pending_ready} · Agendados para nova tentativa: {data.queue_health.events.scheduled_retry}</div>
                <div>Evento pronto mais antigo: {span(data.queue_health.events.oldest_ready_seconds)}</div>
                <div>Últimas 24 h: {data.queue_health.events.completed_24h} concluído(s), {data.queue_health.events.retried_24h} só após nova tentativa, {data.queue_health.events.failed_24h} com falha definitiva</div>
                <div>Tempo do recebimento até concluir (24 h): mediana {span(data.queue_health.latency_seconds.p50)} · p95 {span(data.queue_health.latency_seconds.p95)}</div>
                <div>Último sinal do worker: {data.queue.worker ? `${formatDate(data.queue.worker.beat_at, true)} (há ${span(data.queue_health.worker.seconds_ago)})` : "nunca"}</div>
                {data.queue.failed > 0 && <Requeue count={data.queue.failed} onDone={() => settings.refetch()} />}
              </div>
              <SettingsForm data={data} />
            </>
          )}
        </Loading>
      </div>
    </Page>
  );
}
