# Migração do banco antigo

Para quem vai executar a carga. O importador lê uma exportação MySQL como **dado** (não executa nenhum SQL do arquivo) e grava no PostgreSQL numa única transação: ou tudo entra e concilia, ou nada muda.

## O que precisa estar certo antes (não verificado contra o ambiente real)

O ensaio foi feito só com dados sintéticos. Confirme numa amostra real:

1. **Usuários e papéis**: o importador espera as tabelas `users`, `roles` (permissões serializadas pelo PHP) e `settings` do RISE.
2. **Cofre**: espera a cifra padrão do CodeIgniter 4 (AES-256-CTR com HMAC-SHA512). Se o RISE usar outra, as senhas não são convertidas (o HMAC impede conversão errada) e a carga bloqueia.
3. **Fusos**: por padrão todas as datas são lidas como `America/Sao_Paulo`. Compare a hora de um registro na tela antiga com o valor no banco; se o sistema grava em UTC, use `--fuso-sistema UTC`.

## Exportação

```sh
mysqldump --single-transaction --default-character-set=utf8mb4 --complete-insert \
  BANCO $(mysql -N BANCO -e "show tables like '%green\_%'") PREFIXO_users PREFIXO_roles PREFIXO_settings > green.sql
```

Uma exportação do phpMyAdmin com as mesmas tabelas também serve. O arquivo contém dados pessoais e hashes de senha (o importador não lê a coluna de senha): guarde cifrado, fora do repositório, e apague depois.

## Carga

Variáveis: `MIGRATION_DATABASE_URL` (usuário dono), `VAULT_KEYS` (chave nova) e `LEGACY_ENCRYPTION_KEY` (chave do sistema antigo). Nunca passe chaves pela linha de comando.

```sh
pnpm db:migrate                                   # cria o esquema (uma vez por versão)
pnpm legacy:import --arquivo green.sql --ensaio --relatorio ensaio.json
pnpm legacy:import --arquivo green.sql --relatorio carga.json
```

Saída 0: ensaio ou carga sem bloqueio. Saída 2: bloqueado, nada foi gravado.

Ensaio sem dados reais:

```sh
pnpm legacy:sample --saida .tmp/legado-sintetico.sql    # informa a chave artificial
pnpm legacy:import --arquivo .tmp/legado-sintetico.sql --ensaio
```

O relatório traz, por tabela, lidos, gravados, atualizados, inalterados, ignorados, inconsistentes e órfãos, e confere somas de vendas, comissões, investimento, leads e leads do Meta. Não contém nomes, e-mails, telefones nem segredos.

## Bloqueios e decisões

Um bloqueio só passa com a decisão registrada num arquivo (`--decisoes decisoes.json`). Leia os IDs do relatório antes de decidir.

| Chave | Valor | Efeito |
|---|---|---|
| `orfaos` | `"descartar"` | Deixa de fora registros cujo pai não existe (ex.: histórico de um lead apagado fisicamente). |
| `registros_invalidos` | `"descartar"` | Deixa de fora registros sem campo obrigatório (ex.: venda sem data). |
| `valores_fora_da_lista` | `"usar_padrao"` | Situação financeira vazia ou desconhecida vira o padrão. |
| `cofre_sem_chave` | `"preservar"` | Guarda a cifra antiga (`ci4:`); a senha não pode ser revelada até ser convertida numa nova carga com a chave. |
| `destino_com_registros_novos` | `"manter"` | Numa carga repetida, aceita registros que só existem no destino. |

Não há decisão para "destino não está vazio": a primeira carga exige um banco sem dados de negócio. Os cadastros iniciais do `db:seed` são substituídos pelos do legado, e depois da carga o `db:seed` não faz mais nada.

## Depois da carga

1. Os usuários entram **sem senha**. Crie cada conta no Supabase Auth e ligue ao perfil: `pnpm admin:link --email pessoa@empresa --auth-user-id <uuid>`.
2. Confira os avisos do relatório, em especial operadoras e origens excluídas mas em uso (D-001 em `DIFERENCAS.md`).
3. Rode `pnpm deploy:check`. A carga copia os valores como estavam, inclusive os efeitos de erros do sistema
   antigo: a conferência lista as vendas com parcela em dobro (recálculo, D-007), as canceladas com parcela a
   vencer (D-008) e referências perdidas. Nada é alterado sozinho. Parcela em aberto em dobro: em venda com
   grade, use "Recalcular comissão"; nas demais, cancele a que sobra pela lista de comissões. Venda cancelada:
   cancele pela lista as parcelas em aberto. Duas parcelas já recebidas no mesmo lugar pedem conferência com o
   extrato antes de qualquer estorno.
3. Compare na tela os totais do painel e algumas fichas com o sistema antigo.
4. Eventos da fila que estavam "em processamento" voltam a pendente.

## Virada

1. Fazer backup do PostgreSQL e **ensaiar a restauração** dele.
2. Congelar as gravações no sistema antigo e esperar a fila antiga esvaziar.
3. Exportar de novo e rodar a carga (só o que mudou é atualizado). Comparar os totais.
4. Ativar um único consumidor (o serviço worker) e só então trocar o callback na Meta.
5. Enviar um evento de teste e acompanhar a fila em Leads Meta Ads → Configurações.
6. Manter o sistema antigo disponível em leitura.

**Reversão**: suspender as gravações no sistema novo, preservar os eventos recebidos e o que foi criado, reconciliar, devolver callback e consumidor ao sistema antigo e validar. Nunca descartar leads recebidos durante a troca. Depois que o sistema novo for usado, uma nova carga é bloqueada de propósito, para não sobrescrever o que foi feito nele.
