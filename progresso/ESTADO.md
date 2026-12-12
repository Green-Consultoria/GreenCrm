# Retomada

Fase 1 · fundação técnica em construção (2026-12-12).

## Próxima ação
Criar workspace pnpm (apps/api, apps/web, apps/worker, packages/domain|db|contracts), migrações SQL,
autenticação/permissões e a fatia A (cadastros, clientes e ficha).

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

## Divergências já identificadas
- D-001 (crítica para migração): Green_Leads/Kanban/Tasks/etc. chamam green_crm_install_or_update() a cada
  requisição; seeds.sql faz `deleted=1` em operadoras com id fora de 1..6 e origens fora de 1..7.
  Na base real, operadoras cadastradas pelo usuário podem estar marcadas como excluídas indevidamente.

## Bloqueios externos
Sem credenciais Supabase/Railway/Meta. Trabalhar localmente. Sem ambiente legado para comparação visual.

## Registro
- 2026-12-12: pacote extraído; `node preparar.mjs` (117 arquivos) e `node conferir.mjs` (0/224) OK; git local criado.
