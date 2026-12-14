/** Meu dia (G16): a fila de trabalho. Os números dos cartões e as listas saem da mesma consulta. */
import { Link, useNavigate, useSearchParams } from "react-router";
import { ArrowRight, CalendarClock, Check, MessageCircle, UserPlus } from "lucide-react";
import { formatDate, PRIORITIES } from "@green/domain";
import { api, post, qs } from "../api";
import { useSession } from "../session";
import { Badge, Field, FormModal, Page, useAction, useApi, useFields, useModal } from "../ui";
import { InteractionModal } from "./lead-modals";
import { TaskModal } from "./tasks";
import { TransferModal } from "./transfer-modal";

const SECTIONS = {
  atrasadas: "Atrasadas",
  novos: "Aguardando primeiro contato",
  hoje: "Para hoje",
  bloqueios: "Bloqueios",
  proximas: "Próximos 7 dias",
  sem_data: "Tarefas sem data",
} as const;
type Section = keyof typeof SECTIONS;
const QUEUE: Section[] = ["atrasadas", "novos", "hoje", "bloqueios"];

interface Item {
  kind: "tarefa" | "retorno" | "novo" | "implantacao" | "sem_responsavel";
  id: number;
  lead_id: number | null;
  sale_id: number | null;
  code: string | null;
  client_name: string | null;
  title: string;
  due: string | null;
  priority: keyof typeof PRIORITIES | null;
  responsible_name: string | null;
  contact_due: string | null;
  contact_overdue: boolean;
}

interface Day {
  view: "minha" | "equipe";
  team_available: boolean;
  section: Section | null;
  page: number;
  page_size: number;
  totals: Record<Section, number>;
  items: Record<Section, Item[]>;
  next: Item | null;
}

/** Retorno marcado na oportunidade: concluir (registrando o que houve) ou só mudar a data. */
function FollowupModal({ leadId, done, onClose }: { leadId: number; done: boolean; onClose: () => void }) {
  const f = useFields({});
  return (
    <FormModal title={done ? "Concluir retorno" : "Reagendar retorno"} size="md" onClose={onClose} onSubmit={() => api(`/leads/${leadId}/followup`, { body: f.values })}>
      {done && <Field label="O que aconteceu"><input className="form-control" required {...f.bind("subject")} /></Field>}
      {done && <Field label="Detalhes"><textarea className="form-control" rows={3} {...f.bind("description")} /></Field>}
      <Field label={done ? "Próximo retorno (opcional)" : "Nova data"}>
        <input className="form-control" type="datetime-local" required={!done} {...f.bind("next_followup_at")} />
      </Field>
    </FormModal>
  );
}

function Row({ item, team }: { item: Item; team: boolean }) {
  const { me } = useSession();
  const modal = useModal();
  const action = useAction();
  const may = me.abilities;
  // Sem cliente, o que identifica a linha é o título da própria tarefa.
  const name = item.client_name ?? item.title;
  const button = (label: string, icon: React.ReactNode, onClick: () => void, className = "btn-default") => (
    <button type="button" className={`btn btn-sm ${className}`} aria-label={`${label}: ${name}`} onClick={onClick}>{icon} {label}</button>
  );
  return (
    <li className="green-day-item">
      <div className="green-day-what">
        <strong>{item.lead_id ? <Link to={`/green_crm/lead/${item.lead_id}`}>{name}</Link> : name}</strong>
        <div className="small text-off">
          {[item.client_name ? item.title : "Tarefa geral", item.code, item.due && formatDate(item.due, true), item.contact_due && `primeiro contato até ${formatDate(item.contact_due, true)}`, team ? (item.responsible_name ?? "sem responsável") : null].filter(Boolean).join(" · ")}
          {item.contact_overdue && <> <Badge className="bg-danger">Prazo vencido</Badge></>}
          {item.priority && item.priority !== "media" && <> <Badge className={PRIORITIES[item.priority].badge}>{PRIORITIES[item.priority].label}</Badge></>}
        </div>
      </div>
      <div className="green-day-actions">
        {item.kind === "tarefa" && may.manageLeads && (
          <>
            {button("Concluir", <Check size={15} />, () => void action(() => post(`/tasks/${item.id}/status`, { status: "concluida" })), "btn-primary")}
            {button("Reagendar", <CalendarClock size={15} />, () => modal((close) => <TaskModal id={item.id} onClose={close} />))}
          </>
        )}
        {item.kind === "retorno" && may.manageLeads && (
          <>
            {button("Concluir", <Check size={15} />, () => modal((close) => <FollowupModal leadId={item.id} done onClose={close} />), "btn-primary")}
            {button("Reagendar", <CalendarClock size={15} />, () => modal((close) => <FollowupModal leadId={item.id} done={false} onClose={close} />))}
          </>
        )}
        {item.kind === "novo" && may.manageLeads &&
          button("Registrar atendimento", <MessageCircle size={15} />, () => modal((close) => <InteractionModal leadId={item.id} onClose={close} />), "btn-primary")}
        {item.kind === "sem_responsavel" && may.transferLeads &&
          button("Distribuir", <UserPlus size={15} />, () => modal((close) => <TransferModal leadId={item.id} onClose={close} />), "btn-primary")}
        {item.kind === "implantacao" && <Link className="btn btn-sm btn-default" to={`/green_crm/sales/${item.sale_id}`}>Abrir venda</Link>}
      </div>
    </li>
  );
}

