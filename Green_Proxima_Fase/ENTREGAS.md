# Green | Caderno de desenvolvimento

As entregas descrevem o trabalho proposto. A ordem de início e as dependências estão no plano principal.

## 00 · Ponto de partida

### G01 · Reproduzir a base

Fixar SHA e versões de Node e pnpm. Registrar scripts, estado do Git e falhas anteriores. Manter intactos arquivos locais do usuário.

**Aceite** — Clone limpo sem .pgdata, .env, node_modules ou dist consegue gerar a massa e executar a suíte. Separar dependências externas.

### G02 · Inventariar a interface

Capturar cada rota, modal e aba com dados sintéticos em 1440, 1280, 768 e 390 px. Relacionar V01–V54 e diferenças D-001 em diante.

**Aceite** — Cada rota antiga tem correspondência, ação principal e destino após salvar. V40–42 ficam dispensadas e rastreáveis.

### G03 · Criar dados de referência

Montar duas equipes, dois consultores em cada, gerente de uma, financeiro, marketing, admin e conta desativada. Incluir mesmo cliente com oportunidades distintas, lead sem dono e venda direta.

**Aceite** — Seed repetível com IDs estáveis, datas controladas e totais esperados por perfil. Nenhum dado de produção.

### G04 · Proteger a evolução

Adicionar integração contínua com instalação travada, testes e build. Separar flags de ativação de telas das regras de acesso.

**Aceite** — Reverter apenas o visual preserva a nova autorização. Verificar que arquivos locais e segredos não entram na imagem ou no Git.

## 01 · Carteiras e permissões

### G05 · Mapear concessões existentes

Gerar matriz pessoa × cargo × exceção × ação efetiva. Identificar permissões ausentes liberadas pelo legado. Simular novo mapa antes de aplicar.

**Aceite** — Relatório distingue redução de acesso, ampliação e ambiguidade. Nenhuma ampliação automática e ao menos um administrador válido.

### G06 · Equipes e vínculos

Criar equipes, vigência de membros e gerentes, fila de sem dono e histórico de transferências. Não usar apenas o nome do cargo como equipe.

**Aceite** — Pessoa saída perde acesso na consulta seguinte. Equipe sem responsável sinalizada. Mudanças de lotação não mudam vendas antigas.

### G07 · Política central

Evoluir permissions.ts, auth.ts e access.ts. Toda decisão combina sessão ativa, recurso, ação, alcance e campos. Exceção individual explícita prevalece sobre o cargo dentro dos limites do perfil autorizado.

**Aceite** — Cobrir negação, herança, exceção expirada e conflito. Rota sem política falha no registro. Perfil sem configuração não recebe acesso implícito.

### G08 · Primeira fatia real de leads

Aplicar a política na listagem, detalhe, edição, contatos, vidas, histórico e movimentação. Sempre resolver escopo no servidor antes da consulta.

**Aceite** — Consultor A vê apenas A. Gerente vê a equipe. Registro externo não aparece em listagem, total, formulário, histórico nem seleção de contatos.

### G09 · Expandir para todo o CRM

Tratar a matriz de rotas, inclusive lookups, dados pendentes, anúncios, importações, reajustes, Meta e exportações. Aplicar predicados antes de somar e paginar.

**Aceite** — Testar cada rota por ação e alcance permitido e negado. Busca, arquivo e indicador respeitam os mesmos limites da lista.

### G10 · Redesenhar Usuários e acessos

Criar abas Pessoas, Cargos, Equipes e Histórico. Mostrar acesso efetivo e sua origem. Simular impacto antes de salvar. Impedir autoelevação e perda do último admin.

**Aceite** — Alterar cargo invalida cache e controles da sessão. Operação sensível exige confirmação e auditoria. Simulação não cria sessão de outra pessoa.

### G11 · Transferir carteira

Exibir origem, destino elegível, registros impactados, tarefas abertas e motivo. Transferir em transação com versão e auditoria.

**Aceite** — Duas transferências simultâneas têm um único resultado. Antigo dono perde acesso comercial e autoria e pagamentos históricos permanecem corretos.

### G12 · Proteger dados privados

Preservar compartilhamento explícito do cofre. Separar administrar, copiar e revelar. Rever recuperação de conta, MFA privilegiado, revogação, expiração e limpeza de cache.

**Aceite** — Admin sem compartilhamento não vê senha privada. Trocar conta limpa dados locais. Confirmar revogação e recuperação no Supabase de homologação.

## 02 · Interface e rotina diária

