# Revisão das conexões entre telas

**Base** • Green_Crm(1).zip. Revisão estática do React, serviços e consultas. Os caminhos abaixo são relativos a apps/web/src/pages (W), packages/db/src/services (S) e apps/api/src/routes (A). São comportamentos encontrados ou riscos inferidos do código. Os testes propostos ainda precisam rodar no projeto. P0 bloqueia o piloto. P1 deve fechar antes da virada. P2 é melhoria posterior.

## O que vale preservar

- Meta grava o vínculo com o lead. A lista e o modal permitem abrir a ficha. Um evento já vinculado tem tratamento de duplicidade.
- Leads e Kanban trabalham sobre as mesmas oportunidades. São duas formas úteis de trabalho, desde que usem a mesma política e transição.
- A ficha concentra o histórico e abre o comparador. Uma cotação pode ter opções e o conversor já impede uma segunda venda ativa da mesma cotação.
- Vendas abre Comissões com sale_id e Comissões lê o parâmetro e abre a venda. É a referência de navegação a reproduzir nos demais vínculos, respeitando permissões.
- O cancelamento já trata parcelas futuras. O cofre já tem controle particular de compartilhamento. Não remover essas proteções ao generalizar a política.

## Onde a operação perde o fio

| ID | Evidência encontrada | Consequência e mudança exigida | Como demonstrar |
|---|---|---|---|
| F01 P0 | S/meta.ts 116, 214, 276. Webhook passa 0 e o criador atribui userId ou nulo. Sincronização usa o operador. | O canal técnico decide a carteira. Centralizar triagem. Registrar quem sincronizou separadamente do consultor. | Mesmo formulário pelos dois caminhos obedece à mesma distribuição. Uma reentrega mantém o dono. |
| F02 P0 | W/meta.tsx 58 e 118 aponta para a ficha quando há vínculo. W e API separam Meta e CRM. | Um usuário só de Meta pode receber destino indisponível. Calcular ações por registro, sem expor nome ou código indevido. | Marketing agregado vê contagem e não vê link sem direito à ficha. |
| F03 P0 | W/lead-modals.tsx 66 e S/leads.ts 153–165 aceitam status. S/tasks.ts 136–158 bloqueia Vendido e exige motivo para perda no funil. | A mesma alteração tem dois resultados. Extrair transição única com guardas, data, histórico, motivo e versão. | Repetir pela ficha, funil, importador e serviço. Mesma decisão e um evento por transição. |
| F04 P0 | S/quotes.ts 145–167. O aceite resolve opção informada, selecionada ou primeira. Atualiza o lead sem verificar venda ativa. | Pode selecionar opção equivocada ou reabrir negócio ganho. Exigir escolha explícita para múltiplas opções. Proteger terminais e congelar a versão aceita. | Duas opções sem seleção pedem escolha. Cotação antiga não altera lead vendido. |
| F05 P0 | W/quotes.tsx 75 e S/quotes.ts 47–51 permitem editar status. O comando aceitar executa outros efeitos. | Alterar o seletor e acionar Aceitar são caminhos diferentes. Reservar mudança comercial aos comandos. | Editar observação não muda etapa. Repetir aceite não duplica histórico. Cotação vencida exige revisão. |
| F06 P1 | A/commerce.ts 30–31 devolve ID. W/quotes.tsx 129 e 196 redireciona para a lista geral. | Consultor perde a venda recém-criada. Abrir o detalhe pelo ID, com ação de implantação e pendência financeira. | Com 100 vendas, as duas entradas abrem a venda exata. Voltar preserva a cotação. |
| F07 P0 | S/quotes.ts 172–216 cria venda e checklist sem selecionar grade. S/sales.ts 247–262 trata grade no fluxo normal. | Venda convertida pode ficar sem tratamento financeiro. Reutilizar finalização comum. Criar pendência atribuída quando falta grade, sem inventar comissão. | Mesma grade e valores produzem agenda equivalente por cada caminho. Sem grade aparece na fila do financeiro. |
| F08 P0 | S/sales.ts 264–266 marca o lead vendido se houver vínculo, inclusive após tratamento de cancelamento. cancelSale usa outro caminho. | O status comercial pode divergir do contrato. Separar histórico de ganho de contrato ativo. Nunca gerar novo ganho em edição de venda cancelada. | Cancelar pelo formulário e pela ação produz o mesmo resultado. Segunda venda ativa do mesmo cliente segue intacta. |
| F09 P0 | W/sales.tsx 262–266 expõe dois seletores e checklist. S/sales.ts 342–359 considera o item final para concluir. | É possível ter sinais contraditórios. Derivar implantação dos itens obrigatórios acordados. Cancelamento prevalece. | Marcar só o último item não basta se houver obrigatório aberto. Reabrir registra motivo e data anterior. |
| F10 P1 | W/lead-record.tsx 183–206 lista vendas e parcelas como valores simples. | A ficha mostra o resultado, mas exige outra busca. Vincular códigos à venda e à parcela com retorno à aba original. | Da ficha à parcela e de volta em dois comandos, sem perder filtros. |
| F11 P0 | S/renewals.ts 24, 86–90 e W/renewals.tsx 73–83. Venda direta aparece como Venda sem lead. Follow-up exige lead. A consulta escolhe um vencimento por lead. | Contrato sem oportunidade fica sem ação e dois vencimentos podem virar uma linha. Permitir tarefa por contrato e agrupar por cliente sem suprimir contratos. | Venda direta e dois contratos vinculados com datas diferentes geram três ciclos acionáveis, sem criar lead fictício. |
| F12 P1 | S/renewals.ts 92–103 usa toda interação como contato e qualquer tarefa futura como retorno. S/meta.ts também registra interação automática. | Captação automática pode parecer contato humano. Tarefa administrativa pode esconder falta de retorno. Separar tipo, origem, resultado e finalidade. | Importação e nota interna não param o relógio de contato. Tarefa de cadastro não substitui ligação agendada. |
| F13 P1 | S/leads.ts 180 mantém next_followup_at. S/renewals.ts usa a tarefa futura com fallback para esse campo e insere follow-up sem verificar o ciclo. | Duas agendas e tarefa repetida. Tornar tarefa comercial aberta a fonte de verdade, com projeção compatível e reconciliação das datas antigas. | Reagendar, concluir e repetir a ação atualiza Hoje, ficha e reajustes de forma consistente. |
| F14 P0 | S/leads.ts 205–211 faz exclusão lógica isolada. | Tarefas e vendas podem ficar ligadas a uma ficha oculta. Arquivar com prévia de impacto e destino para tarefas. Manter leitura histórica autorizada. | Arquivar negócio com tarefas e venda não perde o histórico nem deixa ação sem destino. |
| F15 P1 | W/dashboard.tsx reúne atalhos, cartões e blocos. W/tasks.tsx e ficha possuem entradas para tarefas. | Unificar o trabalho no Meu dia e deixar indicadores de período em Gestão. Compartilhar formulário e comando de tarefa. | Total de pendentes abre os mesmos IDs na agenda. Concluir em qualquer entrada atualiza as outras. |
| F16 P0 | apps/api/src/access.ts usa VIEW em várias leituras. S/leads.ts listLeads não recebe o ator. W/lead-record.tsx recebe conjuntos de vários domínios. | Bloquear apenas o menu deixa campos de outros módulos na ficha. Autorizar cada conjunto e agregado antes de responder. | Consultor sem financeiro não recebe parcelas, resumos financeiros ou dados de terceiro em nenhuma resposta. |
| F17 P1 | docs/AUDITORIA.md registra métricas digitadas e calculadas em anúncios, e bônus e multiplicador manuais como observações. | Diferenciar origem, valor calculado e ajuste autorizado. Não apresentar campos descritivos como cálculo. | Interface identifica a origem de cada número. Bônus descritivo não altera previsão. Ajuste real requer fluxo auditado. |
| F18 P1 | S/tasks.ts 39–41 usa hoje por data, futuro por horário e vencido por instante. | Uma tarefa vencida hoje pode entrar em duas contagens. Separar filtros analíticos da fila operacional, que precisa ser disjunta. | Às 14h, tarefa aberta das 10h só entra em atrasadas, a das 16h só em hoje e a concluída apenas no histórico. |

