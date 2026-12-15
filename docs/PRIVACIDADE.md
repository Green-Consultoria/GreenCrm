# Privacidade: dados, finalidade, acesso e retenção

> Gerado de `packages/db/src/privacy-inventory.ts` por `pnpm privacidade`. O teste `g42-inventario` falha se este arquivo
> ou o inventário divergirem do banco migrado. **Não é parecer jurídico**: base de tratamento, prazos e pedidos de titulares
> pendem do responsável por privacidade da Green (G42, `docs/evolucao/G42.md`).

## Como ler

- **Sensível** quer dizer: identifica pessoa, conta vidas (beneficiários, idades, hospitais), é texto livre de atendimento ou é segredo.
- **Quem lê** descreve a regra no servidor. O navegador nunca acessa as tabelas: tudo passa pela API, com a permissão, o alcance e os campos da pessoa.
- **Retenção**: *em vigor* é o que o sistema já faz; *proposta* é sugestão técnica sem rotina; *a definir* depende de base legal ou contratual.
  Em nenhum caso há rotina de expurgo hoje: a exclusão é lógica e o dado permanece no banco.

## Por tabela

### Pessoas e atendimento

| Tabela | Finalidade | Dados sensíveis (coluna: classe) | Quem lê | Retenção |
|---|---|---|---|---|
| `clients` | Cadastro mestre de pessoa ou empresa que recebe proposta ou compra: identificar, deduplicar e vincular oportunidades e vendas. | `name`: pessoa; `legal_name`: pessoa; `document_number`: pessoa; `notes`: observação | quem tem a oportunidade no alcance (próprias, equipes que gerencia ou todas) e tem `green_crm_view`; na venda, quem tem a venda no alcance (a observação do cadastro sai só com alcance de carteira) | **a definir**: Enquanto houver oportunidade ou venda ligada. Hoje não há expurgo: a exclusão é lógica (`deleted`) e o dado fica no banco. |
| `client_contacts` | Telefone e e-mail para falar com o cliente e achar duplicidade. | `name`: pessoa; `phone_original`: contato; `phone_normalized`: contato; `email`: contato | quem tem a oportunidade no alcance (próprias, equipes que gerencia ou todas) e tem `green_crm_view`; quem tem a venda no alcance vê o contato principal | **a definir**: Enquanto o cliente existir. Hoje não há expurgo: a exclusão é lógica (`deleted`) e o dado fica no banco. |
| `leads` | Oportunidade comercial: necessidade, origem, responsável, etapa e valores propostos. | `lives_qty`: vidas; `ages_text`: vidas; `preferred_hospital_text`: vidas; `notes`: observação; `lost_reason`: observação; `current_paid_value`: financeiro; `proposed_value`: financeiro | quem tem a oportunidade no alcance (próprias, equipes que gerencia ou todas) e tem `green_crm_view` | **a definir**: Enquanto o cliente existir. Hoje não há expurgo: a exclusão é lógica (`deleted`) e o dado fica no banco. |
| `lead_lives` | Beneficiários da proposta: quem seria incluído, idade e parentesco, para cotar. | `name`: vidas; `age`: vidas; `birth_date`: vidas; `relationship`: vidas | quem tem a oportunidade no alcance (próprias, equipes que gerencia ou todas) e tem `green_crm_view`; nenhum perfil sem alcance de carteira (financeiro, marketing, implantação) lê | **a definir**: Enquanto a oportunidade existir. Hoje não há expurgo: a exclusão é lógica (`deleted`) e o dado fica no banco. |
| `interactions` | Histórico de contatos e de mudanças da oportunidade. | `subject`: observação; `description`: observação; `outcome`: observação | quem tem a oportunidade no alcance (próprias, equipes que gerencia ou todas) e tem `green_crm_view`; baixas de comissão só para quem vê comissões | **a definir**: Enquanto a oportunidade existir. Hoje não há expurgo: a exclusão é lógica (`deleted`) e o dado fica no banco. |
| `tasks` | Retornos e pendências do atendimento e da renovação. | `description`: observação; `notes`: observação | responsável pela tarefa, quem tem a oportunidade ou a venda ligada no alcance | **a definir**: Enquanto a oportunidade ou a venda existir. Hoje não há expurgo: a exclusão é lógica (`deleted`) e o dado fica no banco. |
| `lead_transfers` | Quem passou a oportunidade para quem, e por quê. | `reason`: observação | quem tem a oportunidade no alcance (próprias, equipes que gerencia ou todas) e tem `green_crm_view`, com permissão de transferir | **a definir**: Enquanto a oportunidade existir. Hoje não há expurgo: a exclusão é lógica (`deleted`) e o dado fica no banco. |
| `duplicate_reviews` | Fila de revisão de possíveis duplicidades entre clientes e oportunidades. | nenhum | `green_crm_transfer_leads`, no alcance dos dois registros | **a definir**: Decisões ficam como histórico da deduplicação. Hoje não há expurgo: a exclusão é lógica (`deleted`) e o dado fica no banco. |

