# Green CRM | Plano de produto e engenharia

**Revisão de 13/12/2026 • Green Consultoria • Base Green_Crm(1).zip**

A Green deve saber quem recebeu cada oportunidade, o que ficou combinado com o cliente, qual contrato nasceu daquela conversa e quanto ainda falta receber. O consultor deve conseguir dar o próximo passo a partir da própria ficha. A gerência precisa enxergar atrasos e distribuição de trabalho sem abrir registro por registro.

## 1. A primeira entrega que vale demonstrar

Uma solicitação de teste chega da Meta. A gerente vê o item em triagem e atribui a Ana. Caio não recebe nenhum dado desse lead. Ana registra contato, agenda retorno, compara duas opções e aceita a escolhida. Ao converter, a venda correta abre imediatamente com a implantação pendente. O financeiro vê que falta configurar a comissão. A gerente confere a evolução na carteira sem acessar o cofre privado. Repetir o evento e a conversão não duplica nenhum registro.

O primeiro marco é essa demonstração usando a base local. A segunda etapa estende a mesma lógica ao restante das telas. A autorização completa precisa estar concluída antes de expor dados reais. A prévia HTML demonstra apenas a experiência pretendida com dados fictícios.

### Materiais de trabalho

| Arquivo | Uso |
|---|---|
| ESTEIRA.md | 18 achados, trechos do código, correções e testes da conexão entre telas |
| ENTREGAS.md | 53 entregas com critério de aceite. G01–49 compõem a evolução principal. G50–53 são opções posteriores |
| ROTAS.csv | 104 regras autenticadas do mapa ACCESS do ZIP e proposta de autorização por recurso. Revisar ações compostas |
| Previa_Green.html | Protótipo offline de operação por perfil, funil, conversão e passagem ao financeiro |
| EXECUCAO.md e INICIAR.txt | Instruções para trabalhar sobre o projeto existente sem reiniciar a migração |
| andamento.json | Progresso deste novo ciclo. Todos os itens começam pendentes de validação |

## 2. Base e limites

Preservar React, Vite, TypeScript, Fastify, pg, PostgreSQL, Supabase Auth, web e worker separados e a estrutura atual de testes. Preservar os comandos, o código de cliente, as máscaras e os registros históricos. Manter as URLs antigas como atalhos válidos. O inventário legado de 129 rotas PHP não corresponde às 104 entradas autenticadas de access.ts. São duas medidas distintas. Não restaurar os três parciais inativos do legado.

A auditoria local já registra correções de privacidade do cofre, permissões de escrita e comissões. Revalidá-las. A política de acesso do papel green_api no banco é ampla. Uma conexão com esse papel não diferencia sozinha dois consultores. A camada de serviços precisa restringir a consulta por pessoa e carteira. Não dar acesso direto ao navegador às tabelas internas.

A análise atual cobre arquivos e capturas de testes, sem validar implantação real. O estado das credenciais, o ambiente externo, o banco real e a correspondência visual completa permanecem desconhecidos. Sem estimar percentual de prontidão a partir de testes documentais.

## 3. Modelo comercial e progressão

**Pessoa ou empresa** tem um cadastro mestre, contatos e várias oportunidades. **Oportunidade** guarda necessidade, vidas, origem, responsável e etapa. **Cotação** tem versões e opções. **Venda** é o registro do contrato mesmo quando não houve lead. **Implantação** pertence à venda. **Parcela** pertence à venda e conserva a regra que a originou. **Reajuste** é um ciclo de contato por contrato ou uma intenção pré-venda por oportunidade. Não criar uma segunda tabela de contratos com os mesmos valores de sales.

