# Green CRM independente | Plano de execução para Claude Code

**Objetivo** · Quem atende um cliente deve conseguir começar no lead da Meta, fazer a cotação, registrar a venda e acompanhar as comissões no novo sistema sem reaprender o processo. Manter a identidade Green. Usar o padrão técnico dos projetos da Azime, com React e TypeScript. O produto será independente de Azime, Horizon, RISE, CodeIgniter, PHP e MySQL em execução.

**Referência** · [TiagoWFFrank/RiseCrm_Open](https://github.com/TiagoWFFrank/RiseCrm_Open/tree/6ee5cb95da2f12a9f55b11c174a3c4ac7e13227e/plugins), revisão 6ee5cb95da2f12a9f55b11c174a3c4ac7e13227e. O escopo contém 99 arquivos de Green_crm e 18 de Green_meta_leads. Os dois formam um único produto. Excluir outros plugins e funcionalidades gerais do RISE sem ligação com esses fluxos. Fixar esta revisão para evitar que alterações futuras mudem o projeto durante a execução.

## Como medir a entrega

| Inventário inicial | CRM | Meta | Total | Onde conferir |
|---|---:|---:|---:|---|
| Declarações de rota, incluindo aliases | 119 | 10 | 129 | guia/ROTAS.md |
| Arquivos de interface, incluindo parciais | 50 | 4 | 54 | guia/TELAS.md |
| Tabelas declaradas nos instaladores SQL | 26 | 3 | 29 | guia/DADOS.md |
| Jornadas integradas | | | 12 | J01 a J12 abaixo |

Esses números medem a cobertura do legado. Há formulários e partes de página entre as 54 views. Não criar 54 páginas ou 129 endpoints artificiais. Cada ID deve apontar para uma implementação verificável. Acompanhar separadamente rotas, interfaces, dados e jornadas. Se surgir uma dependência fora da lista, registrar em progresso/DEPENDENCIAS.md e atendê-la sem inflar a contagem inicial.

## 0 · Fixar a referência e provar o comportamento

- Conferir os arquivos com guia/fontes.txt. Ler os dois index.php, Config/Routes.php, os instaladores, seeds e os controles de acesso. Em cada fatia seguir rota → controller → helper/model → banco → view e scripts → retorno após salvar. Inspecionar instruções SQL montadas em PHP e os valores padrão de configurações.
- Montar uma ficha por interface em docs/paridade com rota, acesso, ordem visual, texto, colunas e máscaras, ações, campos, validações, defaults, condicionais, busca, ordenação, paginação, navegação, erros, efeitos e teste. Para cada contrato registrar payload e resultado inclusive falhas. O guia estático é um índice para localizar os trechos. Campos dinâmicos exigem leitura.
- Antes de reescrever cada regra criar exemplos sintéticos de entrada e resultado extraído da fonte. Quando houver ambiente legado local isolado, executar os mesmos casos nele. Sem esse ambiente, registrar como expectativa derivada do código. Não chamar a instalação em produção.
- Copiar o comportamento da navegação Green e seus submenus a partir dos index.php, inclusive entradas injetadas pela Meta. Usar menu lateral, conteúdo, tabelas, ficha e modais na mesma hierarquia. Trocar apenas a moldura que dependia do RISE. Conferir a folha de estilo do plugin e, se necessário, consultar assets/css/custom-style.css e assets/css/color/2D4E23.css da mesma revisão. Não importar scripts globais do RISE. Preservar pt-BR, textos, ícones, densidade, atalhos, filtros e estados. Sem telas, IA, integrações, marcas ou métricas novas.
- Para comprovar fidelidade usar Playwright em 1440×900 e 390×844, com datas e massa estáveis. Capturar formulário aberto, erro, lista preenchida e vazia, detalhe, permissão negada e resultado do salvamento. Comparar com referência nas mesmas dimensões quando disponível. Sem capturas legadas, registrar a revisão visual externa como pendente.

## 1 · Fundação técnica proposta

Usar workspace pnpm, Node LTS compatível, TypeScript estrito e lockfile. Fixar versões após conferir compatibilidade. Criar apps/web com React, Vite, React Router, TanStack Query e formulários tipados. Criar apps/api com Fastify, validação Zod e PostgreSQL via pg. Servir o build da SPA e /api pelo mesmo serviço web, preservando URLs de navegação e o webhook público. Criar apps/worker para a fila. Compartilhar packages/domain, packages/db e packages/contracts. Usar SQL versionado em supabase/migrations. Hospedar banco e Auth no Supabase. Não introduzir Redis ou outro serviço de fila sem necessidade demonstrada.

| Dependência anterior | Substituição verificável |
|---|---|
| Security_Controller, login_user, equipe e admin | Supabase Auth, perfis locais, vínculo entre ID antigo e UUID, associação ativa à equipe e permissões verificadas na API |
| Settings_model, hooks e menu | Configurações persistidas, navegação React e matriz de ações por perfil |
| ci_save, prefixTable, get_details, SQL MySQL | Repositórios parametrizados, transações, índices, filtros e exclusão lógica equivalentes |
| appTable, appForm, modal_anchor, URLs, flash e helpers | Componentes React reutilizáveis, retorno de foco, validação, recarga seletiva e mensagens equivalentes |
| Instaladores executados em requisição | Migrações explícitas e seeds idempotentes anteriores à execução |
| PhpSpreadsheet e encrypter | Leitor compatível com os três formatos, cofre novo e conversão controlada dos segredos legados |
| queue_worker.php | Processo Node independente com fila persistente no PostgreSQL |

Criar scripts de desenvolvimento, lint, typecheck, testes, e2e, build, migração, seed, start:web e start:worker. Documentar comandos exatos no README. Não usar servidor Vite em produção. Criar .env.example sem valores reais e confirmar que referencia, dumps, segredos e dados locais ficam fora do Git e do contexto Docker.

**Banco** · Reproduzir CREATE, ALTER, índices, seeds de cadastros e grades, inclusive green_crm_distribute_multiplier. Traduzir AUTO_INCREMENT para identity, enum para restrições equivalentes, tinyint booleano quando aplicável, ON UPDATE para lógica explícita. Conferir nulo versus vazio, soft delete, acentos, collation, LIKE, agrupamentos e mês de competência. Datas civis como date, instantes em UTC, exibição conforme configuração validada do legado. Usar numeric com escala de origem e aritmética decimal para dinheiro e taxas. IDs Meta como texto. Testar instalação limpa, repetição de seeds e restauração em banco descartável.

**Acesso** · Validar a sessão no servidor. Nunca confiar no perfil enviado pelo navegador. Habilitar RLS nas tabelas expostas e restringir grants. Para tabelas internas preferir schema privado e papéis mínimos separados para API e worker. Não confiar em RLS com conexão privilegiada. Não enviar chaves secretas ao cliente. Cobrir acesso direto por ID, sessão expirada, conta desativada e usuário sem vínculo. Preservar o padrão de green_can para equipe migrada, incluindo flag geral ausente liberada, negativa explícita bloqueada, admin e flags estritas. Novos perfis precisam de permissões explícitas materializadas. Mapear as exceções da Meta separadamente. Não conceder acesso global a qualquer usuário autenticado.

## 2 · Ordem de implementação

Entregar cada bloco integrado antes de avançar. Criar somente o suporte de dados necessário para desbloquear o próximo bloco. Caso encontre dependência circular, antecipar o contrato e concluir os dois lados antes de validar.

### A · Cadastros, clientes e ficha | R108–119 e R011–026

Implementar operadoras, planos e status com os mesmos filtros, vínculos, campos e flags. Portar as normalizações de green_helper.php para telefone, documento, e-mail, moeda, data, operadora e plano. Distinguir cliente, contato e oportunidade. Quando omitido gerar CLI-AAAA-000000 usando ano e ID do cliente. Validar PF, PJ e tipo não informado. Preservar edição, remoção lógica, pesquisa, temperatura, responsável e origem.

A ficha V02 deve manter, nesta ordem, Resumo, Dados do cliente, Contatos, Vidas, Necessidade / plano atual, Cotações, Vendas, Comissões, Histórico, Tarefas e Auditoria. Conectar cada aba ao respectivo domínio. Preservar contato principal, dados das vidas, interações e diferenças antes/depois sem registrar segredos. Concluir as abas dependentes assim que o domínio correspondente estiver pronto.

### B · Funil, tarefas e lembretes | R009–010 e R084–089

Reproduzir colunas e cartões por status. Ao arrastar para Vendido, bloquear, restaurar a coluna e oferecer a conversão em venda existente. Perdido exige motivo. Conferir flags e nomes normalizados. Mudança aceita grava histórico. Erro de rede também restaura o cartão. Integrar tarefas da ficha e gerais com responsável, prazo, status, conclusão e exclusão conforme os controllers.

### C · Cotações, venda e implantação | R045–056, R027–029 e R034–044

Criar cotação e opções, comparar, selecionar, marcar como enviada, aceitar e converter a opção selecionada. Conferir o que cada método persiste e o que apenas pré-preenche. Marcar como enviada não autoriza criar um serviço de envio. Incluir venda direta, busca de cliente e lead por GET/POST, conversão a partir do lead, cancelamento, prévia, recálculo e checklist de implantação. Confirmar os dados herdados em cada entrada. Testar duplo clique, transação interrompida e sincronização de ficha, funil e histórico.

### D · Grades, comissões e financeiro | R067–083 e R057–066

Implementar grade, vigência, duplicação de versão, inativação, regras e modelos de parcelas. Buscar versão ativa pela data de venda. Reproduzir find_matching_rule na ordem operadora + plano, operadora + produto, operadora por ID e nome textual por correspondência parcial. Dentro de cada tentativa prevalece o menor ID ativo e não excluído. O parâmetro de vidas aparece na assinatura e não filtra essa consulta na revisão analisada. Não introduzir filtro por conta própria.

Testar no_grade, no_version, no_rule e ok. Venda sem regra compatível continua registrada. Congelar versão usada, registrar regra na auditoria e validar multiplicador explícito ou soma das parcelas. Conferir vencimentos a partir da data da venda, inclusive o comportamento PHP de fim de mês. Uma taxa 0,125 sobre R$ 1.000,00 gera R$ 125,00. Testar arredondamento no meio centavo. Portar geração, baixa parcial, recebimento, ajuste, cancelamento e estorno. Recálculo exige permissão estrita e preservação de recebidas. Conferir separadamente cada soma SQL, pois a inclusão de Divergente varia por consulta.

### E · Importação de vendidos | R030–033

Aceitar XLSX, XLS e CSV separado por ponto e vírgula. Na planilha selecionar a primeira aba de quatro dígitos ou, na ausência, a ativa. Remover cabeçalho, ignorar vazias, preservar número original. A até J correspondem a cliente, documento, data de venda, operadora, plano, valor, implantação, fidelidade, comissão total e bônus. K até AH formam doze pares de taxa e valor mensal. AI contém o total legado. Reproduzir normalização, avisos, bloqueios e cálculo do relatório. Conferir porcentagens, datas Excel, acentos, decimais e valores legados. Não executar macros. Limitar arquivo, linhas e expansão em memória.

Separar prévia e confirmação. Validar o lote e seu proprietário no servidor. Impedir que uma repetição acidental da mesma confirmação duplique vendas. Conferir regras de reimportação de arquivo distinto contra o PHP. Exibir relatório por linha com totais conciliados.

### F · Reajustes, pendências, publicidade e painel | R004–008, R097–107 e R001–003

Reproduzir filtros de reajuste e criação de follow-up. Portar cada verificação de dados pendentes para clientes, leads, vendas e comissões com o mesmo destino de correção. Conferir campanhas, conjuntos, anúncios e ROI por venda no controller e modelos. Separar identificadores externos de IDs internos. Testar gasto zero e vínculos ausentes. Reproduzir Dashboard com filtros de data, consultor, origem, operadora, status e temperatura, cartões, blocos de gestão, recentes e pendências. Validar os totais por consulta e a navegação de cada ação.

### G · Cofre | R090–096

Separar ver, administrar e revelar. Revelar e registrar cópia exigem permissão estrita. Não retornar senha em listagem. Usar criptografia autenticada no servidor, chave versionada separada do banco, nonce único e respostas de revelação sem cache. Testar edição sem troca da senha, erro de chave e acesso negado. O legado emprega get_encrypter e base64. Não presumir compatibilidade. Preparar migração isolada com chave e configuração originais, sem texto claro gravado em disco ou logs. Se faltarem chaves, preservar os dados cifrados e indicar pendência de migração ou redefinição autorizada.

### H · Leads Meta Ads | R120–129

Preservar GET e POST /green_meta_leads/webhook fora do fallback da SPA. GET verifica modo e token e devolve challenge como texto. POST limita o corpo a 2.097.152 bytes e valida X-Hub-Signature-256 com HMAC SHA-256 nos bytes originais e comparação em tempo constante. Reproduzir validação de página, objeto, campo leadgen e IDs. Conferir 400, 403, 413, 500 e 503 nos respectivos caminhos do controller. Eventos válidos aceitos retornam 200 EVENT_RECEIVED após persistência. Eventos ignorados devem seguir o PHP. Não chamar Graph durante a recepção.

- Fila green_meta_webhook_events com unicidade por leadgen_id e metadados mínimos. Reservar atomicamente com transação curta e FOR UPDATE SKIP LOCKED, liberar a conexão durante a chamada Graph e finalizar apenas a reserva vigente. Usar inicialmente um worker de até 10 eventos por minuto. Recuperar travas vencidas após 10 minutos. Oitava falha leva a failed. Esperas anteriores em segundos de 60, 300, 900, 3600, 10800, 21600 e 43200.
- Reutilizar o processamento para sincronização manual, webhook e reprocessamento. Portar field_map, notas, origem Facebook, status, atribuição e rastreabilidade. Conferir registro bruto por facebook_lead_id, cliente por telefone normalizado e depois e-mail, oportunidade por origem e source_lead_id. Simular duas entradas concorrentes, queda após escrita e reentrega. Preservar contadores de execução e registro de erros sem segredos.
- Listagem, modal, sincronização, reprocessamento e configurações devem refletir as permissões de equipe, sync e admin. Conferir IDs de formulários e período padrão de 30 dias. Mostrar presença dos tokens sem expor valores. Usar Graph simulada nos testes locais. A versão v27.0 é o padrão encontrado no plugin e precisa ser conferida antes da homologação.

## 3 · Jornadas obrigatórias de aceite

| ID | Exercício com dados sintéticos | Resultado exigido |
|---|---|---|
| J01 | Entrar como admin, equipe, usuário negado e conta inativa | Menu, acesso direto e API coerentes com as flags. Revogar sessão bloqueia a próxima operação protegida. |
| J02 | Cadastrar PF e PJ, editar contatos e vidas, abrir as 11 abas | Código, vínculos, histórico e auditoria persistem após recarregar. |
| J03 | Mover cartão para Perdido sem motivo, depois com motivo e tentar Vendido direto | Duas tentativas inválidas restauradas. Histórico da válida sem duplicação. |
| J04 | Criar tarefa na ficha e follow-up em Reajustes, concluir e filtrar | Mesmos IDs, responsável, datas e estados na lista e na ficha. |
| J05 | Comparar duas opções, selecionar a segunda, aceitar e converter | Venda reflete a opção correta. Testar também venda direta e checklist após recarga. |
| J06 | Duplicar versão e vender antes e depois da vigência, com empate e sem regra | Versão e parcelas corretas, venda anterior preservada e venda sem regra identificada. |
| J07 | Baixar parcialmente, receber, recalcular, ajustar, estornar e cancelar | Parcelas recebidas protegidas. Resumos fecham com as consultas do legado. |
| J08 | Importar três formatos, erro de linha, planilha com duas abas anuais e repetir confirmação | Prévia sem vendas, relatório conciliado e nenhuma duplicação de confirmação. |
| J09 | Corrigir pendência, vincular anúncio e filtrar dashboard e ROI | Pendência resolvida e valores reproduzíveis, inclusive sem gasto. |
| J10 | Criar, editar, revelar, copiar e negar acesso ao cofre | Nenhum segredo em lista, auditoria ou logs. Provar leitura após rotação com dados artificiais. |
| J11 | Challenge, assinatura inválida, payload grande, evento duplicado, falha Graph, trava expirada e reprocessamento | Status HTTP, tentativas, fila e deduplicação corretos. Um lead vinculado visível na ficha. |
| J12 | Restaurar base sintética do zero e executar Meta → ficha → cotação → venda → comissão → painel | Contagens, vínculos e centavos conciliados. Reiniciar web e worker sem perda. Ensaiar rollback. |

## 4 · Dados existentes e corte

1. Separar o importador comercial de Excel da migração única do banco. Criar adaptador de leitura de exportação MySQL autorizada e um gerador de massa sintética no mesmo formato. Não exigir dados reais para concluir o ensaio local.
2. Inventariar prefixo real, versão, colunas adicionadas em execução, anexos se existirem, configurações, equipe e flags. Montar mapa de usuários sem copiar hashes de senha para Auth. Prever vinculação ou redefinição. Manter IDs de negócio quando possível e registrar toda tradução. Importar dependências antes dos vínculos. Preservar excluídos, auditoria, versões e origem Meta. Tratar filas em processamento explicitamente.
3. Gerar relatório por tabela com lidos, gravados, ignorados, inconsistentes e órfãos. Conferir somas por competência, estado, campanha e consultor. Ajustar sequências. Executar duas vezes em ambiente isolado e provar idempotência. Bloquear corte diante de diferença financeira, vínculo perdido, duplicidade ou credencial irrecuperável sem decisão registrada.
4. Para a futura janela autorizada, registrar backup e ensaio de restauração, congelar escritas, drenar a fila antiga, aplicar delta final, comparar totais e ativar um único consumidor. Conferir callback Meta com evento de teste e acompanhar a fila. Manter o legado disponível em leitura. Em falha, suspender gravações novas, preservar eventos e delta, reconciliar mudanças, voltar callback e consumidor anteriores e validar a retomada. Nunca descartar leads recebidos durante a troca.

## 5 · Supabase e Railway

Preparar ambientes separados para desenvolvimento, homologação e produção. Usar Supabase local quando disponível. Se faltar Docker, executar os testes independentes e registrar os testes de banco ou Auth ainda sem execução. Não substituir prova de banco real por mock aprovado.

| Serviço | Responsabilidade | Verificação |
|---|---|---|
| Green Web | API Node e arquivos compilados React. Escutar em 0.0.0.0 e PORT. HTTPS público em homologação | GET /health com status 200 quando pronto, teste de rota profunda e webhook |
| Green Worker | Mesmo código de domínio, processo contínuo independente sem domínio público | Heartbeat, fila pendente, idade do evento mais antigo, erros e retomada depois de SIGTERM |
| Supabase | PostgreSQL e Auth, migrações versionadas aplicadas uma única vez por release | RLS, privilégios, pool, backup e ensaio de restauração |

Preparar Dockerfile ou configuração de build reproduzível, comandos de início distintos e rotina de migração separada dos dois processos. Configurar conexões TLS e orçamento de pool conjunto. Incluir exemplo de variáveis por processo. Apenas URL Supabase e chave publicável podem ficar no bundle cliente. Credenciais de banco, chave do cofre, META_APP_SECRET, META_WEBHOOK_VERIFY_TOKEN e META_PAGE_ACCESS_TOKEN são de servidor. Configurar META_PAGE_ID e META_GRAPH_API_VERSION. Dar ao worker somente o necessário. Se o sincronismo manual usar a Graph na API, documentar também essa necessidade. Redigir logs com IDs, códigos e tempos, sem corpo de lead, documento, telefone, segredo ou token.

Entregar docs/DEPLOY.md com criação dos serviços, variáveis sem valores, comandos, healthcheck, migração, teste de formulário e reversão. Documentar passos externos para domínio, app Meta, assinatura Page/leadgen, acesso da página e credenciais. Não alterar a integração em uso durante o desenvolvimento.

## 6 · Critério de encerramento

Em clone limpo, demonstrar instalação com lockfile, migrações, seeds, testes de unidade, integração PostgreSQL, políticas, Playwright, typecheck, lint, build e inicialização dos dois serviços. Executar node conferir.mjs --final além dos testes. A contagem lê evidências declaradas e não julga o conteúdo. Revisar os arquivos e resultados. Não validar telas vazias, ações sem efeito, dados fixos, testes ignorados ou sucesso simulado.

Entregar README, código, SQL, scripts, testes, mapa de paridade, diferenças conhecidas, instruções de homologação e relatório de execução. Distinguir equivalência confirmada, inferida do PHP e pendente de acesso. Homologação visual, transferência de dados reais, publicação e virada dependem de ambiente e autorização próprios.

## Referências técnicas

- [Código Green CRM](https://github.com/TiagoWFFrank/RiseCrm_Open/tree/6ee5cb95da2f12a9f55b11c174a3c4ac7e13227e/plugins/Green_crm) e [Green Meta Leads](https://github.com/TiagoWFFrank/RiseCrm_Open/tree/6ee5cb95da2f12a9f55b11c174a3c4ac7e13227e/plugins/Green_meta_leads)
- [Supabase · Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)
- [Railway · Healthchecks](https://docs.railway.com/deployments/healthchecks)
- [Claude Code · execução por objetivo](https://code.claude.com/docs/en/goal) e [espera por cota](https://code.claude.com/docs/en/interactive-mode#wait-for-a-usage-limit-to-reset)