### Vendas e financeiro

| Tabela | Finalidade | Dados sensíveis (coluna: classe) | Quem lê | Retenção |
|---|---|---|---|---|
| `quotes` | Cotações com versões, enviadas ao cliente. | `notes`: observação | quem tem a oportunidade da cotação no alcance e `green_crm_view` | **a definir**: Enquanto a oportunidade existir. Hoje não há expurgo: a exclusão é lógica (`deleted`) e o dado fica no banco. |
| `quote_options` | Opções de plano de uma cotação: valor, vidas, rede e hospitais. | `lives_qty`: vidas; `preferred_hospital_notes`: vidas; `network_notes`: observação; `pros`: observação; `cons`: observação; `monthly_value`: financeiro | o mesmo da cotação | **a definir**: Enquanto a cotação existir. Hoje não há expurgo: a exclusão é lógica (`deleted`) e o dado fica no banco. |
| `sales` | Contrato vendido: valor, vigência, consultor e implantação. | `sale_value`: financeiro; `notes`: observação | quem tem a venda no alcance de vendas ou de financeiro; a observação comercial sai só com alcance de carteira | **a definir**: Prazo contratual, fiscal e de comissionamento. Hoje não há expurgo: a exclusão é lógica (`deleted`) e o dado fica no banco. |
| `commission_installments` | Parcelas de comissão previstas e recebidas por venda. | `notes`: observação | quem tem a venda no alcance de vendas ou de financeiro e `green_crm_view_commissions` | **a definir**: Prazo fiscal e contábil. Hoje não há expurgo: a exclusão é lógica (`deleted`) e o dado fica no banco. |
| `sale_implantation_checklist` | Itens que precisam estar prontos para o contrato entrar em vigor. | `notes`: observação | quem tem a venda no alcance; a observação do item só para quem tem `green_crm_manage_sales` | **a definir**: Enquanto a venda existir. Hoje não há expurgo: a exclusão é lógica (`deleted`) e o dado fica no banco. |
| `financial_operations` | Chave de operação que impede a mesma baixa ou ajuste de entrar duas vezes. | nenhum | ninguém pela API; só leitura interna para repetir a resposta de uma operação | **a definir**: Período contábil das baixas. Hoje não há expurgo: a exclusão é lógica (`deleted`) e o dado fica no banco. |
| `commission_grades` | Grades de comissão por parceiro. | nenhum | `green_crm_view_commissions` | **em vigor**: Cadastro de negócio, com versões e inativação. |
| `commission_grade_versions` | Versões e vigência de cada grade. | nenhum | `green_crm_view_commissions` | **em vigor**: Cadastro de negócio, com versões. |
| `commission_rules` | Regras de comissão por operadora, plano, tipo e faixa de vidas. | nenhum | `green_crm_view_commissions` | **em vigor**: Cadastro de negócio, com versões. |
| `commission_rule_installments` | Percentual e prazo de cada parcela de uma regra. | nenhum | `green_crm_view_commissions` | **em vigor**: Cadastro de negócio, com versões. |
| `ad_campaigns` | Gasto e resultado declarados por campanha, para custo por lead e retorno. | nenhum | `green_crm_view_marketing` (listas e retorno); detalhe e edição com `green_crm_manage_settings` | **a definir**: Prazo contábil do gasto. Hoje não há expurgo: a exclusão é lógica (`deleted`) e o dado fica no banco. |
| `ad_sets` | Gasto e resultado declarados por conjunto de anúncios. | nenhum | o mesmo de campanhas | **a definir**: Prazo contábil do gasto. Hoje não há expurgo: a exclusão é lógica (`deleted`) e o dado fica no banco. |
| `ads` | Gasto e resultado declarados por anúncio. | nenhum | o mesmo de campanhas | **a definir**: Prazo contábil do gasto. Hoje não há expurgo: a exclusão é lógica (`deleted`) e o dado fica no banco. |

### Acessos e segredos