| Momento | Condição para avançar | Resultado persistido | Próximo destino |
|---|---|---|---|
| Captura | Evento válido e único ou entrada manual | Cliente identificado ou conflito para revisão, origem e horário | Triagem |
| Triagem | Responsável elegível | Atribuição com data e motivo | Meu dia do consultor |
| Atendimento | Contato humano registrado com resultado | Histórico, primeira tentativa e próximo compromisso | Agenda ou qualificação |
| Qualificação | Necessidade mínima identificada | Contexto e vidas pertinentes. Não bloquear com dado opcional | Nova cotação |
| Proposta | Opções válidas, preço, data e vigência | Versão apresentada e retorno agendado | Comparador |
| Aceite | Escolha confirmada, cotação válida, oportunidade aberta | Registro da opção, valor, autor e data | Revisão da venda |
| Venda | Conferir cliente, responsável, preço e vínculo | Venda, histórico de ganho, checklist e avaliação da grade na mesma transação local | Detalhe da venda |
| Implantação | Itens definidos como obrigatórios concluídos | Data efetiva e histórico de reabertura | Contrato ativo e carteira de reajustes |
| Financeiro | Grade válida ou agenda manual autorizada | Previsão e parcelas. Sem regra vira pendência, não valor zerado | Conciliação |
| Renovação | Ciclo devido com responsável | Um compromisso por ciclo e nova oportunidade ligada à anterior se houver negociação | Agenda e ficha |

**Estados independentes.** Concluir a venda encerra a oportunidade ganha. Implantação e financeiro avançam em paralelo. Uma venda cancelada deixa o estoque ativo, mas conserva a história do ganho e os recebimentos. Oportunidade perdida exige motivo. Reabertura é um comando com justificativa. Nova demanda do mesmo cliente cria outra oportunidade. Uma venda direta dispensa oportunidade artificial. Quando o cliente tem vários contratos, cada vencimento mantém seu próprio ciclo.

**Entrada de dados.** Registrar tentativa, contato efetivo e interação interna separadamente. Distinguir data do evento da data de cadastro. Datas civis seguem a competência local, instantes ficam em UTC com apresentação em America/Sao_Paulo. Usar um ID de correlação entre evento, oportunidade, venda e parcela. Não gravar conversas privadas ou segredos em logs.

## 4. Arquitetura de telas

| Área | Conteúdo essencial | Ação principal e continuidade |
|---|---|---|
| Meu dia | Atrasadas, aguardando primeiro contato, hoje e bloqueios | Abrir o primeiro atendimento elegível. Concluir ou reagendar sem sair da fila |
| Oportunidades | Lista e funil com o mesmo conjunto, etapa, consultor, temperatura, origem e próximo passo | Abrir ficha, registrar interação, mover etapa ou transferir com autorização |
| Ficha | Cabeçalho fixo com identidade, responsável, próximo retorno e trilha de origem | Uma ação destacada por etapa. Voltar preserva seleção, rolagem e filtros |
| Agenda | Dia, semana e lista. Identificar atraso e finalidade com texto e cor | Concluir com resultado, reagendar ou abrir origem |
| Cotações | Rascunhos, enviadas sem retorno, aceitas sem venda e expirando | Abrir o mesmo comparador da ficha. Exibir mudanças de versão |
| Vendas | Lista de contratos, pendências de implantação e detalhe com abas | Abrir checklist, comissão autorizada e ciclo de renovação por ID |
| Reajustes | Próximos vencimentos por contrato e oportunidades por mês de reajuste em grupos distintos | Agendar, contatar ou abrir oportunidade de renovação vinculada |
| Financeiro | Agenda, divergências, recebimentos, ajustes e fechamento | Abrir parcela com memória de cálculo, saldo e venda correspondente |
| Aquisição | Captação, fila técnica e resultado por campanha. Mostrar contagens de novos, vinculados, repetidos e falhos | Abrir falha, reprocessar quando autorizado ou navegar até a oportunidade permitida |
| Gestão | Período e filtros globais, tendência e recorte por equipe | Explicar fórmula e abrir registros autorizados do número |
| Qualidade | Pendências de dados por gravidade, idade e responsável | Abrir no campo correto, salvar e avançar para a próxima |
| Administração | Equipes, pessoas, cargos, operadoras, planos, etapas, grades e parâmetros de integração | Revisar impacto antes de salvar, auditar e reverter mudança de configuração |
| Cofre | Equipe e privados compartilhados. Mascaramento padrão | Revelar ou copiar com autorização específica, tempo limitado e auditoria |

