# Retomada

## Menu na base e preparação da Meta (2026-12-30, em curso)

Login em produção confirmado pelo usuário (DATABASE_CA colado no Railway). Pedido novo: tirar o botão "Menu" que abre a
folha lateral; todos os itens no dock da base, em modo só ícones e modo expandido com nomes (botão para alternar,
lembrado); vidro ("liquid glass") no dock e no topo; fundo de curvas de nível melhorado. Depois: preparar a conexão
com os leads do Facebook.
Feito: `Dock` (apps/web/src/shell.tsx) com todos os grupos, nav "Menu principal", botão "Mostrar nomes" (aria-pressed,
guardado em localStorage `green-menu-nomes` só na tela larga; até 700 px vale até a próxima página), balão com o nome
no modo ícones, `--dock-h` reservando o espaço embaixo. `MenuSheet` e o botão "Abrir menu" removidos. `.green-glass` e
brilhos `.green-aurora` (parados, sem filter: blur) em theme.css; contour.tsx com dois morros, traço em degradê e
pausa com janela aberta (com brilho animado e blur o e2e do desktop estourava 60 s). Meta: `pnpm meta:conferir`
(scripts/meta-conferir.ts, só leitura) + tests/unit/meta-conferir.test.ts; roteiro em docs/ATIVACAO-PRODUCAO.md §3;
linha `META_APP_ID=` vazia em `.env.green-web`.
Provas: typecheck e lint limpos; meta-conferir 5/5; e2e j15/j18/j20/reg-responsivo claro 20 ok + 2 desktop por tempo
na rodada paralela (isolados passam: 3,8 s e 52 s); repetida a rodada clara completa: 23 ok, 1 pulado (9,8 min);
reg-responsivo escuro 4/4.
2027-01-01: usuário informou App ID 2390482904823654, Page ID 780375078496146 e formulários 2522142454869526,705714405358912;
IDs gravados em `.env.green-web` e `.env.green-worker`. App aparece "Não publicado" na Meta. Produção (leitura): /health 200,
webhook 503 "not configured", /health/worker 503 `worker_never_started`.
App Secret gravado em `.env.green-web`. Ele passou por chats: o usuário decidiu usá-lo na fase de testes; **redefinir antes do definitivo**.
App do gestor de tráfego é outro e não deve ser tocado.
Usuário do sistema `green-crm` criado; token da página 780375078496146 (não vence) gravado nos dois envs; `meta:conferir` sem falhas.
**Há duas páginas "Green Consultoria":** 780375078496146 (formulários 2522142454869526 e 705714405358912, 0 leads) e 826099060583427
(formulário 3306306312882818 "[Z] [Form Saúde Atualizado] - 26/05/26", 308 leads; mais três com 0). O CRM aceita uma página só.
Decisão do usuário: puxar tudo, de todas as páginas e formulários. Feito (D-084): `META_PAGE_ID` com várias páginas,
token do usuário do sistema trocado pelo de cada página (`withPage`), Form IDs vazio = todos os formulários, recorte por
`filtering`, janela padrão 90 dias, `meta:conferir` por página. Envs locais com as duas páginas e o token do `green-crm`.
Os 308 leads disponíveis vão de 2026-10-04 a 2027-01-01, sem ad_id/campanha; cópia em `.tmp/meta-copia/` (dados pessoais, fora do Git).
Provas (IDs R120–R129): vitest completo em 2 metades, 655 ok, 2 pulados e 1 contrato desatualizado (`page_count`), atualizado e
repetido ok; e2e j11/j12/j21/paridade/reg-responsivo 27/27 desktop e 27/27 celular; tipos, lint e build ok; `meta:conferir` real sem falhas.
Usuário decidiu: os 308 entram todos no fluxo normal, e lead novo entra na hora. D-085: o worker verifica a fila a cada 3 s (antes, 60 s);
vitest completo 657 ok e 2 pulados, tipos e lint ok. Conta de anúncios ainda não atribuída ao `green-crm` (me/adaccounts vazio).
**Próxima ação:** autorização do push; variáveis e worker no Railway; webhook e assinatura das duas páginas; sincronizar com 90 dias;
o que tiver expirado na Meta entra pela cópia de `.tmp/meta-copia/`.