export function MyDayPage() {
  const { me } = useSession();
  const modal = useModal();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const view = params.get("visao") === "equipe" ? "equipe" : "minha";
  const section = params.get("secao") && params.get("secao")! in SECTIONS ? (params.get("secao") as Section) : null;
  const page = Math.max(Number(params.get("pagina")) || 1, 1);
  const day = useApi<Day>(`/my-day${qs({ visao: view, secao: section, pagina: page })}`);
  const go = (next: { visao?: string; secao?: Section | null; pagina?: number }) => {
    const merged = { visao: view, secao: section, pagina: 1, ...next };
    setParams(Object.fromEntries(Object.entries(merged).filter(([key, value]) => value && !(key === "visao" && value === "minha") && !(key === "pagina" && value === 1)).map(([key, value]) => [key, String(value)])));
  };
  const data = day.data;
  const team = data?.view === "equipe";
  const open = (item: Item) => (item.lead_id ? void navigate(`/green_crm/lead/${item.lead_id}`) : modal((close) => <TaskModal id={item.id} onClose={close} />));
  const waiting = data ? QUEUE.reduce((sum, key) => sum + data.totals[key], 0) : 0;

  const list = (key: Section) => (
    <section key={key} className="green-crm-section-panel" aria-label={SECTIONS[key]}>
      <h4>{SECTIONS[key]} ({data!.totals[key]})</h4>
      {data!.items[key].length ? (
        <ul className="green-day-list">{data!.items[key].map((item) => <Row key={`${item.kind}-${item.id}`} item={item} team={team} />)}</ul>
      ) : (
        <p className="text-off mb-0">Nada aqui.</p>
      )}
      {!section && data!.totals[key] > data!.items[key].length && (
        <button type="button" className="btn btn-link px-0" onClick={() => go({ secao: key })}>Ver as {data!.totals[key]}</button>
      )}
    </section>
  );

  return (
    <Page
      title="Meu dia"
      subtitle={`Olá, ${me.user.name.split(" ")[0]}. ${team ? "A fila da equipe que você acompanha." : "O que precisa do seu atendimento."}`}
      actions={
        <>
          {data?.team_available && (
            <div className="btn-group" role="group" aria-label="Visão">
              {([["minha", "Minha fila"], ["equipe", "Equipe"]] as const).map(([id, label]) => (
                <button key={id} type="button" className={`btn ${view === id ? "btn-primary" : "btn-default"}`} aria-pressed={view === id} onClick={() => go({ visao: id })}>{label}</button>
              ))}
            </div>
          )}
          {data?.next && <button type="button" className="btn btn-primary" onClick={() => open(data.next!)}>Próxima ação <ArrowRight size={16} /></button>}
        </>
      }
    >
      <div className="green-crm-content-panel">
        {day.error && <div className="alert alert-danger" role="alert">{(day.error as Error).message} <button type="button" className="btn btn-link p-0" onClick={() => void day.refetch()}>Tentar novamente</button></div>}
        {!data && !day.error && <p className="text-off" role="status">Carregando…</p>}
        {data && (
          <>
            <div className="green-day-cards">
              {(Object.keys(SECTIONS) as Section[]).map((key) => (
                <button key={key} type="button" className={`green-day-card is-${key}`} aria-pressed={section === key} onClick={() => go({ secao: section === key ? null : key })}>
                  <strong>{data.totals[key]}</strong>
                  <span>{SECTIONS[key]}</span>
                </button>
              ))}
            </div>
            {section ? (
              <>
                {list(section)}
                <div className="green-pagination">
                  <span><button type="button" className="btn btn-link px-0" onClick={() => go({ secao: null })}>Voltar à fila</button></span>
                  <button type="button" className="btn btn-default btn-sm" disabled={page <= 1} onClick={() => go({ pagina: page - 1 })}>Anterior</button>
                  <span>Página {page} de {Math.max(Math.ceil(data.totals[section] / data.page_size), 1)}</span>
                  <button type="button" className="btn btn-default btn-sm" disabled={page * data.page_size >= data.totals[section]} onClick={() => go({ pagina: page + 1 })}>Próxima</button>
                </div>
              </>
            ) : waiting ? (
              QUEUE.filter((key) => data.totals[key]).map(list)
            ) : (
              <div className="green-crm-section-panel">
                <h4>Nada pendente para agora</h4>
                <p className="text-off">
                  {data.totals.proximas ? `Há ${data.totals.proximas} item(ns) nos próximos 7 dias. ` : ""}
                  Para começar um atendimento, abra um cliente pela busca do topo ou pela lista.
                </p>
                {me.abilities.viewCrm && <Link className="btn btn-default me-2" to="/green_crm/leads">Ver leads</Link>}
                {me.abilities.manageLeads && <button type="button" className="btn btn-default me-2" onClick={() => modal((close) => <TaskModal onClose={close} />)}>Nova tarefa</button>}
                {me.abilities.viewCommissions && <Link className="btn btn-default" to="/green_crm/commissions">Ver comissões</Link>}
              </div>
            )}
          </>
        )}
      </div>
    </Page>
  );
}
