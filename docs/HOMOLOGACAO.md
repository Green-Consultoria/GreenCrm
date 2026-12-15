# Homologação e virada: roteiros G44 a G49

Escrito para quem vai executar (TI, responsável da Green, consultores e financeiro do piloto). **Nada aqui foi executado
em ambiente externo.** O que existe é o que se prepara sem autorização: scripts ensaiados contra bancos e APIs descartáveis,
roteiros com o comando de cada passo, a evidência a coletar e o critério de aceite. Os itens G44 a G49 continuam
`bloqueado` em `Green_Proxima_Fase/andamento.json` até haver ambiente, contas e autorização.

## Regras de todo roteiro
1. **Ambiente isolado e dados artificiais.** Projeto Supabase e serviços Railway próprios de homologação; nenhum cliente, e-mail
   ou telefone reais; nada da produção compartilhado (banco, chaves, token da Meta, callback).
2. **Quem executa escreve o resultado.** Cada passo termina em *evidência*: comando, saída (sem segredo e sem dado de pessoa),
   data, responsável. Modelo na seção 5. Sem evidência, o passo não conta.
3. **Parou, registre.** Falha crítica (vazamento entre perfis, valor financeiro divergente, evento perdido ou duplicado) interrompe
   o roteiro, abre o item e o roteiro é **repetido do começo** depois da correção.
4. **Segredos fora do papel.** Tokens, chaves e senhas vêm do ambiente ou do cofre de segredos de quem opera; nunca da linha
   de comando, de captura de tela ou de documento.
5. Os scripts abaixo recusam endereço listado em `GREEN_PRODUCAO_HOSTS` (separe por vírgula): defina a variável com o domínio e o
   banco de produção antes de rodar qualquer coisa, para que um engano não escreva lá.

## 1. O que bloqueia o quê
| ID | Bloqueia a **homologação** (precisa de) | Bloqueia a **produção** (além da homologação) | Já preparado aqui |
|---|---|---|---|
| G44 Ambiente isolado | Projeto Supabase e dois serviços Railway de teste, domínio, quem tem acesso aos painéis; Docker/GitHub para o CI | Revisar o G44 sem pendência; decisão de quem opera o ambiente; monitor externo contratado | [DEPLOY.md](DEPLOY.md), `pnpm deploy:check`, `pnpm homologacao:cenario`, `pnpm homologacao:acesso`, `pnpm ensaio:producao`, `pnpm ensaio:imagem` |
| G45 Meta de teste | App e página de teste da Meta, token de página de teste, formulário de teste; G44 pronto | Confirmar com a TI que o callback de produção segue intocado; troca do callback só na janela do G48 | `pnpm meta:evento` (reenvio assinado, com travas), teste local do mesmo caminho |
| G46 Ensaio de migração | **Cópia protegida e autorizada** da base antiga, `LEGACY_ENCRYPTION_KEY`, quem responde por dado duvidoso | Relatório sem órfão inexplicado, sem diferença de centavos e sem ampliação de acesso, aceito por TI e financeiro | `pnpm legacy:sample`, `pnpm legacy:import --ensaio`, [MIGRACAO.md](MIGRACAO.md), `pnpm ensaio:recuperacao` |
| G47 Piloto assistido | G44 a G46 aprovados; participantes (consultor, gerente, financeiro, marketing, TI) e horário | Nenhuma falha crítica aberta; roteiro repetido depois de cada correção; treinamento por perfil | Roteiros por perfil (seção 4), contas de teste (seção 2), `pnpm homologacao:acesso` |
| G48 Corte e retorno | Backup restaurável provado (G42) e ensaio de retorno ao legado; aprovação de quem decide a virada | **Autorização escrita para a virada**, janela, comunicação, pessoa de plantão | `docs/RECUPERACAO.md`, `pnpm release:conferir`, roteiro (seção 4) |
| G49 Acompanhamento | Corte feito | Dono de suporte, de incidente e de plantão nomeados; prazo de retenção do legado | Painel de fila (G40), `/health/worker`, roteiro de revisões (seção 4) |