### G13 · Fundação visual

Criar variáveis de cor, texto, espaçamento e componentes reutilizáveis em apps/web/src. Migrar progressivamente theme.css, ui.tsx, table.tsx e app.tsx.

**Aceite** — Grade, menu, navegação, campo, tabela, modal, abas, alerta, tags e confirmação operam por teclado sem estilos contraditórios do Bootstrap.

### G14 · Login e sessão

Tela Green com recuperação, estados de autenticação, conta inativa, expiração e ausência de acesso. Retomar destino permitido após login.

**Aceite** — Recarregar rota interna preserva o destino válido. Tela bloqueada orienta o usuário e não exibe dados anteriores.

### G15 · Navegação por função

Agrupar menu por rotina, recolher no desktop, gaveta móvel e busca autorizada. Ocultar grupos vazios. Preservar URLs antigas.

**Aceite** — Trocar perfil atualiza links e atalhos. Voltar da ficha mantém página, filtros e rolagem. Nenhuma rota escondida expõe conteúdo.

### G16 · Meu dia

Entregar tarefas vencidas, próximos contatos e leads novos sem atendimento. Ação primária conforme perfil. Cartões abrem listas com exatamente o mesmo filtro.

**Aceite** — Um retorno concluído deixa a fila e atualiza a ficha. Sem tarefas há orientação útil. Gerente consegue alternar visão própria e da equipe autorizada.

### G17 · Tabelas e filtros

Busca com atraso curto, ordenação estável, filtros rápidos, chips removíveis, colunas configuráveis e seleção paginada. Preferências separadas por usuário.

**Aceite** — Filtro restaurável sem PII na URL. Mudança de filtro reinicia a paginação. Exportação respeita o conjunto autorizado e deixa registro.

### G18 · Ficha do cliente

Resumo persistente com responsável, etapa, temperatura, última interação e próxima ação. Manter as 11 abas, carregamento sob demanda e histórico cronológico.

**Aceite** — Salvar interação atualiza histórico e próxima ação sem perder contexto. Contatos, vidas e valores só aparecem quando permitidos.

### G19 · Qualidade visual

Cobrir carregamento, vazio, erro, acesso negado, sessão encerrada, conflito, sucesso e perda de conexão. Testar foco, zoom, texto longo e contraste.

**Aceite** — Sem corte de ação crítica nos quatro tamanhos. Validar Safari e aparelho real antes da liberação móvel. Registrar capturas antes e depois.

## 03 · Captação e atendimento

### G20 · Entrada Meta

Preservar webhook e validação. Separar sincronização manual em trabalho assíncrono, progresso e reprocessamento autorizado. Registrar origem, formulário e campanha.

**Aceite** — Evento repetido, reinício do worker e sincronização concorrente produzem uma oportunidade por origem e identificador. Nenhum token em log.

### G21 · Triagem de duplicidade

Telefone e e-mail normalizados sugerem cliente. Identidade conflitante exige revisão. Separar contato compartilhado de oportunidade duplicada.

**Aceite** — Duas pessoas da mesma família com telefone comum não são fundidas automaticamente. Revisor vê apenas os dados necessários.

### G22 · Distribuição assistida

Começar com fila e atribuição manual. Preparar rodízio opcional por equipe, horário, disponibilidade e limite de carga. Sem elegível mantém fila visível ao gestor.

**Aceite** — Duas atribuições concorrentes não duplicam dono. Registrar motivo e responsável pela escolha. Desativar rodízio preserva fila manual.

### G23 · Prazos de contato

Registrar recebimento, atribuição, primeira interação humana e retorno. Parametrizar expediente, feriados e metas. Iniciar com lembretes internos.

**Aceite** — Lead recebido fora do expediente segue calendário. Evento automático não conta como contato humano. Alerta não se repete a cada atualização.

### G24 · Funil comercial

Colunas com total e valor autorizado, cartões paginados e ação alternativa ao arraste. Compartilhar regras de transição entre ficha, API e Kanban.

**Aceite** — Perdido exige motivo e Vendido exige venda efetiva por qualquer entrada. Conflito restaura cartão. Cotação antiga não regride venda finalizada.

### G25 · Agenda e tarefas

Visões Hoje, Atrasadas, Próximas e Concluídas. Criar retorno na ficha, reagendar com motivo e acompanhar responsável.

**Aceite** — Tarefa vinculada respeita acesso ao lead. Geral respeita responsável. Transferência não expõe ficha anterior. Conclusão repetida não duplica histórico.

### G26 · Qualidade cadastral