Na ficha manter as onze funções em grupos. Visão geral contém Resumo e Necessidade. Cadastro reúne Dados do cliente, Contatos e Vidas. Negócios reúne Cotações, Vendas e Comissões permitidas. Atividade reúne Histórico e Tarefas. Auditoria tem permissão própria. Uma aba sem acesso sai do menu e do corpo da resposta. Não ocultar dados apenas com CSS.

### Direção visual

Identidade Green com lateral #203C2B, cor institucional #2D4E23, superfícies #FFFFFF, fundo #F4F6F2, texto #182C22 e apoio #52665A. Verde realça decisões. Âmbar indica prazo e vermelho fica reservado a atraso, falha ou cancelamento. Usar ícones Lucide já adotados. Texto de corpo de 14–16 px e títulos de 24–30 px. Espaçamentos de 4, 8, 12, 16, 24 e 32 px. Restringir vidro fosco à navegação quando o contraste permitir.

Cabeçalho com caminho, contexto e conta. Usar no máximo uma ação primária por área. Filtros secundários recolhidos, busca e filtros ativos visíveis. Mesmas colunas de identidade em listas relacionadas. Valores numéricos alinhados à direita. Evitar empilhar janelas. Modal curto para ação pontual, painel lateral para leitura e página própria para comparações longas. Em celular, lista em cartões, painel em tela inteira e alternativa por botão para arrastar. Manter foco visível, retorno de foco e rótulos em ícones.

## 5. Quem vê e quem opera

Matriz inicial proposta para validação com a Green. Tratar perfil administrativo técnico e acesso comercial como concessões separadas. O admin atual tem acesso amplo, portanto a mudança exige simulação e migração assistida. Manter sempre um administrador de identidade válido e nunca ampliar acesso ao cofre privado.

| Perfil | Carteira comercial | Valores e comissões | Pode operar | Restrições iniciais |
|---|---|---|---|---|
| Consultor | Própria | Preço da proposta e venda própria. Comissão própria apenas se concedida | Atender, cotar e converter | Sem baixa, carteira de colegas ou exportação global |
| Gerente | Equipes geridas | Vendas da equipe. Comissão da equipe só com concessão | Distribuir, acompanhar e transferir no alcance permitido | Sem dados de outra equipe, segredos ou baixa por padrão |
| Implantação | Contratos designados | Apenas dados contratuais necessários | Conferir e atualizar itens | Sem carteira completa ou agenda de comissões |
| Financeiro | Venda e identificação mínimas | Recebimentos e conciliação autorizados | Baixar, ajustar e revisar exceções conforme ação | Sem vidas, observações comerciais e cofre por padrão |
| Marketing | Agregados de campanhas permitidas | Gasto e retorno agregado | Acompanhar campanha e entrada | Sem nomes e contatos por padrão. Suporte Meta é permissão adicional |
| Direção | Consolidado autorizado | Indicadores e detalhes concedidos | Revisar resultados | Sem administração de contas automática |
| Administrador técnico | Sem concessão comercial automática no desenho futuro | Apenas se concedido | Identidades, equipes, configuração e monitoramento | Não ganha direito a segredos privados nem personificação irrestrita |

**Decisão de autorização.** Conta ativa → recurso → ação → alcance → campos → condição do registro. Negar ausência de regra nova. Resolver herança do cargo e exceção individual explícita com validade e motivo. Limites duros de privacidade, inatividade e incompatibilidade de vínculos prevalecem. Definir alcances nenhum, próprio, equipes nomeadas e geral. Exigir permissões específicas para exportar, ver valores, baixar, recalcular, transferir, revelar, copiar, reprocessar e conceder direitos.