## 2. Contas de teste (cenário artificial)
`pnpm homologacao:cenario --confirmo-homologacao` (com `MIGRATION_DATABASE_URL` do banco de **homologação**) grava, em banco sem
cliente, oportunidade nem venda, o mesmo cenário dos testes, e imprime a conta a criar no Supabase Auth e o `pnpm admin:link`
de cada uma. Recusa banco com dado, banco com pessoas e endereço de produção. As senhas locais do cenário são aleatórias e
descartadas: o login é o do Supabase.

| Conta | Papel | Para provar |
|---|---|---|
| ana, caio | consultores da equipe Norte | Cada um só vê o que é seu; um não abre o registro do outro |
| lia | gerente da equipe Norte | Vê os dois; transfere; não vê a equipe Sul |
| duda, edu, bruno | equipe Sul | Isolamento entre equipes |
| bia | financeiro | Vê vendas e comissões de todos, sem a carteira de leads |
| mara | marketing | Campanhas e fila da Meta sem nomes e contatos |
| igor | implantação | Só os contratos designados |
| admin | administrador | Acessos, revogação, auditoria |
| semalcance, dani | sem alcance, desativada | Não veem registros; a desativada não entra |

## 3. Roteiros

### G44 · Ambiente isolado
**Executa:** TI, com o administrador. **Precisa de:** projeto Supabase e Railway de homologação, domínio, o certificado da CA.
1. Criar o ambiente seguindo [DEPLOY.md](DEPLOY.md) seções 1 e 3 (cadastro público desativado; um login do banco por processo; web e worker na
   mesma imagem com comandos próprios; `DATABASE_POOL_MAX` 8 e 2).
2. `pnpm db:migrate` e `pnpm homologacao:cenario --confirmo-homologacao` com a credencial do dono (na máquina do operador).
3. Criar as contas da seção 2 no Supabase Auth e ligar cada uma (`pnpm admin:link --email … --auth-user-id <uuid>`).
4. `pnpm deploy:check` com as variáveis do web e `WORKER_DATABASE_URL`: **zero falha**; guarde a saída.
5. Obter os tokens de Ana, Caio, Lia, Bia e Mara pelo login real (cada um entra pela tela e o token é lido do navegador, só para o teste)
   e rodar, **com os tokens em variáveis de ambiente**:
   `TOKEN_ANA=… TOKEN_CAIO=… TOKEN_GERENTE=… TOKEN_FINANCEIRO=… TOKEN_MARKETING=… pnpm homologacao:acesso --url https://<homologação>`
6. **Revogação:** guardar o token de Duda, o administrador usa «Encerrar sessões» dela, e `TOKEN_REVOGADO=<token guardado> …` deve
   dar 401 ou 403 (a prova do script) e a tela dela voltar ao login.
7. **Expiração:** reduzir a validade do token no projeto de homologação, esperar vencer e confirmar que a tela pede novo login.
8. **Worker após reinício:** reiniciar os dois serviços; `curl https://<domínio>/health` e `/health/worker` voltam a 200; enviar o
   evento do G45 antes e depois e ver os dois processados.
9. Limites e falhas ([DEPLOY.md](DEPLOY.md) seção 4, itens 11 e 12): 429 com a mensagem, 503 com `Retry-After`, sem endereço do banco nos logs.

**Evidência:** saída do `deploy:check`; saída do `homologacao:acesso` (sem PENDENTE); capturas de login, expiração e revogação sem dado
de pessoa; logs do Railway sem token nem URL do banco. **Aceite do plano:** login real, expiração, revogação, acesso cruzado negado e
worker após reinício demonstrados com contas de teste.

