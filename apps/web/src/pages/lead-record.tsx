/** ficha_lead.php: cabeçalho com ações, resumo sempre à vista e as 11 abas agrupadas; cada aba carrega o que é dela. */
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearchParams } from "react-router";
import { ArrowLeft, ArrowRightLeft, Calendar, CirclePlus, CircleCheck, FileText, Mail, MessageCircle, Pencil, Phone, ShoppingCart, Trash2, User } from "lucide-react";
import { formatDate, formatDocument, formatMoney, IMPLANTATION_STATUSES, MONTH_NAMES, INTERNAL_NOTE } from "@green/domain";
import { api, del, post } from "../api";
import { rememberedLeadList } from "../memory";
import { useSession } from "../session";
import { Grid, IconButton, Loading, show, SimpleTable, StatusBadge, TemperatureBadge, useAction, useModal } from "../ui";
import { ContactModal, FollowupModal, InteractionModal, LeadModal, LeadTaskModal, LifeModal } from "./lead-modals";
import { QuoteModal } from "./quotes";
import { SaleModal } from "./sales";
import { TransferModal } from "./transfer-modal";

const TAB_GROUPS = [
  ["Visão geral", [["summary", "Resumo"], ["needs", "Necessidade / plano atual"]]],
  ["Cadastro", [["client", "Dados do cliente"], ["contacts", "Contatos"], ["lives", "Vidas"]]],
  ["Negócios", [["quotes", "Cotações"], ["sales", "Vendas"], ["commissions", "Comissões"]]],
  ["Atividade", [["history", "Histórico"], ["tasks", "Tarefas"]]],
  ["Controle", [["audit", "Auditoria"]]],
] as const;
const TAB_KEYS: string[] = TAB_GROUPS.flatMap(([, tabs]) => tabs.map(([key]) => key));