## Pendências do Cloud: login em produção (2026-12-30, resolvido no painel pelo usuário)

Lista em `progresso/PENDENCIAS_CLOUD.md`. Diagnóstico do "Entrar não faz nada" em crm.greenconsultoria.com.br:
1. Railway web → banco: a conexão direta é só IPv6 (`ENETUNREACH`). O Codex trocou o `DATABASE_URL` do web para o pool
   de sessões `aws-2-us-east-1.pooler.supabase.com:5432` (usuário `green_web.<ref>`), mas não definiu `DATABASE_CA`: o TLS
   falha. Localmente funciona porque o Windows tem `NODE_EXTRA_CA_CERTS` apontando para o `prod-ca-2021.crt` do Supabase.
   Ensaio nas condições do Railway (pool, `DATABASE_CA` em uma linha, sem `NODE_EXTRA_CA_CERTS`): `pnpm deploy:check` sem
   falhas, web e worker. Falta o usuário colar `DATABASE_CA` no web e no worker (e o URL do pool no worker).
2. Perfil 1 (admin) apontava para a conta Auth apagada `7b3d7f63-…`; religado em 2026-12-30 à conta atual `04450cf0-…`
   (UPDATE condicionado ao valor antigo, 1 linha). Desfazer: trocar os UUIDs.
3. Tela: quando o Supabase aceita a senha e o `/me` falha, a mensagem não aparece (Login copia o erro só ao montar).
   `ENETUNREACH` e erros de certificado viram 500 "Erro interno." em vez de 503 claro (é o "erro interno" da tela de reset).
Feito localmente: bf985af (login e 503 de rede/TLS) e 2295d61 (símbolo da Green, docs/marca/). Roteiro dos painéis em
docs/ATIVACAO-PRODUCAO.md. Token de verificação da Meta gerado em `.env.green-web`.
Provas: vitest completo 649 aprovados e 2 pulados (63 arquivos); g41-operacao 18/18; J01 14/14 (os casos novos falham
com o código antigo); reg-responsivo 4/4 claro e 4/4 escuro; lint e typecheck limpos; deploy:check em condições do Railway sem falhas.
Produção (leitura): /health 503, webhook 503 "not configured", /health/worker 503.
**Próxima ação:** o usuário aplica as seções 1 e 2 de ATIVACAO-PRODUCAO.md. Depois: `curl /health`, login e troca de senha.
Meta depende dos dados da seção 3. Não testado: a tela de nova senha contra o Supabase real (o e2e roda em modo local).

## Preparação Supabase e execução do sistema (2026-12-21)

O servidor MCP global `supabase` foi adicionado e autenticado via OAuth. `codex mcp list` confirma o servidor habilitado. O OAuth concedeu ao Codex leitura e gravação em todos os projetos atuais e futuros de Green Consultoria, escopo que o usuário aprovou. As skills Supabase e Postgres Best Practices estão instaladas em `.agents/skills/`.

No projeto `hmmnyksysgjihjqceoty`, as 21 migrações locais foram aplicadas e os 21 checksums conferem. Os logins `green_web` e `green_queue` foram criados com senhas aleatórias, mantidas em `.env.green-web` e `.env.green-worker` (ignorados pelo Git). Ambos conectaram via TLS com o fuso e `search_path` esperados. Catálogos não financeiros semeados: 13 status, 8 origens, 6 operadoras e 13 planos. Regras e valores de comissão ficaram vazios por dependerem de aceite de negócio.