**Consulta.** Derivar ator no backend. Aplicar predicados parametrizados antes de contar, ordenar, agrupar, paginar e serializar. O filtro do navegador só reduz a população. Validar o pai e o destino de uma escrita na mesma transação. O escopo de uma oportunidade não libera outras do mesmo CPF ou CNPJ. Tarefa vinculada requer acesso ao pai. Parcela herda venda mais autorização financeira. Cadastro mestre compartilhado tem edição restrita e trilha. Para itens fora do alcance, responder sem revelar se o registro existe. Invalidar caches ao trocar conta, equipe, cargo ou responsável.

## 6. Especificação técnica incremental

- Manter apps/api/src/access.ts como registro de políticas e packages/domain/src/permissions.ts como vocabulário tipado. Criar contexto obrigatório nas consultas de negócio. Tratar worker, migração e uso interativo com identidades distintas. Criar testes que falhem quando uma rota nova não tiver regra de leitura e escrita aplicável.
- Versionar a partir da próxima migração livre após 0007 no ZIP. Não editar migrações aplicadas. Primeiro criar estrutura aditiva, popular com relatório de ambiguidades, comparar, ativar e só depois remover legado. Conferir versão esperada em health e preflight.
- Estruturas propostas, sujeitas a reaproveitamento no schema atual. Equipes, membros com vigência, alcance de perfil por recurso, exceções por usuário, transferências e eventos de etapa. Registrar equipe responsável da oportunidade e equipe histórica da venda. Usar leads.owner_id, sales.consultant_id e tasks.responsible_id existentes. Itens sem dono exigem fila explícita.
- Acrescentar identidade de ciclo de renovação e vínculo de tarefa com venda quando necessário. Para ação automática, unicidade por origem, objeto, finalidade e ciclo ativo. Permitir novas tentativas de atendimento deliberadas sem confundir com reenvio da mesma requisição.
- Contratos sugeridos na evolução das APIs existentes. GET /api/leads com cursor, limite, ordenação e filtros permitidos retorna items, nextCursor e total autorizado. POST /api/leads/:id/transfer recebe destino, motivo e versão esperada. POST /api/quotes/:id/convert preserva id, retorna próxima ação e estado de comissão permitido. GET /api/sales/:id abre o detalhe. POST /api/renewals/followup aceita contexto de contrato ou de oportunidade com validação de consistência. Atualizar todos os consumidores ou versionar contratos durante a transição.
- Comandos críticos usam chave de operação e versão esperada. Repetição idêntica devolve resultado anterior. Mesma chave com conteúdo divergente exige revisão. Tratar estado desatualizado com conflito e nova leitura. Usar transação para negócio e eventos de auditoria. Para efeitos assíncronos, registrar trabalho durável antes de confirmar. Reaproveitar fila Meta existente.
- Paginar por ordem estável com ID de desempate. Proposta inicial de 25 itens por lista e 15 por coluna do funil. Validar índices com planos de execução em massa sintética. Medir p95 com 20 consultas simultâneas em ambiente registrado. Metas propostas de até 500 ms para listas usuais e 1,5 s para painel filtrado após aquecimento. Avaliar separadamente latência externa. Não são resultados medidos.
- Configurar limites de requisição, tempo e tamanho por tipo de trabalho. Registro de acesso sensível com ator, motivo, recurso, horário e resultado. Não incluir documentos, conteúdo do cofre, payload integral ou token na telemetria. Revisar retenção e base de tratamento com responsáveis por privacidade antes de processar dados reais.

## 7. Dicionário de gestão

