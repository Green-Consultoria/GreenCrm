# Publicação (homologação e produção)

Para quem vai criar o ambiente. **Nada disto foi executado em Supabase, Railway ou Meta**: não havia contas
nem credenciais.

O que foi verificado localmente, e se repete com `pnpm ensaio:producao`: instalação congelada e build só com
os arquivos do Git, migrações aplicadas por um dono sem superusuário, os logins deste guia, API e worker
compilados com `NODE_ENV=production`, login por token assinado com chaves publicadas, cofre, webhook,
conferência pré-deploy e `/health`. O `Dockerfile` em si não foi construído (não havia Docker), e o Supabase
Auth foi representado por um servidor local de chaves.

Crie homologação e produção como projetos separados.

## 1. Supabase

1. Crie o projeto. Em Authentication, **desative o cadastro público** (os usuários são criados por você) e
   preencha a Site URL com o domínio do sistema (usada em "Esqueci minha senha").
2. Anote a URL do projeto, a chave publicável e a conexão do banco, e baixe o certificado da CA em
   Database → SSL. Use a conexão direta ou o pooler em **modo sessão**; o modo transação não serve. A conexão
   direta pode ser somente IPv6: se o serviço não a alcançar, use o pooler (nele o usuário é escrito como
   `green_web.<ref-do-projeto>`).
3. Na sua máquina, com `MIGRATION_DATABASE_URL` (dono), `DATABASE_SSL=true` e `DATABASE_CA`:

   ```sh
   pnpm db:migrate
   pnpm db:seed          # dispensável se for carregar o banco antigo
   ```

   A migração 0009 cria a extensão `pg_trgm` (índices de busca). O Supabase a oferece; em outro provedor,
   confirme antes que o dono do banco pode criá-la.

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

## 2. Conferência antes de publicar

Com as variáveis do serviço web no ambiente (e `WORKER_DATABASE_URL` com a conexão do worker):

```sh
pnpm deploy:check                  # no contêiner: node dist/preflight.js
```

Só lê. Termina com erro se o login for o dono ou ignorar RLS, se faltar migração, se `anon`/`authenticated`
alcançarem o schema, se o fuso ou o `search_path` não valerem na conexão, se não houver administrador ligado
ao Supabase, se o cofre tiver senha que a chave não abre ou se as chaves públicas do Auth não responderem.

## 3. Railway

Dois serviços a partir do mesmo repositório (ele precisa estar no GitHub; o local ainda não tem remoto),
ambos construídos pelo `Dockerfile` da raiz, uma réplica cada. Configure pelo painel: os arquivos
`railway.json`/`railway.toml` estão descontinuados pelo Railway e deixam de ser lidos em 2027-01-01, por isso
o repositório não traz nenhum.

| | Web | Worker |
|---|---|---|
| Start command | o da imagem (`node dist/api.js`) | `node dist/worker.js` |
| Domínio público | sim (HTTPS) | não |
| Healthcheck | `/health` | nenhum (acompanhar pelo sinal) |
| `DATABASE_URL` | login `green_web` | login `green_queue` |
| `DATABASE_POOL_MAX` | 8 | 2 |

A sincronização manual da Meta, pedida na tela, é executada pelo worker: ele precisa de
`META_PAGE_ACCESS_TOKEN` e `META_GRAPH_API_VERSION`. Com o worker parado, o pedido fica na fila. O web usa o
token só para informar na tela se está configurado.

Variáveis: ver [.env.example](../.env.example). Orçamento de conexões: 8 + 2 + 1 (migração) = 11; confira o
limite do plano do Supabase antes de aumentar.

`/health` responde 503 enquanto o banco não tiver as migrações da versão publicada. Assim o Railway mantém o
deploy anterior no ar se alguém publicar antes de migrar.

`/health/worker` (G40) é para o monitor externo, e não para o healthcheck do Railway: responde 503 quando o
processador da fila está parado ou há evento pronto esperando demais, e 200 com `warning` para falha definitiva.
Só devolve estado, códigos e segundos. Fica separado de `/health` de propósito: reiniciar o web não conserta o
worker. Limites: `WORKER_STALE_SECONDS` (padrão 180) e `QUEUE_STALE_SECONDS` (padrão 300), no serviço web; com
`WORKER_INTERVAL_SECONDS` maior que 60, aumente os dois.

