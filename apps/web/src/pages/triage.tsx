/** Triagem de quem distribui: a fila sem responsável (G22) e os possíveis repetidos (G21). */
import { Link, useSearchParams } from "react-router";
import { UserPlus } from "lucide-react";
import { formatDate } from "@green/domain";
import { post } from "../api";
import { DataTable, useServerList, type Column } from "../table";
import { useAbilities } from "../session";
import { Badge, Page, useAction, useApi, useModal } from "../ui";
import { TransferModal } from "./transfer-modal";

const MATCH: Record<string, string> = { documento: "Mesmo documento", telefone: "Mesmo telefone", email: "Mesmo e-mail", cliente: "Outra oportunidade aberta" };
const ORIGIN: Record<string, string> = { meta: "Meta", manual: "Cadastro manual", venda: "Venda" };

interface Side { name: string; phone: string | null; email: string | null; document: string | null; lead_id: number | null; lead_code: string | null; status_title: string | null; owner_name: string | null }

function Person({ side, note }: { side: Side; note?: string }) {
  return (
    <>
      <strong>{side.name}</strong>
      <div className="text-off">{[side.phone, side.email, side.document && `doc. ${side.document}`].filter(Boolean).join(" · ") || "Sem contato"}</div>
      {side.lead_id && (
        <div>
          <Link to={`/green_crm/lead/${side.lead_id}`}>{side.lead_code}</Link>
          {` · ${side.status_title ?? "Sem status"} · ${side.owner_name ?? "Sem responsável"}`}
        </div>
      )}
      {note && <div className="text-off">{note}</div>}
    </>
  );
}

function Duplicates() {
  const list = useServerList("/duplicates", {}, "triagem");
  const run = useAction();
  const decide = (row: any, decision: string) => () => post(`/duplicates/${row.id}`, { decision });

  const columns: Column<any>[] = [
    {
      title: "Entrada nova",
      className: "green-col-client",
      value: (r) => r.name,
      // O motivo fica junto do nome: em tela estreita é o que precisa ser visto antes de decidir.
      cell: (r) => (
        <>
          <div><Badge className={r.kind === "cliente" ? "bg-warning" : "bg-info"}>{MATCH[r.matched_on]}</Badge></div>
          <Person side={r} note={`${ORIGIN[r.origin]} · ${formatDate(r.created_at, true)}`} />
        </>
      ),
    },
    {
      title: "Já cadastrado",
      className: "green-col-client",
      value: (r) => r.other.name,
      cell: (r) => <Person side={r.other} note={r.other.reachable ? undefined : "Fora do seu alcance"} />,
    },
    {
      title: "Ações",
      className: "option",
      cell: (r) =>
        r.kind === "cliente" ? (
          <div className="green-crm-action-group">
            <button type="button" className="btn btn-sm btn-default" onClick={() => run(decide(r, "pessoas_diferentes"))}>Pessoas diferentes</button>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => run(decide(r, "mesma_pessoa"), {
              title: "Unir cadastros",
              label: "Unir",
              body: <p>{`As oportunidades e os contatos de "${r.name}" passam para o cadastro "${r.other.name}". A união não se desfaz por esta tela.`}</p>,
            })}>Mesma pessoa</button>
          </div>
        ) : (
          <div className="green-crm-action-group">
            <button type="button" className="btn btn-sm btn-default" onClick={() => run(decide(r, "outra_oportunidade"))}>É outra</button>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => run(decide(r, "repetida"), {
              title: "Arquivar entrada repetida",
              label: "Arquivar",
              body: <p>{`A oportunidade ${r.lead_code} é arquivada e as tarefas abertas passam para ${r.other.lead_code}.`}</p>,
            })}>É repetida</button>
          </div>
        ),
    },
  ];

  return (
    <>
      <p className="text-off">Entradas que podem ser de alguém já cadastrado. Nada é unido sem a sua decisão.</p>
      <DataTable columns={columns} server={list} rowKey={(r) => r.id} tableClass="green-compare-table" emptyText="Nenhuma suspeita esperando decisão." />
    </>
  );
}

interface Rotation {
  open_now: boolean;
  teams: { id: number; name: string; load_limit: number; members: { member_id: number; name: string; available: boolean; open: number }[] }[];
}

