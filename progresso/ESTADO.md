# Retomada

Fase 2 · fatias A–E entregues com interface (2026-12-12).

## Próxima ação
F: reajustes (R004–R006), pendências (R007–R008), anúncios e ROI (R097–R107), painel (R001–R003, com o botão
"Importar vendidos" do legado), J04 (tarefas + follow-up a partir de reajustes) e J09. Ler antes os controllers,
modelos e views Green, Green_renewals, Green_data_quality e Green_ads.
Depois: G (cofre; J10), H (Meta + worker; J11), migração MySQL com dados sintéticos (J12), Dockerfile/README/DEPLOY,
e por último progresso/itens.json.

## Feito
- Fundação: workspace pnpm, migrações SQL (schema privado, RLS, papéis), auth local/Supabase, permissões.
- Fatias A–D completas (API + interface): leads, ficha com 11 abas, funil, tarefas, cotações, vendas,
  checklist, grades, comissões, configurações. Build, lint e typecheck limpos.
- Fatia E: importação XLSX/XLS/CSV (R030–R033): prévia sem gravação, confirmação única, relatório (migração 0005).
- Testes: `npx vitest run` 48/48; `npx playwright test` 18/18 (1440×900 e 390×844): J01, J02, J03, J05, J06/J07, J08 (tela);
  lint, typecheck e build limpos.
- `node scripts/build.mjs` + fumaça do pacote (migrate, seed, create-user, api) OK.
- Ainda sem: worker, telas E–H, Dockerfile, .env.example, README. `progresso/itens.json` não preenchido
  (preencher com evidência por rota exercitada nos testes; nada marcado sem prova).

## Ambiente
- Node 23.11.1, pnpm 10.15.0, git 2.46. Sem Docker, psql ou Supabase CLI. PostgreSQL 17 via `embedded-postgres`.
- Playwright: Chromium v1259 instalado em 2026-12-12 (`npx playwright install chromium`).
- Dev local: `pnpm dev` (banco em .pgdata, imprime a senha do admin na primeira vez).

## Decisões reversíveis
1. Tabelas no schema privado `green` (sem prefixo `green_`), RLS ligado, sem acesso a anon/authenticated.
2. IDs de usuário inteiros em `green.profiles` (preserva owner_id/created_by) + `auth_user_id` UUID.
3. Autenticação `supabase` (produção) ou `local` (dev/teste, recusada com NODE_ENV=production).
4. Permissões aplicadas exatamente onde o PHP aplica (docs/DIFERENCAS.md).
5. Seeds idempotentes, sem o soft delete destrutivo do legado (D-001).

## Divergências
`docs/DIFERENCAS.md` (D-001 a D-013). D-001 crítica para a migração; D-005, D-007 e D-008 pedem decisão do usuário.

## Bloqueios externos
Sem credenciais Supabase/Railway/Meta. Sem ambiente legado para comparação visual.

## Registro
- 2026-12-12: pacote extraído; preparar/conferir OK (0/224); git local.
- 2026-12-12: commits 0839476 (fundação + A), d09db49 (C/D API), a8e502b (interface A–D + e2e).
- Correções achadas pelos testes de tela: sessão revogada não voltava ao login; botão de menu visível no desktop.
- 2026-12-12: fatia E validada (servidor e tela).
