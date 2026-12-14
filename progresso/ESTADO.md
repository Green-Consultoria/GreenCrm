# Retomada

## Fase 3 (nova, 2026-12-14): plano de produto em Green_Proxima_Fase/
Lista de entregas própria: Green_Proxima_Fase/andamento.json (G01–G53). Evidências em docs/evolucao/Gxx.md.
O inventário de migração (224 itens, progresso/itens.json) continua valendo como regressão.

## Próxima ação
G01–G04 (base, telas, massa de referência, proteção) e a primeira fatia real: alcance por carteira no servidor
(G05–G08), depois F01/F03/F06 e a jornada da seção 1 do plano. Ordem: Green_Proxima_Fase/EXECUCAO.md.

## Base da fase 3
- Revisão de partida: 5daaeff. Node 23.11.1, pnpm 10.15.0. `git status` limpo (só .serena/, que não é do projeto).
- Clone limpo em 5daaeff: instalação travada, lint, typecheck, build e vitest 245 aprovados, 1 pulado
  (tests/integration/d01-d29-esquema.test.ts: compara com referencia/, ausente no clone). Pulado não conta.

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