| Tabela | Finalidade | Dados sensíveis (coluna: classe) | Quem lê | Retenção |
|---|---|---|---|---|
| `profiles` | Pessoas que entram no sistema: identidade, cargo, alcance e situação. | `first_name`: pessoa; `last_name`: pessoa; `email`: contato | a própria pessoa; administradores; nome em listas e trilhas de quem alcança o registro | **a definir**: Enquanto a pessoa for ou tiver sido responsável por algum registro: a conta é desativada, não apagada. Hoje não há expurgo: a exclusão é lógica (`deleted`) e o dado fica no banco. |
| `local_credentials` | Hash da senha no modo de acesso local (desenvolvimento e demonstração). Em produção o login é do Supabase. | `password_hash`: segredo | ninguém pela API; só a rota de login | **em vigor**: Um hash por pessoa, substituído a cada troca de senha. |
| `access_roles` | Cargos: conjunto de permissões e alcance. | nenhum | administradores | **em vigor**: Cadastro de acesso, exclusão lógica; a exclusão fica na auditoria. |
| `access_exceptions` | Permissão concedida a uma pessoa fora do cargo, com validade e motivo. | `reason`: observação | administradores | **a definir**: Revogadas ficam como histórico de quem concedeu e por quê. Hoje não há expurgo: a exclusão é lógica (`deleted`) e o dado fica no banco. |
| `teams` | Equipes comerciais e regra de rodízio. | nenhum | quem gerencia ou participa da equipe; administradores | **em vigor**: Cadastro de negócio, exclusão lógica. |
| `team_members` | Quem está em cada equipe, desde quando, e se gerencia. | nenhum | quem gerencia ou participa da equipe; administradores | **em vigor**: Vínculos encerrados ficam com a data de saída. |
| `password_vault` | Acessos a sistemas de terceiros guardados pela equipe (portais de operadoras). | `system_url`: segredo; `login_username`: segredo; `encrypted_password`: segredo; `notes`: segredo | dono; quem recebeu acesso; o conteúdo só por `green_crm_reveal_passwords`, e cada revelação e cópia fica na auditoria. A senha é cifrada com AES-256-GCM e as chaves vêm do ambiente, nunca do banco | **a definir**: Enquanto o acesso for usado; a senha cifrada continua até a exclusão. Hoje não há expurgo: a exclusão é lógica (`deleted`) e o dado fica no banco. |
| `password_vault_access` | Quem recebeu acesso a cada senha compartilhada. | nenhum | dono da senha e administradores do cofre | **em vigor**: Acompanha a senha. |

### Meta e importação

| Tabela | Finalidade | Dados sensíveis (coluna: classe) | Quem lê | Retenção |
|---|---|---|---|---|
| `meta_raw_leads` | Lead do Facebook como a Meta enviou, para reprocessar e auditar a entrada. | `full_name`: pessoa; `phone_original`: contato; `phone_normalized`: contato; `email`: contato; `extra_fields`: vidas; `raw_payload`: vidas; `process_message`: observação | `green_meta_leads_view`; nome, telefone, e-mail e campos extras só com `green_meta_leads_contacts` ou com a oportunidade no alcance; o payload bruto não sai por nenhuma rota | **a definir**: Proposta: reduzir o payload bruto depois de processado (por exemplo, 90 dias), mantendo o vínculo com a oportunidade. Hoje não há expurgo: a exclusão é lógica (`deleted`) e o dado fica no banco. |
| `meta_webhook_events` | Fila de eventos do webhook da Meta: identificador do lead, tentativas e erro. | nenhum | ninguém pela API além de contagens e códigos | **proposta**: Proposta: apagar concluídos depois de 90 dias. Só guarda identificadores e códigos, sem dado de pessoa. |
| `meta_sync_runs` | Execuções da sincronização manual e do resultado. | nenhum | `green_meta_leads_view` | **proposta**: Proposta: manter 12 meses. |
| `import_batches` | Lote de planilha importado: arquivo, totais e decisão sobre repetição. | `decision_reason`: observação | quem tem permissão de importar | **a definir**: Histórico do que entrou e por quem. Hoje não há expurgo: a exclusão é lógica (`deleted`) e o dado fica no banco. |
| `import_rows` | Cada linha da planilha importada e o que aconteceu com ela, para conferir e auditar a carga. | `raw_json`: pessoa; `error_message`: observação; `warning_message`: observação | quem tem permissão de importar (`GET /api/imports/:id`) | **a definir**: Proposta: reduzir o conteúdo original depois da conferência da carga. Hoje não há expurgo: a exclusão é lógica (`deleted`) e o dado fica no banco. |
| `import_previews` | Prévia da planilha antes de confirmar: o que seria criado, atualizado ou ignorado. | `rows`: pessoa | só a pessoa que enviou | **em vigor**: Uma prévia não confirmada por pessoa: a seguinte a substitui; ao confirmar, as linhas são apagadas (`rows` vira vazio). |

### Auditoria e operação

