# Retomada

Fases 2 e 3 entregues localmente (2026-12-12). `node conferir.mjs`: R 129/129, V 51/54, D 29/29, J 12/12.
Nada foi publicado e nenhum sistema externo foi acessado.

## Próxima ação
Etapa 2, aprovada pelo responsável em 2026-12-12 (nada de publicar ou tocar em produção):
1. V40–V42: dispensadas por decisão de escopo (não contam como implementadas).
2. D-017: senha privada só para o dono e pessoas autorizadas.
3. D-007: recálculo sem duplicar, preservando recebidas e parciais, idempotente.
4. D-008: cancelar venda cancela parcelas futuras pendentes, sem estorno automático.
5. D-016: filtros e indicadores do painel e do ROI conciliáveis com os registros.
6. D-005/D-021: todas as permissões valendo no backend e na interface; perfis por cargo com exceção por pessoa.
Depois: auditoria técnica completa, teste de regressão por correção, preparo Supabase/Railway e relatório.

Feito: itens 1 a 6 (commits 9f74f46, a1fd976, 55bc521, 2666bf3): typecheck, lint, build, vitest 160/160, Playwright 66/66.
Em curso: AUDITORIA técnica, na ordem: fila Meta e worker; autenticação/segurança; banco e migrações; regras
financeiras; criação/edição/exclusão e erros; responsividade; simulado/incompleto; Supabase/Railway. Cada achado
corrigido ganha teste em tests/integration/reg-*.test.ts; achados em docs/AUDITORIA.md.

Desenho (reversível):
- Parcela estornada não conta; cancelada conta só o que entrou (previsto = recebido). Uma regra única em
  commission-sql.ts usada por comissões, painel, ROI e ficha.
- Recálculo concilia no lugar por (tipo, parcela): recebida/divergente/estornada intocadas; parcial guarda o
  pagamento e passa a esperar o novo valor; aberta é atualizada; sobra é cancelada; ajuste manual não é tocado.
- Cancelar/estornar venda cancela parcelas com saldo e vencimento de hoje em diante; vencidas ficam para conferência.
- Senha privada: dono e autorizados; nem administrador. Só o dono muda dono, visibilidade e autorizados.
- Cargos em green.access_roles; profiles.permissions vira exceção por pessoa. Rotas com mapa único que nega o
  que não estiver listado.
Cuidado: há um `pnpm dev` do usuário no ar (portas 3000, 5173, 54329). Não encerrar.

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

## Divergências
`docs/DIFERENCAS.md` (D-001 a D-024). D-001 crítica para a migração. D-005, D-007, D-008, D-016 e D-017 foram decididas e corrigidas.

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
