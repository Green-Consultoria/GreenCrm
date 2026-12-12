# Retomada

Fase 2 · fatias C (cotações, venda, implantação) e D (grades e comissões) em construção (2026-12-12).

## Próxima ação
Interface web (apps/web): casca (login, menu, tema), componentes comuns e telas das fatias A–D; depois e2e.
Em seguida: E (importação), F (reajustes, pendências, anúncios, painel), G (cofre), H (Meta + worker).

## Feito
- Fundação: workspace pnpm, migrações SQL (schema privado, RLS, papéis), auth local/Supabase, permissões.
- Fatias A–D **somente no servidor**: cadastros, clientes, ficha, tarefas, funil, cotações, vendas, checklist,
  grades e comissões. J01, J02, J05, J06 e J07 cobertas na API (39/39 testes). Falta a interface de todas.
- Ainda sem interface web, worker, lint, build e e2e. `progresso/itens.json` ainda não preenchido (nada é
  marcado como validado antes de existir a tela).

## Ambiente encontrado
- Node 23.11.1, pnpm 10.15.0, git 2.46. Sem Docker, psql ou Supabase CLI.
- Banco de testes: PostgreSQL 17 real via pacote `embedded-postgres` (sem instalação no sistema).
- Supabase hospedado/Auth real e RLS no projeto Supabase: PENDENTES (sem acesso).

## Decisões reversíveis
1. Tabelas no schema privado `green` (sem prefixo `green_`), RLS ligado, sem acesso a anon/authenticated.
2. IDs de usuário inteiros em `green.profiles` (preserva owner_id/created_by do legado) + `auth_user_id` UUID.
3. Autenticação `supabase` (produção) ou `local` (desenvolvimento/testes, recusada com NODE_ENV=production).
4. Permissões aplicadas exatamente nos pontos onde o PHP as aplica (ver docs/DIFERENCAS.md).
5. Seeds rodam uma vez/idempotentes, sem o soft delete destrutivo do legado (ver divergência D-001).

## Divergências
Ver `docs/DIFERENCAS.md` (D-001 a D-010). D-001 é crítica para a migração; D-007 pede decisão do usuário.

## Bloqueios externos
Sem credenciais Supabase/Railway/Meta. Trabalhar localmente. Sem ambiente legado para comparação visual.

## Último comando e próximo
- Último: `npx vitest run` → 39/39; `npx tsc -p tsconfig.json` sem erros.
- Próximo: criar apps/web e rodar `pnpm typecheck` e `pnpm build`.

## Registro
- 2026-12-12: pacote extraído; `node preparar.mjs` (117 arquivos) e `node conferir.mjs` (0/224) OK; git local criado.
- 2026-12-12: commit 0839476 (fundação + fatia A). Início das fatias C e D.
- 2026-12-12: fatias C e D no servidor, testes J05–J07.