### G45 · Meta de teste
**Executa:** TI, com quem administra o app da Meta. **Precisa de:** app e página **de teste**, token de página de teste, formulário de teste.
**Antes de tudo:** anote o callback atual de **produção** (print e URL) para comparar no fim; este roteiro não o altera.
1. [DEPLOY.md](DEPLOY.md) seção 5 (callback do app de **teste** na homologação, assinatura do campo `leadgen`, IDs dos formulários).
2. Desafio do webhook: `curl "https://<homologação>/green_meta_leads/webhook?hub.mode=subscribe&hub.verify_token=<token de teste>&hub.challenge=123"` responde `123`.
3. Gerar **uma** entrega pela ferramenta de teste de Lead Ads; anotar a hora do envio e o `leadgen_id`.
4. Conferir na tela da Meta (fila) e na ficha: um lead. Medir o tempo do envio até a ficha (a latência também sai no painel da fila).
5. **Repetição:** `META_APP_SECRET=<segredo do app de teste> pnpm meta:evento --url https://<homologação>/green_meta_leads/webhook --page-id <id> --leadgen-id <o mesmo> --repeticoes 2 --confirmo-homologacao`
   (reenvia o mesmo evento, assinado; o script recusa produção). Conferir: **continua um lead só**, e a fila mostra o evento como concluído uma vez.
6. Rastreabilidade: do `leadgen_id` à ficha, passando pelo evento da fila e pelo registro bruto (sem expor o corpo na evidência).
7. Confirmar, com a TI, que o callback de produção é o mesmo do início (print igual).

**Evidência:** hora do envio e da ficha (tempo medido), saída do `meta:evento`, contagem de leads antes e depois, print do callback de produção
antes e depois. **Aceite do plano:** uma entrega e uma repetição geram exatamente um lead; callback de produção intocado.

### G46 · Ensaio de migração
**Executa:** TI com o financeiro. **Precisa de:** a cópia protegida e **autorizada** da base antiga (nunca a base viva), a chave do sistema antigo,
um banco de homologação vazio. Antes de tocar na cópia real, repita o ensaio com dados sintéticos: `pnpm legacy:sample` e `pnpm legacy:import --ensaio`.
1. Seguir [MIGRACAO.md](MIGRACAO.md): exportar, `pnpm legacy:import --arquivo … --ensaio --relatorio ensaio.json`, ler o relatório, registrar as decisões
   (`decisoes.json`) e carregar.
2. Validar **prefixos de tabela, fuso** (comparar a hora de um registro nas duas telas), **permissões** (ninguém ganha acesso que não tinha), **códigos**, **relações** e **cofre**
   (a senha de um item conhecido revela igual; item sem chave fica preservado e aparece no relatório).
3. **Repetir a carga** e reconciliar: IDs iguais, nada duplicado, centavos iguais (vendas, comissões, investimento, leads).
4. Dados duvidosos ficam no relatório com **um responsável nomeado** e uma data.
5. Fazer o ensaio de restauração do banco carregado ([RECUPERACAO.md](RECUPERACAO.md) seção 3).

**Evidência:** relatório do ensaio e da carga repetida (por tabela, competência e usuário), soma de centavos lado a lado, lista de dados duvidosos com
responsável. **Aceite do plano:** sem órfão inexplicado, sem diferença de centavos, sem ampliação de acesso.

### G47 · Piloto assistido
**Executa:** cada pessoa do seu papel, com a TI observando. **Precisa de:** G44 a G46 aprovados e dados da homologação (artificiais ou da carga
do G46, conforme a decisão de privacidade).

| Papel | Roteiro | Responsável | Resultado |
|---|---|---|---|
| Consultor | Cadastrar lead, registrar contato e tarefa, cotar, aceitar, converter em venda, conferir o checklist de implantação, marcar renovação | | |
| Gerente | Ver a fila sem dono, redistribuir uma oportunidade com motivo, ver o painel e o fechamento da equipe, **não** ver a outra equipe | | |
| Financeiro | Gerar a agenda de comissões, dar baixa total e parcial, receber a mais, estornar, cancelar a venda e ler o impacto, conferir o fechamento do mês com o extrato da operadora | | |
| Marketing | Comparar gasto declarado e resultado do CRM, validar a atribuição por campanha, conjunto e anúncio, **sem** nomes e contatos | | |
| TI | Revogar uma sessão, trocar um acesso, ler a auditoria, rodar `pnpm deploy:check` e `pnpm homologacao:acesso`, derrubar e religar o worker | | |

**Evidência:** a tabela acima preenchida (responsável, data, resultado, link da evidência), mais a lista de falhas com gravidade. **Aceite do plano:** nenhuma falha
crítica aberta; o roteiro é **repetido** depois de cada correção.