A conta `tiagowilly2003@gmail.com` foi confirmada no Supabase Auth e vinculada ao perfil ativo de administradora do CRM. O `pnpm deploy:check` passou em TLS, privilégios mínimos, migrações, RLS das tabelas do CRM, isolamento de `anon`/`authenticated`, cofre, consistência, JWKS e disponibilidade do administrador. A integração Meta ainda não está ativa. As variáveis foram reservadas nos envs locais ignorados: Web (`META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`, `META_PAGE_ID`, `META_PAGE_ACCESS_TOKEN`, `META_GRAPH_API_VERSION`) e Worker (`META_PAGE_ID`, `META_PAGE_ACCESS_TOKEN`, `META_GRAPH_API_VERSION`). Os valores reais pertencem aos ambientes privados dos serviços Railway conforme `docs/DEPLOY.md`, não ao banco Supabase. A versão `v27.0` segue pendente de confirmação na Meta. A instância local em `http://localhost:3001` foi iniciada em modo Supabase; `/api/config` confirmou o projeto e a página inicial respondeu 200. O primeiro login pela tela ainda precisa ser confirmado pelo usuário; nenhuma senha de Auth foi registrada nos arquivos locais.

O schema `green` tem RLS em todas as tabelas e os papéis `anon` e `authenticated` não têm USAGE nem SELECT. O MCP sinalizou RLS desligado somente em `green_migrations.applied`; a tabela está em schema privado e sem acesso público. Não apliquei a recomendação, pois RLS sem política bloquearia as leituras dos papéis de runtime. O advisor também listou `public.rls_auto_enable()` como SECURITY DEFINER; a inspeção confirmou que é o event trigger `ensure_rls`, com `search_path=pg_catalog`.

**Próxima ação:** o usuário deve abrir `http://localhost:3001` e entrar com a conta Auth já criada. A instância anterior em `localhost:5173` segue em modo local. Se o Supabase informar credenciais inválidas, redefinir a senha em Supabase → Authentication → Users. Nenhum deploy/publicação foi executado.

**Arquivos tocados:** `progresso/ESTADO.md`; instalação local em `.agents/skills/` e `skills-lock.json`; envs locais ignorados pelo Git.

## Fase 3 (2026-12-14): plano de produto em Green_Proxima_Fase/
Estados por item: Green_Proxima_Fase/andamento.json. Evidências: docs/evolucao/. A migração (224 itens) segue
como regressão.

### Passo 3 da execução (G09–G12): feito localmente
- Código em e6a2fc5. Matriz de rotas (119 autenticadas, 5 públicas), F02, F14, F16, abas de acessos.
- Validados: G09, G10, G11. Em revisão: G12 (falta homologar no Supabase). Ver docs/evolucao/G09.md, G10.md, G12.md.
- Último comando: clone limpo em 64782a4, vitest 309 aprovados e 1 pulado, navegador 84, lint e typecheck certos.

### Primeira entrega (G01–G08 e parte de G13, G15, G17): feita localmente
- Código em f57cb4f. Commits: cae2113, 6b158aa, c165153, 2173705, 36cdbef, 0b1231b, bde29f5, f57cb4f.
- Último comando: clone limpo em f57cb4f, vitest 289 aprovados e 1 pulado; lint, typecheck e build certos.
  Navegador em bde29f5: 80 aprovados. node conferir.mjs: R 129/129, V 51/54, D 29/29, J 12/12.
- Validados: G01, G03, G06, G07, G08, G11. Em revisão: G04, G05. Em curso: G02, G09, G10, G13, G15, G17.
- Falha atual: nenhuma conhecida.

### Passo 4 da execução (G13–G19 e G39): feito localmente, com o que falta abaixo
- Commits: 83d6beb (G14, G15), 98cf22e (G16), 5e4effc (G18), 564d822 (G13, G19), cd0f4ac e 4103031 (G39),
  d5f268e (G17). Migração nova: 0009 (só índices; exige a extensão pg_trgm).
- Último comando (d5f268e): vitest 337 aprovados; navegador 105 aprovados e 1 pulado (zoom no celular); lint e
  typecheck certos.
