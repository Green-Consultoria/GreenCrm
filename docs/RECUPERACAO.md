# Recuperação: backup, restauração e rotação de chave

Escrito para quem opera o ambiente (homologação e produção). O que está provado aqui é **local, com base sintética**;
o ensaio com o backup do provedor ainda precisa ser feito em homologação (seção 4).

## 1. O que precisa voltar
| Peça | Onde mora | Entra no backup do banco? |
|---|---|---|
| Dados do Green (42 tabelas do schema `green`) e as migrações aplicadas (`green_migrations.applied`) | PostgreSQL | sim |
| Senhas do cofre, **cifradas** | `green.password_vault.encrypted_password` | sim, mas só se abrem com `VAULT_KEYS` |
| `VAULT_KEYS` | variável do serviço web | **não**: guarde cópia fora do provedor e fora do repositório |
| Quem pode entrar | Supabase Auth; o Green liga a pessoa pelo `auth_user_id` do perfil | não é do schema `green`: confira o que o backup do projeto cobre |
| Papéis e logins do banco (`green_api`, `green_worker` e os dois logins) | PostgreSQL, fora do schema | depende do tipo de backup: reaplique `docs/DEPLOY.md` e confira com `pnpm deploy:check` |
| Tokens e segredos da Meta, URL do banco | variáveis dos serviços | não: ficam no cofre de segredos de quem opera |

Sem `VAULT_KEYS`, tudo volta **menos** as senhas do cofre (elas precisam ser digitadas de novo). A cifra amarra cada senha
ao ID do registro: por isso uma restauração tem de **preservar os IDs**, e copiar o valor cifrado para outro registro não
funciona.

## 2. O que já foi ensaiado (local, base sintética, banco descartável)
`pnpm ensaio:recuperacao` sobe um PostgreSQL próprio, monta a base de duas equipes com 3 senhas no cofre (uma excluída),
faz o backup, restaura num banco novo e migrado, e confere. Os mesmos casos, com mais detalhe, estão em
`tests/integration/g42-recuperacao.test.ts` (8 testes). Resultado da última execução (2026-12-15): 17 verificações OK.

| Caso | Resultado |
|---|---|
| As 42 tabelas e as migrações voltam iguais (linhas e conteúdo, impressão digital por tabela) | igual |
| Valor monetário, data com fuso e campo estruturado voltam sem perda | igual |
| Sequências seguem depois do maior ID restaurado (o próximo cadastro não colide) | confirmado |
| Mesmas pessoas, mesmas respostas (leads, vendas, comissões, painel) e o mesmo isolamento entre consultores | igual, byte a byte |
| Senha de entrada sobrevive (o hash foi restaurado) | confirmado |
| Auditoria continua só de acréscimo e o worker continua sem ler venda; a conferência pré-deploy na cópia só acusa o que depende do Supabase Auth (administrador ligado ao provedor), que o cenário sintético não tem | confirmado |
| Cofre restaurado abre com a chave certa; com outra chave de mesmo número, ou sem chave, não abre e nada vaza | confirmado |
| Valor cifrado colado em outro registro não abre | confirmado |
| Rotação de chave só na cópia: recifra tudo para a versão nova; repetir não muda nada; a chave nova sozinha basta; a antiga sozinha deixa de abrir | confirmado |
| Rotação sem a chave antiga: o comando para (saída 2) e não altera nada | confirmado |
| Backup adulterado, faltando arquivo, banco de outra versão de migração ou destino que já tem dado | restauração **recusada**, nada gravado |
| A origem não muda em nenhum momento | confirmado |

**O que este ensaio não é.** É um backup lógico em Node, só para base sintética. Não é o procedimento de produção e não
há comando que aponte para uma URL real. O arquivo gerado tem dado pessoal e senhas cifradas, como qualquer backup.

## 3. Procedimento de homologação (a executar, ainda não executado)
Use um projeto Supabase descartável, nunca o de produção, e dados sintéticos.

1. **Backup.** Ative os backups do projeto (a disponibilidade de recuperação em ponto no tempo depende do plano). Para
   um arquivo manual, na máquina de quem opera e com a credencial do dono:
   `pg_dump --format=custom --no-owner --schema=green --schema=green_migrations --file=green.dump "$MIGRATION_DATABASE_URL"`.
   Trate o arquivo como dado pessoal: acesso restrito, fora do repositório e apagado ao fim do ensaio.
2. **Destino.** Projeto novo e vazio, com as migrações aplicadas (`pnpm db:migrate`) e os logins do `docs/DEPLOY.md`.
3. **Restauração.** `pg_restore --no-owner --data-only --disable-triggers --single-transaction --dbname="$DESTINO" green.dump`.
   (Desabilitar gatilhos exige permissão que o Supabase pode negar ao dono; se negar, restaure pelo painel do provedor
   ou na ordem das chaves estrangeiras.) Estes comandos não puderam ser executados neste ambiente (não há `pg_dump` nem
   Docker); o contrato que eles precisam cumprir é o que o ensaio da seção 2 prova.
4. **Conferência.** `pnpm deploy:check` no destino (papéis, auditoria só de acréscimo, **cofre legível**: ele abre cada
   senha com `VAULT_KEYS` e acusa quantas ficaram sem chave). Depois: contagem por tabela contra a origem, entrada de duas
   pessoas de equipes diferentes e a prova de que uma não vê os registros da outra, e a revelação de uma senha de teste.
5. **Registre** data, tamanho, tempo e divergências em `docs/evolucao/G42.md`.

## 4. Rotação de chave do cofre
Faça primeiro em cópia restaurada (seção 3), nunca direto em produção na primeira vez.

1. Gere uma chave nova de 32 bytes e acrescente à variável, **mantendo a antiga**: `VAULT_KEYS="1:<antiga>,2:<nova>"`
   (o maior número é a chave usada para cifrar).
2. Com a credencial do dono: `pnpm vault:rotate`. A saída diz quantas senhas foram recifradas e quantas ficaram sem chave.
   Qualquer valor acima de 0 em "sem chave" encerra o comando com erro e **não altera nada**: pare e ache a chave que falta.
3. Publique os dois serviços com as duas chaves e rode `pnpm deploy:check` (item "cofre legível").
4. **Não remova a chave antiga enquanto existir backup anterior à rotação**: ele guarda as senhas cifradas com a versão
   antiga. Remova quando o último backup assim sair da retenção.
5. A rotação é repetível: rodar de novo informa «0 recifradas».

## 5. Limitações e decisões que pedem você
- **Retenção do backup** é uma decisão de privacidade: um backup guarda dados que já foram apagados por pedido do titular.
  Ela entra na lista de [PRIVACIDADE.md](PRIVACIDADE.md) (decisões pendentes).
- Cópia de `VAULT_KEYS`: quem guarda, onde e com que revisão é decisão de segurança; o sistema não guarda chave.
- O ensaio não cobre Supabase Auth: quem restaura o banco para outro projeto precisa recriar a ligação das pessoas.
- Tempo de restauração com volume real não foi medido (a base sintética tem 252 linhas).
