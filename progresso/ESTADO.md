# Retomada

Fase 2 · fatias A–H entregues com interface (2026-12-12). Fase 3 (migração e entrega) em andamento.

## Próxima ação
.env.example, Dockerfile, .dockerignore, README e docs/DEPLOY.md. Por último progresso/itens.json.

## Feito
- Fundação: workspace pnpm, migrações SQL (schema privado, RLS, papéis), auth local/Supabase, permissões.
- Fatias A–D completas (API + interface): leads, ficha com 11 abas, funil, tarefas, cotações, vendas,
  checklist, grades, comissões, configurações. Build, lint e typecheck limpos.
- Fatia E: importação XLSX/XLS/CSV (R030–R033): prévia sem gravação, confirmação única, relatório (migração 0005).
- Fatia F: painel (R001–R003), reajustes (R004–R006), dados pendentes (R007–R008), anúncios e ROI (R097–R107).
- Fatia G: cofre (R090–R096), AES-256-GCM, rotação por CLI.
- Fatia H: Meta Lead Ads (R120–R129): webhook HMAC, fila no PostgreSQL, apps/worker, lista/detalhe/configurações.
- J12: importador de mysqldump (`legacy:import`), massa sintética (`legacy:sample`), `admin:link`, docs/MIGRACAO.md.
- Testes: `npx vitest run` 92/92; `npx playwright test` 30/30 (J01–J11 nas duas larguras); lint, typecheck e build limpos.
- `node scripts/build.mjs` + fumaça do pacote (migrate, seed, create-user, api) OK.
- Ainda sem: Dockerfile, .env.example, README, DEPLOY. `progresso/itens.json` não preenchido
  (preencher com evidência por rota exercitada nos testes; nada marcado sem prova).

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
`docs/DIFERENCAS.md` (D-001 a D-020). D-001 crítica para a migração; D-005, D-007, D-008, D-016 e D-017 pedem decisão do usuário.

## Bloqueios externos
Sem credenciais Supabase/Railway/Meta. Sem ambiente legado para comparação visual.

## Registro
- 2026-12-12: pacote extraído; preparar/conferir OK (0/224); git local.
- 2026-12-12: commits 0839476 (fundação + A), d09db49 (C/D API), a8e502b (interface A–D + e2e).
- Correções achadas pelos testes de tela: sessão revogada não voltava ao login; botão de menu visível no desktop.
- 2026-12-12: fatia E validada (servidor e tela).
- 2026-12-12: fatia F validada (servidor e tela).
- 2026-12-12: fatia G validada (servidor e tela).
- 2026-12-12: fatia H validada (vitest j11 15/15 com Graph simulada; Playwright j11 nas duas larguras). Sem teste contra a Meta real.
- 2026-12-12: J12 validada com dados sintéticos (13 testes + ensaio pelos comandos de dist/).
