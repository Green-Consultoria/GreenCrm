# Green

CRM para corretoras de planos de saúde: a versão independente dos plugins `Green_crm` e `Green_meta_leads`.
TypeScript, React, Fastify e PostgreSQL (Supabase), com um worker para os leads do Meta.

## Requisitos

Node 22.12 ou mais novo e pnpm 10 (`corepack enable`). Não precisa de Docker nem de Supabase para
desenvolver e testar: o PostgreSQL 17 vem pelo pacote `embedded-postgres`.

## Começar

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Abre em `http://localhost:5173`. Na primeira execução o terminal mostra a senha do administrador local.
Os dados ficam em `.pgdata/`, fora do Git.

Para mostrar o isolamento entre carteiras com dados sintéticos: `pnpm demo` ([roteiro](docs/DEMONSTRACAO.md)).

## Verificar

```sh
pnpm lint
pnpm typecheck
pnpm test                          # domínio, API, banco, papéis e RLS, migração (J01–J12)
pnpm build
npx playwright install chromium    # uma vez
pnpm e2e                           # telas em 1440×900 e 390×844 (usa o build)
npx playwright test reg-responsivo # cada tela e janela em 1440, 1280, 768 e 390; SHOTS_DIR=<pasta> grava capturas
pnpm exec tsx scripts/medir-volume.ts 20000   # tempo, bytes e memória com leads sintéticos, em banco próprio
npm run evidencias                 # roda tudo e refaz progresso/itens.json a partir do que foi observado
node conferir.mjs                  # contagem de evidências do plano
```

## Comandos

| Comando | Para quê |
|---|---|
| `pnpm db:migrate` | Aplica as migrações de `supabase/migrations` (uma vez cada). |
| `pnpm db:seed` | Cadastros iniciais. Não apaga nem sobrescreve. |
| `pnpm demo` | Banco descartável com duas equipes sintéticas, na porta 4180. |
| `pnpm admin:create --email … --first … [--admin] [--auth-user-id …]` | Cria um perfil. |
| `pnpm admin:link --email … --auth-user-id …` | Liga um perfil à conta do Supabase Auth. |
| `pnpm vault:rotate` | Recifra o cofre com a maior versão de `VAULT_KEYS`. |
| `pnpm legacy:sample` / `pnpm legacy:import` | Massa sintética e carga do banco antigo. |
| `pnpm start:web` / `pnpm start:worker` | Processos compilados de produção. |
| `pnpm deploy:check` | Confere ambiente, login do banco, isolamento e cofre antes de publicar (só lê). |
| `pnpm ensaio:producao` | Ensaia a publicação inteira nesta máquina, sem serviços externos. |

As variáveis de cada processo estão em [.env.example](.env.example).

## Organização

| Pasta | Conteúdo |
|---|---|
| `apps/api` | API Fastify, webhook do Meta e entrega do front-end |
| `apps/web` | Interface React |
| `apps/worker` | Consumidor da fila do Meta |
| `packages/domain` | Regras puras: normalização, permissões, comissões |
| `packages/db` | Serviços, migração do legado, cofre e comandos |
| `supabase/migrations` | SQL versionado |
| `tests` | Unidade, integração (PostgreSQL real) e navegador |

## Documentos

- [docs/DEPLOY.md](docs/DEPLOY.md): Supabase, Railway e Meta.
- [docs/MIGRACAO.md](docs/MIGRACAO.md): carga do banco antigo, virada e reversão.
- [docs/DIFERENCAS.md](docs/DIFERENCAS.md): onde o comportamento mudou de propósito e o que pede decisão.
- [docs/AUDITORIA.md](docs/AUDITORIA.md): achados da auditoria técnica, o que foi corrigido e os riscos que ficam.
- [progresso/ESTADO.md](progresso/ESTADO.md): situação atual e bloqueios.
- [docs/DEMONSTRACAO.md](docs/DEMONSTRACAO.md): roteiro da jornada com gerente, consultores e financeiro.
- [docs/evolucao/](docs/evolucao/): evidências por entrega e [cobertura por recurso e perfil](docs/evolucao/COBERTURA.md).

A pasta `referencia/` (código PHP antigo, somente leitura), exportações de dados e segredos nunca entram
no Git nem na imagem Docker.