- Volume (scripts/medir-volume.ts): em 20 mil leads tudo dentro da meta; em 100 mil, reajustes e dados
  pendentes do administrador ficam acima (docs/evolucao/G39.md).
- G02 feito (docs/evolucao/G02.md, G02-rotas.md, 328 capturas em 4 larguras) e correções visuais do G19
  (cartões no celular, ações presas à direita, indicadores, contraste). Em revisão: G13 e G19 (sua revisão
  estética; Safari e aparelho real). O `pnpm dev` aberto antes destas mudanças precisa ser reiniciado para
  aplicar 0006–0009.

## Próxima ação

G22 e G23 em revisão (migração 0012; docs/evolucao/G22.md e G23.md). Unidade e integração: 367 aprovados.
Navegador: 113 aprovados e 1 pulado.

G24 a G31 em revisão (docs/evolucao/G24.md a G31.md; migrações 0013 a 0017). F07, F09 e F11 fechados na entrega local;
F12 e F13 tratados no G31.

Em curso: passo 6 (G32 a G38). Mudança monetária ou migração de saldos depende de autorização de negócio.
G32 a G37 em revisão (docs/evolucao/G32.md a G37.md; migrações 0018 a 0020), sem mudar cálculo de comissão;
unidade e integração 466/466; navegador (J09, J32, paridade, telas) verde.
Padrão visual do novo front (Green CRM.html, pedido do usuário em 2026-12-15): aplicado ao sistema todo, em revisão
(docs/evolucao/PADRAO-VISUAL.md, D-079): fonte local, claro e escuro, fundo de curvas de nível, topo com busca Ctrl K,
atalhos no rodapé, menu completo em folha lateral e janelas em folha. Sem mudança de regra, dado ou permissão.
Arquivos: apps/web/src/{theme.css,shell.tsx,contour.tsx,logo.tsx,theme-mode.ts,theme-button.tsx,app.tsx,main.tsx,ui.tsx,
session.tsx}, apps/web/public/{tema.js,fonts/}, apps/web/index.html; testes j15, j20, reg-responsivo (E2E_SCHEME=dark).
G38 (fechamento mensal) em revisão, sem migração (docs/evolucao/G38.md, D-080): serviço packages/db/src/services/closing.ts,
rotas GET /api/closing, /closing/sales e /closing/occurrences, página /green_crm/closing (menu Financeiro), testes
tests/integration/g38-fechamento.test.ts (21) e tests/e2e/j33-fechamento.spec.ts. Prova: vitest g38 + matriz de rotas 30/30;
navegador J33 4/4; reg-responsivo 4/4 em claro e 4/4 em escuro (inclui as telas novas). O aceite do financeiro (validar
totais de amostra real) depende de dados de homologação e continua pendente.
G40 (fila e resiliência) em revisão, sem migração (docs/evolucao/G40.md, D-081): packages/db/src/services/queue-health.ts,
GET /health/worker (público, para monitor externo), aviso na tela da Meta, WORKER_STALE_SECONDS e QUEUE_STALE_SECONDS.
Prova: tests/integration/g40-fila.test.ts (15, com o processo real do worker parado e religado), j11-meta e matriz de rotas
57/57; navegador J34 e J11 8/8. Pendente em homologação: monitor externo apontado para /health/worker.
G41 (operação segura) em revisão, uma migração (0021, auditoria só de acréscimo) (docs/evolucao/G41.md, D-082):
limites de ritmo e de lote (429), timeouts do banco e da Graph com mensagem compreensível (503), logs sem dado de pessoa,
auditoria de anúncios, operadoras, planos, etapas e configuração da Meta, `pnpm deploy:check` revalida o acesso mínimo.
Arquivos: apps/api/src/{app,config,server,preflight,database-errors}.ts, apps/api/src/routes/{meta,catalog}.ts,
apps/worker/src/main.ts, packages/db/src/{db,meta-graph}.ts, packages/db/src/services/{ads,catalog,meta}.ts,
supabase/migrations/0021_operacao_segura.sql. Prova: vitest completo 528/528 (g41-papeis-banco 11, g41-operacao 17);
navegador J35 6/6. Pendente em homologação: deploy:check com logins reais; 429 e 503 no ambiente real.
G41 commitado em f5dd35d. G42 (privacidade e recuperação) em revisão, sem migração (docs/evolucao/G42.md, D-083):
inventário de dados com finalidade e retenção (packages/db/src/privacy-inventory.ts; docs/PRIVACIDADE.md gerado por
`pnpm privacidade`), vidas e observações restritas ao Financeiro e à Implantação sem permissão (sales.ts, implantation.ts,
audit.ts `withoutFields`), ensaio de backup, restauração e rotação de chave em base sintética (tests/support/recuperacao.ts,
scripts/ensaio-recuperacao.ts, `pnpm ensaio:recuperacao`, docs/RECUPERACAO.md). Prova: vitest completo 564/564 (g42-privacidade
20, g42-inventario 6, g42-recuperacao 8); navegador J05, J27, J12 e paridade 48/48; ensaio 17 OK; lint e typecheck limpos.
Pendente com o responsável por privacidade: base de tratamento, prazos, pedidos de titulares, contato do cliente para o
financeiro, prazo dos backups. Pendente em homologação: restauração do backup do Supabase e rotação de VAULT_KEYS em cópia.
G42 commitado em cca23d3. G43 (qualidade de release) em revisão, sem migração e sem mudança para as pessoas (docs/evolucao/G43.md,
docs/RELEASE.md): guarda de migração (packages/db/src/migration-guard.ts, `pnpm migracoes:compat`), contrato da API antigo x novo
(tests/contratos/), valores financeiros fixos com autorização de negócio (tests/ouro/), inspeção da imagem, portões nomeados
(`pnpm release:portao <nome> <ref>`, `pnpm release:conferir <ref>`) e CI por portão (.github/workflows/ci.yml).
Prova: seis portões OK contra HEAD; seis quebras deliberadas barradas (e revertidas); ensaio:producao 25 OK, com web e worker
independentes; vitest completo 632 aprovados e 2 pulados por desenho (só rodam nos portões, com a referência). Parte 1 commitada
em 143b701. Não há Docker nesta máquina: a imagem nunca foi construída (`pnpm ensaio:imagem` sai com 3 sem Docker) e os jobs do
CI nunca rodaram; tornar os jobs obrigatórios e definir quem aprova quebra são itens de homologação.
G43 commitado em a367915. Roteiros G44–G49 preparados (docs/HOMOLOGACAO.md): o que bloqueia homologação e produção por ID, contas
de teste, passos com comando, evidência e aceite; scripts ensaiados localmente: `pnpm homologacao:cenario` e `pnpm homologacao:acesso`
(tests/integration/g44-homologacao.test.ts, 7) e `pnpm meta:evento` (g45-evento-teste, 6). G44–G49 seguem `bloqueado` (ambiente,
contas e autorização) e nenhum foi validado. G50–G53 não foram iniciados.
Fechamento (2026-12-15): vitest completo 648 aprovados e 2 pulados por desenho (63 arquivos); navegador completo em 4 partes, 156 testes,
155 aprovados e 1 pulado por desenho (zoom do J18 só no desktop); o J01 foi atualizado para o menu com «Fechamento mensal» (G38);
node conferir.mjs: R 129/129, V 51/54, D 29/29, J 12/12, "3 itens sem comprovação"; lint e typecheck limpos. README e DEMONSTRACAO atualizados.
Próxima ação: nenhuma local. O que resta depende de decisão da Green e de ambientes (docs/AUDITORIA.md, docs/PRIVACIDADE.md, docs/HOMOLOGACAO.md).

