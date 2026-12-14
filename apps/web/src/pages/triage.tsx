/** G21: suspeitas de cadastro ou oportunidade repetida, para quem distribui decidir. */
import { Link } from "react-router";
import { formatDate } from "@green/domain";
import { post } from "../api";
import { DataTable, useServerList, type Column } from "../table";
import { Badge, Page, useAction } from "../ui";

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

export function TriagePage() {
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
    <Page title="Triagem" subtitle="Entradas que podem ser de alguém já cadastrado. Nada é unido sem a sua decisão.">
      <div className="green-crm-content-panel">
        <DataTable columns={columns} server={list} rowKey={(r) => r.id} tableClass="green-compare-table" emptyText="Nenhuma suspeita esperando decisão." />
      </div>
    </Page>
  );
}