| Indicador | Regra proposta | Data de referência |
|---|---|---|
| Entradas | Oportunidades distintas criadas. Reentregas técnicas não somam | Criação da oportunidade |
| Tempo de primeira ação | Primeira tentativa humana menos entrada. Mostrar mediana e p90, sem contato em coluna própria | Coorte de entrada e calendário definido |
| Atendimento efetivo | Leads com resposta ou conversa registrada divididos pelos elegíveis | Coorte de entrada com janela explícita |
| Conversão | Oportunidades com ao menos uma venda válida sobre oportunidades elegíveis da mesma coorte | Coorte de criação e data de corte. Venda direta em grupo separado |
| Produção comercial | Soma de sale_value de vendas válidas. Distinguir mensalidade de receita da corretora | Data da venda |
| Implantação | Contratos implantados sobre contratos elegíveis, com pendentes destacados | Coorte de venda e data efetiva de implantação |
| Saldo de comissão | Previsto vigente menos recebido aplicado com ajustes e reversões reconhecidos uma vez. Excedente aparece separado | Competência. Caixa usa data de recebimento |
| Reajustes | Ciclos contratuais a vencer e ciclos com retorno aberto | Vencimento do contrato, separado de intenção por mês |
| Custo por lead | Gasto imputado à campanha dividido pelos leads atribuídos | Mesmo intervalo e regra de atribuição |
| Retorno de mídia | Comissão líquida recebida atribuída menos gasto, dividido pelo gasto. Mostrar base e janela | Coorte atribuída e data de corte. Não é lucro total |

Denominador zero ou dado essencial ausente produz “indisponível”. Diferenciar vazio de zero. Cada indicador precisa de consulta reconciliável, explicação resumida e destino autorizado. Não mostrar lista nominal a quem só pode ver agregados. Montar amostra com 10 oportunidades, 2 ganhas e 1 venda direta. Conversão da coorte deve ser 20%, mesmo com 3 vendas válidas.

## 8. Liberação e responsabilidades

| Marco | Evidência exigida | Responsável sugerido |
|---|---|---|
| Primeira demonstração | Jornada inicial, comparação de perfis e capturas com dados sintéticos | Desenvolvimento e líder comercial |
| Carteiras e telas | Cobertura das regras de acesso, 18 achados revisados e telas verificadas por função | TI, consultor e gerência |
| Financeiro | Casos de parcial, bônus, ausência de grade, recálculo, cancelamento, estorno e reativação | Financeiro da Green |
| Homologação | Supabase real isolado, imagem Docker, Railway web e worker, teste Meta e restauração | TI com acesso autorizado |
| Migração | Relatório por tabela, competência e usuário. Sem diferenças não explicadas | TI e financeiro |
| Produção | Aprovação explícita, plano de reversão testado, contatos de suporte e horário de corte | Responsável da Green |

Antes da virada: garantir recuperação de banco e chaves, pausar gravações antigas, drenar fila, migrar delta, verificar contagens e centavos, habilitar um consumidor, validar callback e executar venda sintética controlada em ambiente apropriado. Se houver exposição entre carteiras, diferença financeira sem explicação, perda de eventos ou falha de login, interromper a liberação, preservar delta, restaurar caminho anterior e reconciliar. Nunca simplesmente apagar gravações novas. Não desligar a VPS por antecipação.

**Decisões ainda propostas** • visibilidade das comissões próprias e da equipe, obrigatórios de implantação, SLA e expediente, regras de distribuição, aprovação de estorno, acesso histórico após transferência, definição de bônus e metas de recuperação. Trabalhar com parâmetros conservadores em ambiente de teste e validar com as áreas antes de ativar. Sem estimar datas ou prometer disponibilidade antes da primeira execução reproduzível.

**Referências** • apps/api/src/access.ts, packages/domain/src/permissions.ts, supabase/migrations/0004_security.sql, docs/AUDITORIA.md, docs/DIFERENCAS.md, docs/DEPLOY.md e docs/MIGRACAO.md no ZIP. [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) para negação padrão e verificação por solicitação.