## Decisões reversíveis da fase 3
1. Alcance por domínio (carteira, vendas, financeiro): nenhum, próprios, equipes gerenciadas, todos. Cargo,
   pessoa, exceção; sem configuração é nenhum; administrador é tudo salvo alcance explícito.
2. Fila sem responsável: alcance de equipe + gerência vigente + permissão de transferir.
3. Deduplicação de cliente só dentro do que a pessoa enxerga.
4. Sem alcance de carteira, a venda sai sem observações comerciais.
5. Usuário novo sem cargo, pela tela, começa com "próprios" em carteira e vendas (visível no formulário).
6. "Excel" de todas as listas paginadas passa pelo servidor, exige permissão de exportar, vai até 10 mil linhas e
   fica registrado (só os nomes dos filtros). Cadastros pequenos continuam no navegador.
7. Excluída continua respondendo "não encontrada"; o histórico é pedido explícito de quem vê a auditoria.
8. Tarefa desvinculada de oportunidade excluída vira tarefa geral do mesmo responsável.
9. Copiar e revelar senha continuam numa permissão só.
10. A tela inicial é "Meu dia" (como na prévia); o painel continua no menu.
11. Listas sem `pagina` devolvem 25 (máximo 100). O funil mostra 15 por coluna, até 300 sob demanda.
12. Só o nome ignora acento na busca; código e e-mail ignoram caixa; telefone e documento, só dígitos.
13. Colunas e itens por página ficam salvos por usuário no navegador; filtro e busca não são salvos.

