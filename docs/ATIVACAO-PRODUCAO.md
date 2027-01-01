# Ativação em produção: o que falta fazer nos painéis

Situação em 2026-12-30, em `crm.greenconsultoria.com.br`. O código está pronto e ensaiado. Os passos abaixo são
ações em painéis externos (Railway, Supabase e Meta), que dependem de quem tem acesso a eles. Nenhum valor secreto
aparece aqui: os valores ficam nos envs locais ignorados pelo Git (`.env.green-web` e `.env.green-worker`) e nos
painéis.

## 1. Railway: banco alcançável (resolve o "Entrar" que não faz nada)

Causa: a conexão direta do Supabase só tem IPv6, e o Railway não chega a ela (`ENETUNREACH`). O web já usa o pool
de sessões, mas sem o certificado do Supabase o TLS é recusado. Ensaio local nessas mesmas condições:
`pnpm deploy:check` termina **sem falhas** no web e no worker.

Faça nos **dois** serviços (web e worker), em Variables:

| Variável | Valor |
|---|---|
| `DATABASE_URL` | `postgresql://<login>.hmmnyksysgjihjqceoty:<senha do login>@aws-2-us-east-1.pooler.supabase.com:5432/postgres` (web: login `green_web`; worker: `green_queue`, com as senhas dos envs locais) |
| `DATABASE_SSL` | `true` |
| `DATABASE_CA` | o conteúdo do certificado `prod-ca-2021.crt` (Supabase → Database → SSL), colado em várias linhas ou em uma linha com `\n` |

Conferência: `curl https://crm.greenconsultoria.com.br/health` deve responder `{"status":"ok"}`. Depois, entrar
com a conta da Supabase. O perfil de administrador já foi religado à conta atual.

## 2. Supabase: link de redefinir senha (hoje redireciona para localhost)

O CRM pede ao Supabase que devolva a pessoa ao endereço de onde ela pediu a troca. O Supabase só aceita endereços da
lista permitida. Fora dela, usa a Site URL, que no projeto ficou como `localhost`.

Em Authentication → URL Configuration:
- **Site URL:** `https://crm.greenconsultoria.com.br`
- **Redirect URLs:** `https://crm.greenconsultoria.com.br/**` (e, se quiser testar na máquina, `http://localhost:3001/**`)

Conferência: em "Esqueci minha senha", o link do e-mail abre `crm.greenconsultoria.com.br` com a tela "Definir nova
senha", e a troca entra no sistema. Se o link estiver vencido ou já tiver sido usado, a tela agora diz isso.

## 3. Meta (Facebook Lead Ads)

**Não troque o callback em uso antes da virada.** O ideal é testar antes com um app e uma página de teste
(roteiro G45 em [HOMOLOGACAO.md](HOMOLOGACAO.md)). O que a Green precisa ter ou providenciar:

1. **App da Meta** (tipo Empresa) no Business Manager da Green, com o produto Webhooks. Dele saem o App ID e o
   **App Secret** (`META_APP_SECRET`).
2. **Página do Facebook** dos anúncios: o **Page ID** (`META_PAGE_ID`). A pessoa que gera o token precisa poder
   anunciar na página (tarefa ADVERTISE).
3. **Permissões** do app: `leads_retrieval`, `pages_manage_metadata`, `pages_show_list`, `pages_read_engagement` e
   `ads_management` (a Meta pede também `pages_manage_ads` na revisão). Ler leads de terceiros exige a **Revisão do
   app** (App Review) aprovada.
4. **Token da página de longa duração** (`META_PAGE_ACCESS_TOKEN`). O melhor é o de um usuário do sistema do Business
   Manager, que não vence com a troca de senha de ninguém.
5. **Token de verificação do webhook** (`META_WEBHOOK_VERIFY_TOKEN`): já foi gerado e está em `.env.green-web`. O
   mesmo valor vai no Railway e no painel da Meta.
   **Várias páginas:** `META_PAGE_ID` aceita os IDs separados por vírgula, e o token passa a ser o **do usuário do
   sistema** com acesso a todas elas (o worker obtém o de cada página). Assine cada página no app.
6. **Formulários:** em Leads Meta Ads → Configurações, Form IDs vazio busca todos os das páginas configuradas. A janela
   é de até 90 dias, o limite da Meta. Para vir campanha e anúncio, o usuário do sistema precisa da conta de anúncios.
7. **Versão da Graph:** `v27.0` (`META_GRAPH_API_VERSION`) é a mais recente (04/11/2026), e o padrão do projeto vale.

Onde cada valor vai no Railway (G41, credenciais por processo):

| Variável | Web | Worker |
|---|---|---|
| `META_APP_SECRET` | sim | não |
| `META_WEBHOOK_VERIFY_TOKEN` | sim | não |
| `META_PAGE_ID` | sim | sim |
| `META_PAGE_ACCESS_TOKEN` | sim | sim |
| `META_GRAPH_API_VERSION` | `v27.0` | `v27.0` |

No painel da Meta (na janela autorizada da virada): Webhooks → objeto **Page** → callback
`https://crm.greenconsultoria.com.br/green_meta_leads/webhook` com o token de verificação, e assinatura do campo
`leadgen`. Em seguida, assine a página no app (`POST /<page-id>/subscribed_apps?subscribed_fields=leadgen` com o token
da página).

**Antes de colar no Railway, confira os dados (só leitura, nada é gravado na Meta nem no CRM):** preencha em
`.env.green-web` (ignorado pelo Git) `META_APP_ID`, `META_APP_SECRET`, `META_PAGE_ID` e `META_PAGE_ACCESS_TOKEN`, e rode

```
pnpm meta:conferir --env .env.green-web
```

Ele diz, sem mostrar token nem segredo: se o token é **da página** certa (e não o do usuário), de qual app ele saiu (tem
de ser o mesmo do `META_APP_SECRET`, senão a assinatura dos avisos não bate), se vence, quais permissões faltam, se o app
já está assinado em `leadgen` na página e quais formulários de Lead Ads existem, com os IDs para Configurações. Sai com
código 1 se houver falha. `META_APP_ID` só serve a este script; o Railway não precisa dele. Se o app tiver ligado
"Exigir prova do segredo do app" (appsecret_proof), desligue: o worker não envia a prova.

Depois de colar no Railway e o deploy terminar, o mesmo comando faz o aperto de mão do webhook como a Meta fará:

```
pnpm meta:conferir --env .env.green-web --webhook https://crm.greenconsultoria.com.br/green_meta_leads/webhook
```

Conferência, na ordem:
1. `curl "https://crm.greenconsultoria.com.br/green_meta_leads/webhook?hub.mode=subscribe&hub.verify_token=<token>&hub.challenge=123"` responde `123`. Hoje responde `503 Webhook is not configured`.
2. `curl https://crm.greenconsultoria.com.br/health/worker` responde `{"status":"ok",...}`. Hoje responde `503`.
3. Um lead da ferramenta de teste de Lead Ads aparece na fila e na ficha, uma vez só.
