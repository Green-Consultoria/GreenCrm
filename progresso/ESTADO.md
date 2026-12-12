# Retomada

Fases 2 e 3 entregues localmente (2026-12-12). `node conferir.mjs`: R 129/129, V 51/54, D 29/29, J 12/12.
Nada foi publicado e nenhum sistema externo foi acessado.

## Próxima ação
Depende do responsável: (1) V40–V42 (código morto no legado): dispensar ou acrescentar ao painel;
(2) decidir D-005, D-007, D-008, D-016, D-017; (3) janela de homologação (docs/DEPLOY.md e docs/MIGRACAO.md)
com Supabase, Railway, Meta, exportação real e acesso ao sistema antigo para comparar a aparência.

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
4. Permissões aplicadas exatamente onde o PHP aplica (docs/DIFERENCAS.md).
5. Seeds idempotentes, sem o soft delete destrutivo do legado (D-001).
6. Sem o painel do RISE, "/" abre o Green Dashboard.

## Divergências
`docs/DIFERENCAS.md` (D-001 a D-021). D-001 crítica para a migração; D-005, D-007, D-008, D-016 e D-017 pedem decisão do usuário.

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