### G48 · Corte e retorno
**Executa:** TI e o responsável da virada. **Precisa de:** backup restaurável provado, ensaio de retorno, **aprovação escrita** para a virada.
1. Janela e comunicação combinadas; pessoa de plantão definida.
2. Backup do novo e do legado; restauração do backup provada numa cópia ([RECUPERACAO.md](RECUPERACAO.md)).
3. Congelar escrita no legado; **drenar a fila** (nenhum evento pendente); registrar a posição (último evento e última transação).
4. Carregar o delta (carga repetida do G46 só com o que mudou) e conferir contagens e centavos.
5. Trocar **um consumidor por vez** (primeiro o web de leitura, depois o worker, por último o callback da Meta), conferindo a cada troca: `pnpm deploy:check`, `/health`, `/health/worker`, um lead novo e uma baixa sintéticos.
6. **Ensaio de retorno** (feito antes, no ambiente de homologação): devolver o callback e o consumidor ao legado preservando o delta; conferir **evento a evento e transação a transação**, nada perdido nem duplicado.
7. Só com a aprovação escrita a virada acontece; senão, o retorno.

**Evidência:** posição da fila antes e depois, contagens e centavos, registro de cada troca, resultado do ensaio de retorno. **Aceite do plano:** retorno ensaiado com preservação do delta; nada perdido ou duplicado.

### G49 · Acompanhamento
**Executa:** TI e o dono de suporte. **Precisa de:** corte feito, dono de suporte, incidente e plantão nomeados, prazo de retenção do legado.
1. Revisões em **2 h, 24 h, 72 h e 1 semana** após o corte: erros do web e do worker, fila (painel da Meta e `/health/worker`), `pnpm deploy:check`, reconciliação de leads e valores com o legado em leitura.
2. Classificar cada falha (crítica, alta, média, baixa), com dono e prazo; falha crítica reabre o roteiro correspondente.
3. Treinamento por perfil (consultor, gerente, financeiro, marketing, TI) com os roteiros do G47 como material.
4. O legado segue em **leitura** até o aceite e o prazo de retenção definidos.

**Evidência:** ata de cada revisão, lista de falhas com classificação e dono, lista de treinados por perfil. **Aceite do plano:** falhas classificadas e acompanhadas; legado em leitura até o aceite.

## 4. Decisões que só a Green toma (e destravam estes roteiros)
- Quem opera Supabase e Railway, e quem paga; o domínio de homologação.
- Autorização para a cópia protegida da base antiga (G46) e quem responde pelos dados duvidosos.
- Se o piloto (G47) usa dados artificiais ou os da carga, à luz das decisões de privacidade em [PRIVACIDADE.md](PRIVACIDADE.md).
- Quem aprova a virada, a janela, o plantão e o prazo de retenção do legado.

## 5. Modelo de registro de evidência
| Campo | Conteúdo |
|---|---|
| ID e passo | Ex.: G44 passo 6 |
| Ambiente | homologação (nome do projeto), versão do código (`git rev-parse --short HEAD`) |
| Quem e quando | pessoa, data e hora |
| Comando ou ação | exatamente o que foi feito (sem segredo) |
| Resultado | saída ou captura, sem dado de pessoa e sem token |
| Esperado × obtido | e se passou, falhou ou ficou pendente |
| Falha aberta | número, gravidade, dono |

## 6. O que foi ensaiado aqui (e o que não foi)
Ensaiado em máquina local, com bancos e APIs descartáveis: `homologacao:cenario` (só em banco vazio, com confirmação, recusa produção), `homologacao:acesso` (isolamento,
revogação e as acusações de isolamento quebrado), `meta:evento` (uma entrega e uma repetição, um evento só; recusa produção, http e caminho errado), `ensaio:recuperacao`,
`ensaio:producao`, `release:conferir`. Testes: `g44-homologacao`, `g45-evento-teste`. **Não ensaiado:** qualquer coisa contra Supabase, Railway ou Meta reais; o fluxo de CI no GitHub;
a imagem Docker. Nenhum dos seis itens (G44 a G49) está validado.