| Tabela | Finalidade | Dados sensíveis (coluna: classe) | Quem lê | Retenção |
|---|---|---|---|---|
| `audit_logs` | Trilha de quem mudou o quê: de/para dos campos auditados, sem senhas nem conteúdo do cofre. | `old_data`: auditoria; `new_data`: auditoria | `green_crm_view_audit`, dentro do alcance do registro; sem carteira a trilha da venda sai sem as observações; histórico de acessos só de administradores | **a definir**: Só de acréscimo para a API e o worker (migração 0021). Expurgo, se houver, é do dono do banco. Proposta: prazo mínimo para apurar responsabilidade, definido com o responsável. |
| `worker_heartbeats` | Sinal de vida do processador da fila. | nenhum | contagens e idade, em `/health/worker` e na tela da Meta | **em vigor**: Uma linha por processo, sobrescrita a cada rodada. |

### Cadastros e configuração

| Tabela | Finalidade | Dados sensíveis (coluna: classe) | Quem lê | Retenção |
|---|---|---|---|---|
| `settings` | Parâmetros do sistema: prazos, itens de implantação, formulários da Meta. | nenhum | quem usa o CRM lê prazos e itens; alterar exige `green_crm_manage_settings`, e a mudança fica na auditoria | **em vigor**: Cadastro técnico. |
| `sources` | Origens de lead (site, indicação, Facebook Lead Ads…). | nenhum | quem usa o CRM | **em vigor**: Cadastro de negócio, exclusão lógica. |
| `lead_statuses` | Etapas do funil. | nenhum | quem usa o CRM | **em vigor**: Cadastro de negócio; etapa em uso só é inativada com destino. |
| `operators` | Operadoras de plano de saúde. | nenhum | quem usa o CRM | **em vigor**: Cadastro de negócio, exclusão lógica. |
| `plans` | Planos de cada operadora. | nenhum | quem usa o CRM | **em vigor**: Cadastro de negócio, exclusão lógica. |

### Fora do schema `green`

| Onde | Finalidade | Dados | Retenção |
|---|---|---|---|
| `green_migrations.applied` | Versões de migração aplicadas, para o `/health` recusar um banco desatualizado. | operacional | Permanente, sem dado de pessoa. |

## Decisões pendentes com o responsável por privacidade

1. **Base de tratamento** de cada finalidade acima (execução de contrato, procedimentos preliminares, legítimo interesse, consentimento…).
2. **Prazo de retenção** das 26 tabelas marcadas como *a definir* ou *proposta*: `clients`, `client_contacts`, `leads`, `lead_lives`, `interactions`, `tasks`, `lead_transfers`, `duplicate_reviews`, `quotes`, `quote_options`, `sales`, `commission_installments`, `sale_implantation_checklist`, `financial_operations`, `ad_campaigns`, `ad_sets`, `ads`, `profiles`, `access_exceptions`, `password_vault`, `meta_raw_leads`, `meta_webhook_events`, `meta_sync_runs`, `import_batches`, `import_rows`, `audit_logs`.
3. **Pedidos de titulares** (acesso, correção, eliminação, portabilidade): não há rotina nem tela. Hoje só o dono do banco consegue atender, à mão. Definir o procedimento antes de dados reais.
4. **Contato do cliente para o financeiro**: o perfil financeiro lê telefone e e-mail do cliente na venda. O plano pede "identificação mínima"; o G42 restringiu vidas e observações, não contatos.
5. **Exportação** (`green_crm_export`): inclui vidas e observações de tudo o que a pessoa alcança; cada exportação fica na auditoria, só com os nomes dos filtros.
6. **Retenção dos backups**: um backup guarda o que já foi eliminado do banco até expirar. O prazo vale tanto para o do provedor quanto para qualquer arquivo manual do ensaio de recuperação (`docs/RECUPERACAO.md`).

## Cópias do dado

- **Backup do provedor** (Supabase): cópia integral, com o mesmo prazo de retenção do plano contratado. Eliminar um dado do banco não o tira dos backups antes de eles expirarem.
- **Planilhas exportadas** pelas pessoas: fora do controle do sistema.
- **Logs de aplicação**: só método, rota sem parâmetros, status e códigos. Nenhum dado de pessoa, corpo, cabeçalho ou token (G41).
- **Telemetria e pacote web**: sem dado de pessoa nem segredo (G41).

## Como o acesso é restringido (e provado)

- Alcance por domínio (carteira, vendas, financeiro) e permissões por ação, decididos no servidor (`apps/api/src/access.ts`, `packages/db/src/services/scope.ts`).
- Papéis do banco com o mínimo (`green_api`, `green_worker`), RLS em toda tabela e auditoria só de acréscimo (G41, `tests/integration/g41-papeis-banco.test.ts`).
- Varredura de marcas sentinela por perfil em toda rota de leitura: `tests/integration/g42-privacidade.test.ts`.
- Segredos do cofre cifrados; chave só no ambiente; ensaio de restauração e de rotação: `docs/RECUPERACAO.md`.