**Credenciais por processo (G41).** O web recebe `DATABASE_URL` (login de `green_api`), os segredos da Meta e do
cofre (`VAULT_KEYS`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`) e, no modo Supabase, a chave pública. O worker
recebe só `DATABASE_URL` (login de `green_worker`), `META_PAGE_ID`, `META_PAGE_ACCESS_TOKEN` e a versão da Graph:
sem `VAULT_KEYS`, sem segredo do app, sem nada do Supabase e **sem** a credencial do dono. A credencial do dono
fica só na máquina do operador, para migração e carga. Nenhuma variável vai para o navegador.

**Limites.** O web limita por pessoa (600/min), exportar e importar (30/min), webhook e saúde por endereço, e
responde 429 com `Retry-After`; o contador é em memória, por processo, e é exato com uma réplica. O banco cancela
consulta acima de 60 s e desiste de trava após 10 s (503 com mensagem para a pessoa); a Graph tem 20 s por chamada.
Todos os valores são ajustáveis (`.env.example`). Atrás do proxy do Railway, o endereço de cada pessoa vem de um
salto só (`trustProxy`).

## 4. Verificação de homologação

1. `curl https://<domínio>/health` responde `{"status":"ok"}`.
2. Abrir direto `https://<domínio>/green_crm/leads` carrega a tela e pede login.
3. Entrar, cadastrar um lead sintético, abrir a ficha e recarregar.
4. **Encerrar sessões** (não exercitado contra o Supabase real): entre com um usuário de teste, use
   "Encerrar sessões" como administrador, espere o token dele ser renovado (reduza a validade do token no
   projeto de homologação para não esperar 1 h) e confirme que continua barrado até entrar de novo.
5. "Esqueci minha senha" envia o e-mail e a troca funciona.
6. Desafio do webhook (com o token de homologação):
   `curl "https://<domínio>/green_meta_leads/webhook?hub.mode=subscribe&hub.verify_token=<token>&hub.challenge=123"`
   responde `123`.
7. Log do worker mostra `Worker: iniciado.` e Leads Meta Ads → Configurações mostra o último sinal.
   `curl https://<domínio>/health/worker` responde `{"status":"ok",...}`. Pare o worker por alguns minutos
   (ambiente de homologação): a tela da Meta e o `/health/worker` passam a alertar, e ao religar a fila é drenada.
8. Reiniciar os dois serviços e conferir que nada se perdeu.
9. Cofre: gravar e revelar uma senha sintética.
10. Celular real: menu, lista de leads, ficha, baixa de comissão.
11. **Papéis do banco (G41):** `pnpm deploy:check` com `DATABASE_URL` do web e `WORKER_DATABASE_URL` do worker não
    pode ter nenhuma falha; confira os itens «não cria objetos», «sem TRUNCATE…», «só acrescenta à auditoria» e «não
    lê venda, comissão, cofre nem credenciais». Um login criado no Supabase pode herdar privilégio padrão.
12. **Limites (G41):** com um usuário de teste, repita uma lista mais de 600 vezes em um minuto e confira o 429 com a
    mensagem em português; derrube o banco de homologação por um minuto (ou segure uma trava) e confira o 503 com
    `Retry-After`, sem endereço nem usuário na tela e nos logs do Railway.

## 5. Meta (somente em janela autorizada)

**Não troque o callback em uso antes da virada.** Use um app e uma página de teste na homologação.

1. No app da Meta, produto Webhooks, objeto Page: callback `https://<domínio>/green_meta_leads/webhook` e o
   mesmo `META_WEBHOOK_VERIFY_TOKEN`; assine o campo `leadgen`.
2. Assine a página no app e gere o token de acesso da página com permissão de leitura de leads
   (conferir a lista de permissões vigente na documentação da Meta).
3. `META_GRAPH_API_VERSION`: `v27.0` é o padrão herdado do plugin; confirme que ainda é aceita.
4. Em Leads Meta Ads → Configurações, informe os IDs dos formulários.
5. Envie um lead pela ferramenta de teste de Lead Ads e acompanhe a fila.

## 6. Operação

- **Versão nova:** antes, os portões de [RELEASE.md](RELEASE.md) (`pnpm release:conferir <versão publicada>`); depois backup, `pnpm db:migrate`, `pnpm deploy:check`, publicar os dois serviços. Os processos não
  migram sozinhos e não recebem a credencial do dono.
- **Monitorar de fora:** o `/health` do Railway só vale no momento do deploy. Aponte um monitor externo para
  `/health` (web e banco) **e** para `/health/worker` (consumidor da fila), cada um com o seu alerta, e acompanhe,
  em Leads Meta Ads, o aviso de fila e, em Configurações, o sinal do worker, a idade da fila, as falhas e a latência.
- **Fila com falha definitiva:** depois de corrigir a causa (em geral, token da página vencido), use
  "Tentar de novo" na mesma tela. São 8 tentativas em cerca de 22 horas antes de desistir.
- **Backup:** ative os do Supabase e **ensaie uma restauração** em projeto descartável antes da virada, pelo roteiro de
  [RECUPERACAO.md](RECUPERACAO.md) (o contrato do ensaio local já está provado: `pnpm ensaio:recuperacao`).
  Guarde cópia de `VAULT_KEYS` fora do provedor: sem ela as senhas do cofre não voltam. A rotação de chave também está lá.
- **Domínio e logs:** aponte o domínio no Railway e ajuste a Site URL no Supabase. Os logs trazem método,
  caminho sem query, status, códigos e contagens; não acrescente corpo de requisição, documentos, telefones
  ou tokens.

### Senha privada de responsável desativado

Ninguém a alcança pela tela se não houver outra pessoa autorizada. No SQL Editor, como dono do banco:

```sql
-- 1. quais estão sem responsável ativo
select v.id, v.title, p.email as responsavel
  from green.password_vault v join green.profiles p on p.id = v.owner_user_id
 where not v.deleted and v.visibility_scope = 'private' and (p.status <> 'active' or p.deleted);

-- 2. passar uma delas para outra pessoa, deixando registro
with novo as (select id from green.profiles where email = '<e-mail>' and status = 'active' and not deleted),
     troca as (
       update green.password_vault v set owner_user_id = novo.id from novo
        where v.id = <id> and v.visibility_scope = 'private' returning v.id
     )
insert into green.audit_logs (entity_type, entity_id, action, new_data, user_id)
select 'password_vault', id, 'owner_reassigned_by_operator', '{"motivo":"responsável desativado"}', 0 from troca;
```

A senha continua cifrada com a mesma chave; só muda quem pode abri-la.

## 7. Reversão

- Aplicação: voltar o deploy anterior dos dois serviços. As migrações só avançam e as atuais só acrescentam;
  se uma versão nova alterar dados de forma incompatível, restaurar o backup feito antes dela.
- Virada: seguir a reversão de [MIGRACAO.md](MIGRACAO.md) (suspender gravações, preservar leads recebidos,
  devolver o callback da Meta e o consumidor anterior).