## Bloqueios
G44–G49 precisam de ambientes e decisões; G50–G53 não foram iniciados. Nada foi publicado.

---
## Histórico da fase 2

Fases 2 e 3 entregues localmente (2026-12-12). `node conferir.mjs`: R 129/129, V 51/54, D 29/29, J 12/12.
Nada foi publicado e nenhum sistema externo foi acessado.

## Próxima ação
Encerramento da etapa 2: rodada final (lint, typecheck, testes, build, telas, ensaio, evidências, clone limpo) e
relatório. Depois disso, só o que depende de infraestrutura externa (docs/DEPLOY.md) e das decisões listadas em
docs/AUDITORIA.md.

Feito na etapa 2 (nada publicado, nenhum ambiente de produção tocado):
- Itens 1 a 6 aprovados: V40–V42 dispensadas; D-017, D-007, D-008, D-016, D-005/D-021 corrigidos.
- Auditoria técnica: achados A1–A17 em docs/AUDITORIA.md, testes em tests/integration/reg-*.test.ts e
  tests/e2e/reg-responsivo.spec.ts.
- Publicação: migração 0007 (saúde confere a versão do banco), pnpm deploy:check, pnpm ensaio:producao,
  docs/DEPLOY.md revisado. Sem railway.json: o Railway descontinuou o formato (fim em 2027-01-01).

Desenho (reversível):
- Parcela estornada não conta; cancelada conta só o que entrou (previsto = recebido). Uma regra única em
  commission-sql.ts usada por comissões, painel, ROI e ficha.
- Recálculo concilia no lugar por (tipo, parcela): recebida/divergente/estornada intocadas; parcial guarda o
  pagamento e passa a esperar o novo valor; aberta é atualizada; sobra é cancelada; ajuste manual não é tocado.
- Cancelar/estornar venda cancela parcelas com saldo e vencimento de hoje em diante; vencidas ficam para conferência.
- Senha privada: dono e autorizados; nem administrador. Só o dono muda dono, visibilidade e autorizados.
- Cargos em green.access_roles; profiles.permissions vira exceção por pessoa. Rotas com mapa único que nega o
  que não estiver listado.
Cuidado: há um `pnpm dev` do usuário no ar (portas 3000, 5173, 54329). Não encerrar. Ele roda o código de antes:
reiniciar para aplicar as migrações 0006 e 0007.

## Feito
- Fundação: workspace pnpm, migrações SQL (schema privado, RLS, papéis), auth local/Supabase, permissões.
- Fatias A–D completas (API + interface): leads, ficha com 11 abas, funil, tarefas, cotações, vendas,
  checklist, grades, comissões, configurações. Build, lint e typecheck limpos.