## Sequência obrigatória de correções

- Primeiro G01–08. Antecipar F01, F03 e F06 na demonstração inicial com G20, G24 e G29. Portal de entrada e conversão devem atravessar o sistema de ponta a ponta com massa sintética.
- Antes de expor carteiras, fechar G09–12 e F02, F14, F16. Cobrir respostas indiretas, buscas, exportação e caches.
- Antes da revisão visual final, resolver F04–05 e F07–13. F08, F09 e F11 dependem de confirmar regras de contratos. Implementar localmente com parâmetros documentados e evitar alterações históricas.
- Fechar F15, F17 e F18 com indicadores e agenda. Registrar no andamento de cada G relacionado a prova dos F. Não publicar com P0 em aberto.

## O que juntar e o que separar

| Hoje | Proposta | Para que serve |
|---|---|---|
| Leads e Funil | Oportunidades com alternância Lista / Funil | Mesma coleção, filtros preservados. Lista procura e prioriza. Funil movimenta. |
| Cliente, lead e ficha | Cabeçalho da pessoa ou empresa e seletor de oportunidades autorizadas | Identidade é única. Cada negócio tem dono, origem e história. Não criar outra base de clientes. |
| Dashboard, tarefas e retornos | Meu dia, Agenda e Gestão | Meu dia ordena trabalho, Agenda organiza datas e Gestão explica tendência. Mesma consulta para o mesmo número. |
| Meta Ads e anúncios | Aquisição com abas Entrada, Processamento e Desempenho | Entrada responde quem chegou, processamento mostra falhas e campanhas explicam custo. Permissões independentes. |
| Cotação na ficha e menu | Um comparador em dois contextos | O menu é fila de propostas. A ficha abre o mesmo componente já contextualizado. |
| Vendas e implantação | Um detalhe de contrato e uma fila de pendências | Checklist pertence ao contrato, sem novo cadastro. |
| Comissão na ficha e financeiro | Resumo permitido com link ao financeiro | Uma única agenda de parcelas. Grade é configuração, baixa é operação. |
| Reajustes e tarefas | Reajustes identifica ciclos. Agenda executa o contato. | Cada compromisso tem um ID. Renovar cria negócio ligado ao anterior. |
| Dados pendentes | Fila de qualidade com link ao campo em erro | Impedir edição concorrente por um segundo formulário. |
| Configurações e cofre | Administração agrupada e cofre separado | Gerir usuários não concede leitura das senhas privadas. |
