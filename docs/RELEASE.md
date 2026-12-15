# Release: o que bloqueia uma versão

Escrito para quem revisa e publica. Cada portão é um comando que roda igual no CI e na máquina de quem publica, e cada um
falha de verdade quando o que ele guarda é quebrado (as provas estão em [evolucao/G43.md](evolucao/G43.md)).

## Os portões
| Portão | O que bloqueia | Comando | Como aprovar uma mudança de propósito |
|---|---|---|---|
| `permissoes` | Rota nova sem regra; regra de acesso mudada; consultor, gerente, financeiro ou marketing vendo o que não devem; papel do banco com privilégio a mais; dado sensível fora do perfil | `pnpm release:portao permissoes` | Corrija o código. Mudança de matriz de acesso é decisão da Green: atualize `ROTAS.csv`/`access.ts` e o teste da matriz no mesmo commit e registre em [AUDITORIA.md](AUDITORIA.md) |
| `financeiro` | Qualquer centavo diferente na sequência fixa de grade, venda, baixa, excedente, ajuste, bônus, cancelamento, estorno e fechamento mensal; cálculo, baixa, agenda e fechamento | `pnpm release:portao financeiro <ref>` | Mudança de regra monetária exige **autorização de negócio**: `pnpm ouro:atualizar`, revisar o diff de `tests/ouro/financeiro.json` e acrescentar em `tests/ouro/autorizacoes.json` `{hash, autorizado_por, motivo}` para o conteúdo novo (o hash sai na mensagem de falha) |
| `migracao` | Migração já publicada alterada ou removida; número repetido, fora de ordem ou com buraco; apagar ou renomear coluna, tabela ou função, mudar tipo, tornar coluna obrigatória, esvaziar tabela; `begin/commit`; `create index concurrently`; atualização com dados que perde ou muda dado; esquema diferente do de um banco novo; falha no meio que deixa meia migração | `pnpm release:portao migracao <ref>` | Mudança incompatível só com a linha `-- release: incompativel-aprovada: <motivo com 10+ caracteres>` na própria migração; a revisão a vê e o aviso aparece no CI |
| `contratos` | Rota removida; campo removido ou com tipo trocado; campo que passou a faltar; resposta com outra situação; permissão de uma rota afrouxada, apertada ou trocada; rota pública nova | `pnpm release:portao contratos <ref>` | `pnpm contrato:atualizar` regrava `tests/contratos/api.json`; cada quebra em relação à versão publicada precisa de `{id, motivo}` em `tests/contratos/aprovacoes.json` (o `id` sai na mensagem de falha). Acréscimo de rota ou campo passa sem aprovação |
| `recuperacao` | Backup que não restaura igual, cofre ilegível com a chave certa, restauração que aceita arquivo adulterado | `pnpm release:portao recuperacao` | Corrija o código; não há exceção |
| `imagem` | Etapa final do Dockerfile com root, `RUN`, segredo ou cópia do contexto; `.dockerignore` que deixa passar referência, dados ou `.env`; web e worker sem comando próprio | `pnpm release:portao imagem` | Corrija o código |

`<ref>` é a **versão publicada** contra a qual se compara (no CI, `scripts/base-ref.ts`: a branch de destino do pull request;
no push para `main`, o commit anterior; em outra branch, `origin/main`). Sem a referência no clone o portão **falha**: comparar
com nada não é aprovar. Tudo de uma vez: `pnpm release:conferir <ref>`.

Fora dos portões, o CI roda `qualidade` (lint, tipos, build), `testes` (toda a suíte), `jornadas` (navegador, em 4 partes) e
`imagem` (construção real, com Docker).

## Antes de publicar (nesta ordem)
1. `pnpm release:conferir <ref da versão publicada>` sem falhas.
2. `pnpm ensaio:producao`: monta o projeto só com os arquivos do Git, instala e constrói como o provedor, migra, sobe web e
   worker como processos separados e confere de fora (inclui: web cai e o worker segue; worker cai e o `/health` do web segue).
3. `pnpm ensaio:imagem`, onde houver Docker (o job `imagem` do CI): constrói a imagem, migra pelo próprio contêiner, prova a falha
   controlada de uma migração quebrada e a independência dos contêineres de web e worker.
4. Em homologação: backup, `pnpm db:migrate`, `pnpm deploy:check` com os logins reais, depois os dois serviços ([DEPLOY.md](DEPLOY.md)).
5. Reversão: a versão anterior do código volta com o banco novo, porque as migrações só acrescentam (o portão `migracao` é o que
   garante isso). Se uma migração incompatível foi aprovada, a reversão do código **não** basta: restaure o backup anterior
   ([RECUPERACAO.md](RECUPERACAO.md)).

## Ao publicar uma versão
- Suba `BASE` em `tests/integration/g43-migracao.test.ts` para a última migração publicada (o teste de atualização parte dela).
- O contrato e os valores da versão publicada passam a ser os arquivos dela no Git; nada mais a atualizar.

## O que o CI não faz sozinho (decisões de quem administra o repositório)
- **Tornar os jobs obrigatórios.** No GitHub: Settings → Branches → regra para `main` → *Require status checks* com os jobs
  `qualidade`, `portao-permissoes`, `portao-financeiro`, `portao-migracao`, `portao-contratos`, `portao-recuperacao`, `testes`,
  `jornadas` e `imagem`. Sem isso o CI avisa e não impede o merge. Não há repositório remoto configurado neste ambiente, então
  isto **não foi feito nem provado**.
- **Quem pode aprovar.** Proponho um CODEOWNERS para `tests/contratos/aprovacoes.json`, `tests/ouro/` e `supabase/migrations/`
  com as pessoas responsáveis (negócio, no caso de `tests/ouro/`), exigindo a revisão delas. Quem são é decisão da Green.
- **A primeira execução no CI.** Os arquivos de workflow não puderam ser executados aqui (sem GitHub Actions nem Docker): o que
  foi provado é cada comando, localmente, e a lógica de escolha da versão publicada (`scripts/base-ref.ts`).

## Limitações
- O contrato guarda a regra de acesso das 147 rotas e a forma da resposta de 70 delas: 60 leituras exercitadas pelo
  administrador com dados sintéticos, 10 respostas de escrita usadas no cenário (as 3 leituras públicas estão entre as 60).
  As outras 77 (em geral escritas) têm o acesso protegido aqui e o comportamento nos testes de cada jornada, não a forma da resposta.
- O valor fixo cobre uma sequência representativa, não todas as combinações de grade; os testes de cada regra continuam sendo a
  prova de cada caso.
- A atualização com dados parte do estado da última versão publicada com um conjunto pequeno de linhas (equipe, pessoa, cliente,
  oportunidade, venda, parcela e auditoria). Não substitui o ensaio de migração em cópia protegida (G46).
