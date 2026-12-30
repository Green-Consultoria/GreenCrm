# Pendências para o Cloud

Registro solicitado pelo usuário em 2026-12-30. O Cloud será responsável por investigar e implementar as alterações; este arquivo registra os relatos, não a conclusão dos trabalhos.

Situação em 2026-12-30 (Claude). O passo a passo do que falta nos painéis está em `docs/ATIVACAO-PRODUCAO.md`.

## Recuperação de senha e acesso

- [x] Investigar o fluxo de redefinição de senha: o usuário relatou que o link está redirecionando para `localhost`. Causa: a Site URL e as Redirect URLs do Supabase ainda apontam para localhost. A correção é no painel (seção 2 do roteiro).
- [x] Investigar o erro interno apresentado ao acessar diretamente a tela de reset de senha. Causa: o Railway não alcança o banco (rede IPv6 e certificado), e a API respondia 500 "Erro interno.". Agora responde 503 com mensagem clara (commit bf985af). A tela de nova senha também não é mais atropelada, e o link vencido ganha um aviso.
- [ ] Corrigir e validar o fluxo completo em produção, incluindo o endereço de redirecionamento e a troca de senha. Falta: `DATABASE_CA` e a URL do pool no Railway (seção 1) e a URL Configuration no Supabase (seção 2). Depois, testar a troca de senha.
- [x] Verificar o acesso administrativo depois da ação no Supabase. O perfil 1 (administrador) apontava para a conta apagada e foi religado à conta atual. O Supabase Auth aceita a conta. O login completo em produção depende da seção 1.

## Integração Facebook / Meta

- [x] Levantar os dados, permissões e configurações necessários na Meta/Facebook e no CRM para ativar a integração (seção 3 do roteiro). A versão v27.0 foi confirmada, e o token de verificação foi gerado em `.env.green-web`.
- [ ] Configurar e validar a integração. Depende de App Secret, Page ID, token da página, revisão do app e da janela autorizada para o callback.
- [ ] Verificar o funcionamento de ponta a ponta. Hoje o webhook responde `503 Webhook is not configured` e `/health/worker` responde 503.

## Identidade visual Green

- [x] Localizar os logotipos da Green. Não estão no `Green-Consultoria/Green_crm` (sem imagens) nem no `RiseCrm` (só logos do RISE). Foram achados em `TiagoWFFrank/RiseCrm_Open`, como logo do site enviado (175×40); nenhum favicon é da Green.
- [x] Aplicar ao CRM: símbolo redesenhado em vetor no topo, no login e no favicon, conferido nos dois temas, no desktop e no celular (commit 2295d61, `docs/marca/`). Pendente com a Green: o vetor oficial ou um arquivo em alta resolução.