/** Só aparece para quem conduz uma equipe com rodízio ligado. Nada é distribuído sem o botão. */
function RotationPanel() {
  const { data } = useApi<Rotation>("/distribution");
  const run = useAction();
  if (!data?.teams.length) return null;
  return (
    <section className="green-crm-section-panel" aria-label="Rodízio">
      <h4>Rodízio</h4>
      {data.teams.map((team) => (
        <div key={team.id} className="mb-3">
          <div className="text-off small mb-1">{`${team.name} · até ${team.load_limit} oportunidades abertas por pessoa. Toque no nome para tirar ou devolver à vez.`}</div>
          <div className="green-chip-row mb-0">
            {team.members.map((m) => (
              <button key={m.member_id} type="button" className="green-chip" aria-pressed={m.available}
                onClick={() => run(() => post(`/distribution/members/${m.member_id}`, { available: m.available ? 0 : 1 }))}>
                {`${m.name} · ${m.open} aberta(s)${m.available ? "" : " · fora da vez"}`}
              </button>
            ))}
            {!team.members.length && <span className="text-off">Sem consultores na equipe.</span>}
          </div>
        </div>
      ))}
      <button type="button" className="btn btn-primary" disabled={!data.open_now} onClick={() => run(() => post("/distribution/rotate"))}>Distribuir pelo rodízio</button>
      {!data.open_now && <span className="text-off ms-2">Fora do expediente: a fila continua como está.</span>}
    </section>
  );
}

function Queue() {
  const list = useServerList("/distribution/queue", {}, "fila");
  const modal = useModal();
  const may = useAbilities();
  const columns: Column<any>[] = [
    {
      title: "Cliente",
      className: "green-col-client",
      field: "client_name",
      value: (r) => r.client_name,
      cell: (r) => (
        <>
          <Link to={`/green_crm/lead/${r.id}`}>{r.client_name}</Link>
          <div className="text-off">{[r.lead_code, r.source_title, r.status_title].filter(Boolean).join(" · ")}</div>
        </>
      ),
    },
    { title: "Recebido em", field: "created_at", value: (r) => formatDate(r.created_at, true), sort: (r) => r.created_at },
    {
      title: "Primeiro contato",
      value: (r) => (r.contact_due ? `Até ${formatDate(r.contact_due, true)}` : r.first_contact_at ? "Já feito" : "-"),
      cell: (r) =>
        r.contact_due ? (
          <>
            <div>{`Até ${formatDate(r.contact_due, true)}`}</div>
            {r.contact_overdue && <Badge className="bg-danger">Prazo vencido</Badge>}
          </>
        ) : r.first_contact_at ? "Já feito" : "-",
    },
    { title: "Equipe", value: (r) => r.team_name || "Sem equipe" },
    {
      title: "Ações",
      className: "option",
      cell: (r) =>
        may.transferLeads && (
          <button type="button" className="btn btn-sm btn-primary" aria-label={`Distribuir: ${r.client_name}`} onClick={() => modal((close) => <TransferModal leadId={r.id} onClose={close} />)}>
            <UserPlus size={15} /> Distribuir
          </button>
        ),
    },
  ];
  return (
    <>
      <RotationPanel />
      <DataTable columns={columns} server={list} rowKey={(r) => r.id} tableClass="green-compare-table" emptyText="Ninguém esperando responsável." />
    </>
  );
}

const TABS = [["fila", "Fila sem responsável"], ["repetidos", "Possíveis repetidos"]] as const;

export function TriagePage() {
  const [search, setSearch] = useSearchParams();
  const tab = search.get("aba") === "repetidos" ? "repetidos" : "fila";
  return (
    <Page title="Triagem" subtitle="O que chegou e ainda precisa de uma decisão sua.">
      <ul className="nav nav-tabs green-lead-tabs" role="tablist">
        {TABS.map(([key, label]) => (
          <li key={key} className="nav-item">
            <button type="button" role="tab" aria-selected={tab === key} className={`nav-link ${tab === key ? "active" : ""}`} onClick={() => setSearch({ aba: key }, { replace: true })}>{label}</button>
          </li>
        ))}
      </ul>
      <div className="green-crm-content-panel" role="tabpanel">{tab === "fila" ? <Queue /> : <Duplicates />}</div>
    </Page>
  );
}