- Fatia E: importação XLSX/XLS/CSV (R030–R033): prévia sem gravação, confirmação única, relatório (migração 0005).
- Fatia F: painel (R001–R003), reajustes (R004–R006), dados pendentes (R007–R008), anúncios e ROI (R097–R107).
- Fatia G: cofre (R090–R096), AES-256-GCM, rotação por CLI.
- Fatia H: Meta Lead Ads (R120–R129): webhook HMAC, fila no PostgreSQL, apps/worker, lista/detalhe/configurações.
- J12: importador de mysqldump (`legacy:import`), massa sintética (`legacy:sample`), `admin:link`, docs/MIGRACAO.md.
- Entrega: Dockerfile, .env.example, README, docs/DEPLOY.md, TLS com CA própria.
- Conferência tela a tela: tela "Usuários e permissões" (V43/V53, faltava), relatório de importação em endereço
  próprio, responsável pré-preenchido em tarefa nova, detalhes do comparador de cotações e dicas de botões.
- Evidências: `npm run evidencias` roda tudo, registra as chamadas de cada caso e refaz progresso/itens.json
  (mapa em scripts/evidencias-mapa.mjs; só marca se o caso passou e a chamada foi observada).

## Ambiente
- Node 23.11.1, pnpm 10.15.0, git 2.46. Sem Docker, psql ou Supabase CLI. PostgreSQL 17 via `embedded-postgres`.
- Playwright: Chromium v1259 instalado em 2026-12-12 (`npx playwright install chromium`).
- Dev local: `pnpm dev` (banco em .pgdata, imprime a senha do admin na primeira vez).

## Premissas da migração a conferir no ambiente real
Colunas de users/roles/settings do RISE, cifra do CodeIgniter 4 e fuso das datas (docs/MIGRACAO.md).

## Decisões reversíveis
1. Tabelas no schema privado `green` (sem prefixo `green_`), RLS ligado, sem acesso a anon/authenticated.
2. IDs de usuário inteiros em `green.profiles` (preserva owner_id/created_by) + `auth_user_id` UUID.
3. Autenticação `supabase` (produção) ou `local` (dev/teste, recusada com NODE_ENV=production).
4. Todas as permissões bloqueiam, na API (apps/api/src/access.ts) e na tela; cargo + exceções por pessoa (D-005, D-021).
5. Seeds idempotentes, sem o soft delete destrutivo do legado (D-001).
6. Sem o painel do RISE, "/" abre o Green Dashboard.
7. Validação nos serviços e no banco, sem contratos Zod compartilhados; pacote vazio removido.
8. Sem arquivo de configuração do Railway; ajustes pelo painel.

## Divergências
`docs/DIFERENCAS.md` (D-001 a D-031). D-001 crítica para a migração. D-005, D-007, D-008, D-016 e D-017 foram decididas e corrigidas.

## Bloqueios externos
Sem credenciais Supabase/Railway/Meta. Sem ambiente legado para comparação visual. Sem Docker: a imagem não foi
construída. Login pelo Supabase Auth não exercitado. Migração só ensaiada com massa sintética.

## Registro
- 2026-12-12: pacote extraído; preparar/conferir OK (0/224); git local.
- 2026-12-12: commits 0839476 (fundação + A), d09db49 (C/D API), a8e502b (interface A–D + e2e).
- Correções achadas pelos testes de tela: sessão revogada não voltava ao login; botão de menu visível no desktop.
- 2026-12-12: fatia E validada (servidor e tela).
- 2026-12-12: fatia F validada (servidor e tela).
- 2026-12-12: fatia G validada (servidor e tela).
- 2026-12-12: fatia H validada (vitest j11 15/15 com Graph simulada; Playwright j11 nas duas larguras). Sem teste contra a Meta real.
- 2026-12-12: J12 validada com dados sintéticos (13 testes + ensaio pelos comandos de dist/).
- 2026-12-12: paridade de conteúdo no navegador (17 casos × 2 larguras), usuários, J04/J09/J10 completadas; 221/224.