Priorizar problemas por impacto, responsável e idade. Abrir correção no registro. Arquivar lead com histórico em vez de apagar relações.

**Aceite** — Pendência resolvida sai da lista. Lead com venda não perde histórico financeiro. Tratar tarefas abertas ao arquivar.

## 04 · Cotação, venda e implantação

### G27 · Cadastros comerciais

Operadoras, planos e etapas com busca, vigência, dependências e inativação. Preservar rótulos históricos.

**Aceite** — Plano inativo continua em contrato antigo e deixa de ser sugerido em nova cotação. Etapa em uso requer destino para migração.

### G28 · Comparador de cotações

Organizar opções lado a lado por preço, operadora, plano, vigência e campos existentes. Destacar escolhida e permitir revisão rastreável.

**Aceite** — Comparar três opções no desktop e alternar no celular. Aceite registra opção e versão. Marcar enviada não simula envio externo.

### G29 · Conversão e venda direta

Unificar criação por ficha, cotação e venda direta. Mostrar resumo de cliente, vidas, valor, responsável e origem antes de confirmar.

**Aceite** — Duplo envio não cria vendas repetidas. Gravação interrompida reverte relações e status. Venda direta não exige lead fictício.

### G30 · Implantação

Checklist com responsável, pendência e data. Separar venda fechada de contrato implantado. Definir itens bloqueantes após validação comercial.

**Aceite** — Conclusão só ocorre com itens necessários. Reabrir exige justificativa. Usuário sem acesso financeiro não vê parcelas.

### G31 · Reajustes e renovação

Carteira por competência com vencimento, consultor e último retorno. Criar follow-up sem duplicar. Janelas sugeridas de 60, 30 e 7 dias configuráveis.

**Aceite** — Repetir rotina não duplica tarefa. Contrato cancelado sai da carteira ativa. Renovação mantém vínculo histórico.

## 05 · Comissões e gestão

### G32 · Grades de comissão

Mostrar vigências, versão, regra aplicada e simulação sem gravar. Preservar ordem de prioridade e congelamento da regra na venda.

**Aceite** — Testar empate, limite de vigência, ausência de regra, fim de mês e arredondamento. Nenhuma venda histórica muda ao editar grade.

### G33 · Agenda financeira

Separar previsão, parcial, recebido, saldo, divergência e estorno. Explicar cálculo por parcela. Valores decimais com escala definida.

**Aceite** — R$ 1.000 × 12,5% gera R$ 125. Após receber R$ 50 restam R$ 75. Recalcular sem mudança conserva os três números.

### G34 · Baixa e reversão

Exigir chave de operação, versão e transação para baixa, ajuste, estorno e recálculo. Exibir impacto antes de cancelar venda.

**Aceite** — Repetição da mesma chave é idempotente. Outra baixa com versão antiga gera conflito. Cancelar encerra saldo futuro sem apagar recebido.

### G35 · Importação e conciliação

Prévia com erros, avisos, totais por mês e duplicidade. Limitar memória e expansão. Confirmar pelo dono do lote e registrar exceções.

**Aceite** — Três formatos existentes e colunas A–AI preservados. Confirmar duas vezes não duplica. Segundo arquivo repetido exige decisão registrada.

### G36 · Dashboard por perfil

Distinguir fila operacional, gestão da equipe e visão financeira. Mostrar período, base da data, atualização e origem de cada indicador.

**Aceite** — Cada cartão abre a população correspondente. Totais independem da paginação. Remover permissão elimina o indicador e o valor da resposta.

### G37 · Marketing e retorno

Separar gasto declarado de resultados do CRM. Vincular campanha, conjunto e anúncio. Exibir não atribuídos e custo por lead.

**Aceite** — Uma venda conta uma vez. Gasto ausente ou zero gera indicador indisponível quando necessário. Marketing não recebe carteira nominal por padrão.

### G38 · Fechamento mensal

Gerar relatório de diferenças por competência, venda, operadora e consultor. Destacar comissões antigas duplicadas e cancelamentos pendentes.

**Aceite** — Financeiro valida totais da amostra e explica diferenças. Não corrigir registros migrados automaticamente nem misturar recebido com previsão.

## 06 · Escala, segurança e operação

### G39 · Consultas em volume

Paginar no PostgreSQL com desempate por ID. Índices coerentes com acesso e filtros. Carregar Kanban por coluna, agregar totais no servidor e virtualizar listas longas.

**Aceite** — Medir 20 mil e 100 mil leads sintéticos, p95, bytes e memória. Nada envia toda a carteira no carregamento inicial.