export function LeadRecordPage() {
  const id = Number(useParams().id);
  const [search, setSearch] = useSearchParams();
  const asked = search.get("aba") ?? "summary";
  const tab = TAB_KEYS.includes(asked) ? asked : "summary";
  const history = search.get("historico") ? "&historico=1" : "";
  // Trocar de aba mantém o cabeçalho na tela; nunca mostra dados de outra oportunidade enquanto carrega.
  const record = useQuery<any>({
    queryKey: [`/leads/${id}`, tab, history],
    queryFn: () => api(`/leads/${id}?aba=${tab}${history}`),
    placeholderData: (previous: any) => (previous?.lead.id === id ? previous : undefined),
  });
  const modal = useModal();
  const action = useAction();
  const { me } = useSession();
  const abilities = me.abilities;

  return (
    <Loading query={record}>
      {(data) => {
        const { lead, client, contacts, lives, quotes, sales, commissions, interactions, tasks, audit, access, summary } = data;
        // Oportunidade excluída é só histórico: nenhuma ação.
        const may = data.archived ? { ...abilities, manageLeads: false, manageSales: false, transferLeads: false } : abilities;
        // Só as abas cujo conteúdo a pessoa pode ver.
        const allowed = (key: string) => (key === "commissions" ? access.commissions : key === "audit" ? access.audit : key === "sales" ? access.sales : true);
        const groups = TAB_GROUPS.map(([group, tabs]) => [group, tabs.filter(([key]) => allowed(key))] as const).filter(([, tabs]) => tabs.length);
        const current = allowed(tab) ? tab : "summary";
        const phone = lead.phone_normalized || lead.phone_original || "";
        const document = formatDocument(lead.document_number, lead.document_type);
        const renewal = MONTH_NAMES[Number(lead.renewal_month)] || lead.renewal_month;
        const open = (render: (close: () => void) => ReactNode) => () => modal(render);
        const newQuote = open((close) => <QuoteModal leadId={id} onClose={close} />);
        const newSale = open((close) => <SaleModal leadId={id} onClose={close} />);
        const newInteraction = open((close) => <InteractionModal leadId={id} onClose={close} />);
        const newTask = open((close) => <LeadTaskModal leadId={id} onClose={close} />);
        const add = (allowed: boolean, label: string, onClick: () => void) => allowed && (
          <button type="button" className="btn btn-primary mb-3" onClick={onClick}><CirclePlus size={16} /> {label}</button>
        );

        const panels: Record<string, () => ReactNode> = {
          summary: () => (
            <>
              <div className="green-lead-hero">
                <div className="green-lead-hero-main">
                  <div>
                    <div className="green-lead-title">{lead.client_name}</div>
                    <div className="green-lead-subtitle">
                      <span><Phone size={14} />{show(phone)}</span>
                      <span><Mail size={14} />{show(lead.email)}</span>
                    </div>
                  </div>
                </div>
                <div className="green-lead-stat-grid">
                  <div className="green-lead-stat"><span>Valor pago atual</span><strong>{formatMoney(lead.current_paid_value)}</strong></div>
                  <div className="green-lead-stat"><span>Valor proposta</span><strong>{formatMoney(lead.proposed_value)}</strong></div>
                  <div className="green-lead-stat"><span>Quantidade de vidas</span><strong>{show(lead.lives_qty)}</strong></div>
                  <div className="green-lead-stat"><span>Próximo follow-up</span><strong>{formatDate(lead.next_followup_at, true)}</strong></div>
                </div>
              </div>
              <section className="green-crm-section-panel">
                <h4>Informações capa</h4>
                <Grid items={[
                  ["Cod Cliente", show(lead.client_code || lead.lead_code)], ["Nome / Empresa", show(lead.client_name)], ["CPF/CNPJ", document],
                  ["Telefone principal", show(phone)], ["Email", show(lead.email)], ["Status", <StatusBadge status={lead.status_title} />],
                  ["Temperatura", <TemperatureBadge value={lead.temperature} />], ["Operadora", show(lead.operator_name)],
                  ["Valor pago", formatMoney(lead.current_paid_value)], ["Valor proposta", formatMoney(lead.proposed_value)],
                ]} />
              </section>
              <section className="green-crm-section-panel">
                <h4>Informações filtradas</h4>
                <Grid items={[
                  ["Operadora", show(lead.operator_name)], ["Plano", show(lead.current_plan_name)], ["Qtd de vidas", show(lead.lives_qty)],
                  ["Idades", show(lead.ages_text)], ["Mês de reajuste", show(renewal)], ["Região reside", show(lead.region)],
                  ["Hospital de preferência", show(lead.preferred_hospital_text)], ["Observações", show(lead.notes)],
                ]} />
              </section>
            </>
          ),
          client: () => (
            <>
              <Grid items={[
                ["Cod Cliente", show(client?.client_code)], ["Tipo", show(client?.client_type)], ["Nome", show(client?.name)],
                ["Razão social", show(client?.legal_name)], ["CPF/CNPJ", formatDocument(client?.document_number, client?.document_type)],
                ["Status", show(client?.status)],
              ]} />
              <p className="mt-3"><strong>Observações:</strong><br /><span className="green-pre">{client?.notes}</span></p>
            </>
          ),
          contacts: () => (
            <>
              {add(may.manageLeads, "Adicionar contato", open((close) => <ContactModal clientId={lead.client_id} onClose={close} />))}
              <SimpleTable
                head={["Nome", "Cargo/função", "Telefone", "Email", "Principal", "Ações"]}
                empty="Nenhum contato cadastrado."
                rows={contacts.map((c: any) => ({
                  key: c.id,
                  cells: [
                    show(c.name), show(c.role), show(c.phone_normalized || c.phone_original), show(c.email), c.is_primary ? "Sim" : "Não",
                    may.manageLeads && <div className="green-crm-action-group">
                      <IconButton title="Editar contato" onClick={open((close) => <ContactModal clientId={lead.client_id} contact={c} onClose={close} />)}><Pencil size={16} /></IconButton>
                      <IconButton title="Remover contato" onClick={() => action(() => del(`/contacts/${c.id}`), { title: "Remover contato?", label: "Remover" })}><Trash2 size={16} /></IconButton>
                    </div>,
                  ],
                }))}
              />
            </>
          ),
          lives: () => (
            <>
              {add(may.manageLeads, "Adicionar vida", open((close) => <LifeModal leadId={id} onClose={close} />))}
              <SimpleTable
                head={["Nome", "Idade", "Data nascimento", "Parentesco", "Ações"]}
                empty="Nenhuma vida cadastrada."
                rows={lives.map((l: any) => ({
                  key: l.id,
                  cells: [show(l.name), show(l.age), formatDate(l.birth_date), show(l.relationship),
                    may.manageLeads && <IconButton title="Editar vida" onClick={open((close) => <LifeModal leadId={id} life={l} onClose={close} />)}><Pencil size={16} /></IconButton>],
                }))}
              />
            </>
          ),
          needs: () => (
            <>
              <Grid items={[
                ["Operadora atual", show(lead.operator_name)], ["Plano atual", show(lead.current_plan_name)], ["Mês de reajuste", show(lead.renewal_month)],
                ["Vidas", show(lead.lives_qty)], ["Idades", show(lead.ages_text)], ["Região", show(lead.region)],
                ["Valor pago atual", formatMoney(lead.current_paid_value)], ["Valor proposta", formatMoney(lead.proposed_value)], ["Hospital preferido", show(lead.preferred_hospital_text)],
              ]} />
              <p className="mt-3"><strong>Observações do lead:</strong><br /><span className="green-pre">{lead.notes}</span></p>
            </>
          ),
          quotes: () => (
            <>
              {add(may.manageSales, "Nova cotação", newQuote)}
              <SimpleTable
                head={["Código", "Status", "Validade", "Opção selecionada", "Ações"]}
                empty="Nenhuma cotação cadastrada."
                rows={quotes.map((q: any) => {
                  const selected = [q.selected_operator_name, q.selected_registered_plan_name || q.selected_plan_name].filter(Boolean).join(" - ");
                  return {
                    key: q.id,
                    cells: [
                      <Link to={`/green_crm/quote/${q.id}`}>{q.quote_code || q.id}</Link>, <StatusBadge status={q.status} />, formatDate(q.valid_until),
                      show(q.selected_monthly_value ? `${selected} (${formatMoney(q.selected_monthly_value)})` : selected),
                      may.manageSales && <IconButton title="Editar cotação" onClick={open((close) => <QuoteModal id={q.id} onClose={close} />)}><Pencil size={16} /></IconButton>,
                    ],
                  };
                })}
              />
            </>
          ),
          sales: () => (
            <>
              {may.manageSales && <button type="button" className="btn btn-primary mb-3" onClick={newSale}><ShoppingCart size={16} /> Converter em venda</button>}
              <SimpleTable
                head={["Código", "Data venda", "Operadora", "Plano", "Valor", "Implantação", "Fidelidade", "Status"]}
                empty="Nenhuma venda vinculada."
                rows={sales.map((s: any) => ({
                  key: s.id,
                  cells: [<Link to={`/green_crm/sales/${s.id}`}>{s.sale_code || s.id}</Link>, formatDate(s.sale_date), show(s.operator_name), show(s.plan_registered_name || s.plan_name), formatMoney(s.sale_value),
                    show(IMPLANTATION_STATUSES[s.implantation_status as keyof typeof IMPLANTATION_STATUSES]?.label ?? s.implantation_status), formatDate(s.fidelity_until), <StatusBadge status={s.status} />],
                }))}
              />
            </>
          ),
          commissions: () => (
            <SimpleTable
              head={["Competencia", "Venda", "Tipo", "Esperado", "Recebido", "Status"]}
              empty="Nenhuma comissão vinculada."
              rows={commissions.map((c: any) => ({
                key: c.id,
                cells: [`${String(c.due_month).padStart(2, "0")}/${c.due_year}`, <Link to={`/green_crm/sales/${c.sale_id}?parcela=${c.id}`}>{c.sale_code || c.sale_id}</Link>, c.commission_type, formatMoney(c.expected_amount), formatMoney(c.received_amount), <StatusBadge status={c.status} />],
              }))}
            />
          ),
          history: () => (
            <>
              {add(may.manageLeads, "Registrar interação", newInteraction)}
              <SimpleTable
                head={["Data", "Tipo", "Assunto", "Descricao", "Usuario"]}
                empty="Nenhuma interação registrada."
                rows={interactions.map((i: any) => ({
                  key: i.id,
                  cells: [formatDate(i.created_at, true), i.interaction_type === INTERNAL_NOTE ? "Nota interna" : show(i.interaction_type), i.subject, <span className="green-pre">{i.description}</span>, show(i.user_name)],
                }))}
              />
            </>
          ),
          tasks: () => (
            <>
              {add(may.manageLeads, "Criar tarefa", newTask)}
              <SimpleTable
                head={["Título", "Vencimento", "Responsável", "Status", "Ações"]}
                empty="Nenhuma tarefa cadastrada."
                rows={tasks.map((t: any) => ({
                  key: t.id,
                  cells: [t.title, formatDate(t.due_date, true), show(t.responsible_name), <StatusBadge status={t.status} />,
                    t.status === "concluida" || !may.manageLeads ? null : (
                      <button type="button" className="btn btn-default btn-sm" title="Concluir tarefa" onClick={() => action(() => post(`/tasks/${t.id}/complete`))}><CircleCheck size={16} /> Concluir</button>
                    )],
                }))}
              />
            </>
          ),
          audit: () => (
            <SimpleTable
              head={["Data", "Entidade", "Acao", "Antes", "Depois", "Usuario"]}
              empty="Nenhum registro de auditoria."
              rows={audit.map((a: any) => ({
                key: a.id,
                cells: [formatDate(a.created_at, true), `${a.entity_type} #${a.entity_id}`, a.action, <pre className="mb-0">{a.old_data}</pre>, <pre className="mb-0">{a.new_data}</pre>, show(a.user_name)],
              }))}
            />
          ),
        };

        return (
          <div className="card green-inner-card">
            <header className="green-crm-page-header green-record-header">
              <h1>{lead.client_name}</h1>
              <div className="green-crm-title-actions">
                <Link className="btn btn-default" to={`/green_crm/leads${rememberedLeadList.get(me.user.id)?.search ?? ""}`} title="Voltar para leads"><ArrowLeft size={16} /> Leads</Link>
                {may.transferLeads && (
                  <button type="button" className="btn btn-default" onClick={open((close) => <TransferModal leadId={id} onClose={close} />)}>
                    <ArrowRightLeft size={16} /> {lead.owner_id ? "Transferir" : "Distribuir"}
                  </button>
                )}
                {may.manageLeads && <button type="button" className="btn btn-default" onClick={open((close) => <LeadModal id={id} onClose={close} />)}><Pencil size={16} /> Editar lead</button>}
                {may.manageSales && <button type="button" className="btn btn-default" onClick={newQuote}><FileText size={16} /> Nova cotação</button>}
                {may.manageLeads && <button type="button" className="btn btn-default" onClick={newInteraction}><MessageCircle size={16} /> Registrar interação</button>}
                {may.manageLeads && <button type="button" className="btn btn-default" onClick={newTask}><Calendar size={16} /> Criar tarefa</button>}
                {may.manageSales && lead.status_title !== "Vendido" && <button type="button" className="btn btn-primary" onClick={newSale}><ShoppingCart size={16} /> Converter em venda</button>}
              </div>
            </header>
            {data.archived && <div className="alert alert-warning m-3" role="status">Oportunidade excluída: aberta somente para consulta do histórico.</div>}
            <dl className="green-lead-summary" aria-label="Resumo da oportunidade">
              <div>
                <dt>Responsável</dt>
                <dd><User size={14} aria-hidden /> {lead.owner_name || "Sem responsável (na triagem)"}</dd>
                {lead.owner_id && lead.assigned_at && <dd className="green-summary-note">{`desde ${formatDate(lead.assigned_at, true)}`}</dd>}
              </div>
              <div className={summary.first_contact.overdue ? "is-overdue" : ""}>
                <dt>Primeiro contato</dt>
                <dd>{summary.first_contact.at ? formatDate(summary.first_contact.at, true) : summary.first_contact.due ? `Até ${formatDate(summary.first_contact.due, true)}${summary.first_contact.overdue ? " · atrasado" : ""}` : "Não registrado"}</dd>
                <dd className="green-summary-note">{`recebida em ${formatDate(lead.created_at, true)}`}</dd>
              </div>
              <div><dt>Etapa</dt><dd><StatusBadge status={lead.status_title} /></dd></div>
              {data.renewal_of && (
                <div>
                  <dt>Renovação de</dt>
                  <dd><Link to={`/green_crm/sales/${data.renewal_of.id}`}>{data.renewal_of.sale_code}</Link></dd>
                  <dd className="green-summary-note">{`vencimento em ${formatDate(data.renewal_of.fidelity_until)}`}</dd>
                </div>
              )}
              <div><dt>Temperatura</dt><dd><TemperatureBadge value={lead.temperature} /></dd></div>
              <div><dt>Última interação</dt><dd>{summary.last_interaction ? `${formatDate(summary.last_interaction.created_at, true)} · ${summary.last_interaction.subject}` : "Nenhuma conversa registrada"}</dd></div>
              <div className={summary.next_action?.overdue ? "is-overdue" : ""}>
                <dt>Próxima ação</dt>
                <dd>{summary.next_action ? `${summary.next_action.title}${summary.next_action.due ? ` · ${formatDate(summary.next_action.due, true)}` : ""}${summary.next_action.overdue ? " · atrasada" : ""}` : "Nada marcado"}</dd>
                {may.manageLeads && (
                  <dd>
                    <button type="button" className="btn btn-link btn-sm p-0" onClick={open((close) => <FollowupModal leadId={id} done={false} current={lead.next_followup_at} onClose={close} />)}>
                      {lead.next_followup_at ? "Reagendar retorno" : "Marcar retorno"}
                    </button>
                  </dd>
                )}
              </div>
            </dl>
            <div className="green-lead-tabs green-record-tabs" role="tablist" aria-label="Seções da ficha">
              {groups.map(([group, tabs]) => (
                <div key={group} className="green-tab-group" role="presentation">
                  <span className="green-tab-caption" aria-hidden>{group}</span>
                  <div className="green-tab-buttons" role="presentation">
                    {tabs.map(([key, label]) => (
                      <button key={key} type="button" role="tab" aria-selected={current === key} className={`nav-link ${current === key ? "active" : ""}`} onClick={() => setSearch((params) => { params.set("aba", key); return params; }, { replace: true })}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div className="green-crm-content-panel" role="tabpanel">
              {record.error && <div className="alert alert-danger" role="alert">{(record.error as Error).message}</div>}
              {data.tab !== tab ? <p className="text-off" role="status">Carregando…</p> : panels[current]!()}
            </div>
          </div>
        );
      }}
    </Loading>
  );
}
