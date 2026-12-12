# Publicação (homologação e produção)

Para quem vai criar o ambiente. **Nada disto foi executado**: não havia contas nem credenciais. O que foi
verificado localmente: migrações, papéis e RLS em PostgreSQL 17, o pacote compilado e os dois processos.
O Dockerfile ainda não foi construído (não havia Docker), e o login pelo Supabase Auth não foi exercitado.

Crie homologação e produção como projetos separados.

## 1. Supabase

1. Crie o projeto. Em Authentication, **desative o cadastro público** (os usuários são criados por você).
2. Anote a URL do projeto, a chave publicável, a conexão direta (ou o pooler em **modo sessão**; não use o
   modo transação) e baixe o certificado da CA em Database → SSL.
3. Na sua máquina, com `MIGRATION_DATABASE_URL` (dono), `DATABASE_SSL=true` e `DATABASE_CA`:

   ```sh
   pnpm db:migrate
   pnpm db:seed          # dispensável se for carregar o banco antigo
   ```

4. No SQL Editor, crie um login por processo (senhas geradas, nunca as do exemplo):

   ```sql
   create role green_web login password '<senha-web>' in role green_api;
   create role green_queue login password '<senha-worker>' in role green_worker;
   alter role green_web   set timezone = 'America/Sao_Paulo';
   alter role green_queue set timezone = 'America/Sao_Paulo';
   alter role green_web   set search_path = green, public;
   alter role green_queue set search_path = green, public;
   ```

   O schema `green` é privado: não o exponha na API de dados do Supabase.
5. Primeiro administrador: crie a conta em Authentication → Users e rode
   `pnpm admin:create --email … --first … --admin --auth-user-id <uuid>`.
   Se for carregar o banco antigo, siga [MIGRACAO.md](MIGRACAO.md) e use `pnpm admin:link`.

A cada versão nova, rode `pnpm db:migrate` **antes** de publicar os serviços. Os processos não migram
sozinhos e não recebem a credencial do dono.

## 2. Railway

Dois serviços a partir do mesmo repositório, ambos construídos pelo `Dockerfile`, uma réplica cada.

| | Web | Worker |
|---|---|---|
| Comando | padrão (`node dist/api.js`) | `node dist/worker.js` |
| Domínio público | sim (HTTPS) | não |
| Healthcheck | `GET /health` | nenhum (acompanhar pelo heartbeat) |
| `DATABASE_URL` | login `green_web` | login `green_queue` |
| `DATABASE_POOL_MAX` | 8 | 2 |

Variáveis: ver [.env.example](../.env.example). Orçamento de conexões: 8 + 2 + 1 (migração) = 11; confira o
limite do plano do Supabase antes de aumentar.

## 3. Verificação de homologação

1. `curl https://<domínio>/health` responde `{"status":"ok"}`.
2. Abrir direto `https://<domínio>/green_crm/leads` carrega a tela e pede login.
3. Entrar, cadastrar um lead sintético, abrir a ficha e recarregar.
4. Desafio do webhook (com o token de homologação):
   `curl "https://<domínio>/green_meta_leads/webhook?hub.mode=subscribe&hub.verify_token=<token>&hub.challenge=123"`
   responde `123`.
5. Log do worker mostra `Worker: iniciado.` e Leads Meta Ads → Configurações mostra o último sinal.
6. Reiniciar os dois serviços e conferir que nada se perdeu.
7. Cofre: gravar e revelar uma senha sintética.

## 4. Meta (somente em janela autorizada)

**Não troque o callback em uso antes da virada.** Use um app e uma página de teste na homologação.

1. No app da Meta, produto Webhooks, objeto Page: callback `https://<domínio>/green_meta_leads/webhook` e o
   mesmo `META_WEBHOOK_VERIFY_TOKEN`; assine o campo `leadgen`.
2. Assine a página no app e gere o token de acesso da página com permissão de leitura de leads
   (conferir a lista de permissões vigente na documentação da Meta).
3. `META_GRAPH_API_VERSION`: `v27.0` é o padrão herdado do plugin; confirme que ainda é aceita.
4. Em Leads Meta Ads → Configurações, informe os IDs dos formulários.
5. Envie um lead pela ferramenta de teste de Lead Ads e acompanhe a fila.

## 5. Domínio, backup e logs

- Apontar o domínio no Railway e ajustar a Site URL no Supabase Auth.
- Ativar os backups do Supabase e **ensaiar uma restauração** em projeto descartável antes da virada.
- Os logs trazem método, caminho sem query, status, códigos e contagens. Não acrescente corpo de
  requisição, documentos, telefones ou tokens.

## 6. Reversão

- Aplicação: voltar o deploy anterior dos dois serviços. As migrações só avançam; se uma versão nova
  alterar dados de forma incompatível, restaurar o backup feito antes dela.
- Virada: seguir a reversão de [MIGRACAO.md](MIGRACAO.md) (suspender gravações, preservar leads recebidos,
  devolver o callback da Meta e o consumidor anterior).