### G40 · Fila e resiliência

Preservar bloqueio com prazo, tentativas e deduplicação. Medir heartbeat, idade da fila, falhas definitivas e latência. Criar alerta de worker parado.

**Aceite** — Parar worker em ambiente de teste produz alerta e reativação drena a fila sem duplicação. Web saudável não mascara falha do consumidor.

### G41 · Operação segura

Separar credenciais por ambiente e processo. Limitar requisições e lotes, redigir logs, registrar alterações sensíveis e testar acesso mínimo no banco.

**Aceite** — Sem segredos no pacote web ou telemetria. Falha do banco e lentidão da Graph têm timeout e retorno compreensível. Revalidar papéis do banco.

### G42 · Privacidade e recuperação

Inventariar finalidade e retenção por tipo de dado. Restringir dados de vidas e observações. Ensaiar backup, restauração e rotação de chave isoladamente.

**Aceite** — Restaurar base sintética, confirmar leitura de registros cifrados com chaves adequadas e provar que usuários comuns não acessam logs sensíveis.

### G43 · Qualidade de release

Comparar contratos antigos e novos, rodar testes por papel e jornada, validar build Docker e falha controlada de migração.

**Aceite** — CI bloqueia quebra de permissão, desvio financeiro ou migração incompatível. Imagem sobe em ambiente limpo com web e worker independentes.

## 07 · Homologação e virada

### G44 · Ambiente isolado

Preparar Supabase e Railway de homologação com dados artificiais, URLs, rotas internas, pool, migrações, sessão e monitoramento. Só operar com autorização.

**Aceite** — Login real, expiração, revogação, acesso cruzado negado e worker após reinício demonstrados com contas de teste.

### G45 · Meta de teste

Usar aplicação ou página de teste autorizada e evento controlado. Medir tempo até a ficha e rastreabilidade.

**Aceite** — Uma entrega e uma repetição geram exatamente um lead. Confirmar que o callback de produção segue intocado.

### G46 · Ensaio de migração

Validar prefixos, fuso, permissões, códigos, relações e cofre em cópia protegida autorizada. Repetir carga e reconciliar IDs e valores.

**Aceite** — Sem órfãos inexplicados, diferenças de centavos ou ampliação de acesso. Dados duvidosos ficam em relatório com responsável.

### G47 · Piloto assistido

Consultor realiza atendimento completo, gerente redistribui, financeiro confere parcial e cancelamento, marketing valida atribuição e TI testa revogação.

**Aceite** — Registrar responsável, evidência e resultado por roteiro. Nenhuma falha crítica aberta. Repetir roteiro após correção.

### G48 · Corte e retorno

Ensaiar janela com backup restaurável, congelamento, delta, posição da fila e troca de um consumidor por vez. Exigir aprovação para virada.

**Aceite** — Ensaiar retorno ao legado com preservação do delta. Conferir evento a evento e transação a transação. Nada perdido ou duplicado.

### G49 · Acompanhamento

Revisar erros e reconciliação em 2h, 24h, 72h e uma semana. Treinar por perfil. Definir proprietário para suporte, incidente e plantão.

**Aceite** — Falhas classificadas e acompanhadas. Legado segue em leitura até aceite e prazo de retenção definidos.

## 08 · Expansões após estabilização

### G50 · Central de comunicação

Avaliar integração autorizada de WhatsApp e e-mail com histórico, templates, consentimento, descadastro e fila de falhas.

**Aceite** — Começar com simulação sem envio. Só ativar canais após confirmar provedor, política de contato, custo e autorização.

### G51 · Automação comercial

Regras configuráveis de evento, condição e ação. Começar por tarefas internas, revisão de duplicatas e alertas. Incluir simulação e pausa.

**Aceite** — Cada execução possui identificador, responsável e resultado. Regra repetida não dispara cascata. Ações externas continuam desativadas.

### G52 · Assistência por IA

Piloto opcional de resumo de histórico e sugestão de próxima ação com referência aos eventos. Restringir dados antes do processamento.

**Aceite** — Teste com dados fictícios e conjunto de respostas revisadas. Revisão humana obrigatória. Sem envio, alteração financeira ou classificação por saúde.

### G53 · Portal e documentos

Avaliar proposta compartilhável e documentos de implantação com validade, revogação, trilha de acesso e versionamento.

**Aceite** — Validar demanda com equipe comercial antes de desenvolver. Um destinatário não vê proposta alheia. Revogar invalida acesso.
