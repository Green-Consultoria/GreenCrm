# Diferenças conhecidas em relação ao legado

Referência: revisão em `referencia/REVISAO`. "Corrigido" = o novo se comporta de outra forma de propósito.
"Mantido" = o comportamento do PHP foi reproduzido, mas merece uma decisão sua.

| ID | Situação | O que o PHP faz | O que o Green novo faz |
|---|---|---|---|
| D-001 | Corrigido (crítico para migrar) | Várias telas chamam `green_crm_install_or_update()` a cada requisição; `seeds.sql` marca `deleted=1` em operadoras com id fora de 1–6 e origens fora de 1–7. | Semente roda uma vez e nunca apaga. **Na migração, conferir operadoras/origens excluídas indevidamente.** |
| D-002 | Corrigido | Salvar lead apaga documento, razão social e contato do cliente achado por duplicidade, e zera as notas do cliente. | Campo vazio não apaga dado existente; notas do cliente não são sobrescritas. |
| D-003 | Corrigido | Editar lead apaga o follow-up agendado (o formulário não envia o campo). | Mantém o follow-up quando não é enviado. |
| D-004 | Corrigido | Salvar plano falha (coluna inexistente `plan_name`, sem `operator_id`). | Plano exige operadora e é salvo. |
| D-005 | Mantido | As flags "gerenciar leads", "gerenciar vendas", "gerenciar comissões" e "gerenciar configurações" (fora anúncios) existem na tela de permissões, mas não são conferidas: basta ser da equipe. | Igual. Decidir se devem passar a bloquear. |
| D-006 | Corrigido | Cada clique em "Converter em venda" numa cotação aceita cria outra venda. | Recusa a segunda conversão enquanto houver venda não cancelada da mesma cotação. |
| D-007 | Mantido | Recalcular comissões recria a agenda inteira, inclusive parcelas que já foram recebidas (o previsto passa a contar em dobro). | Igual. **Recomendado rever antes de produção.** |
| D-008 | Mantido | Cancelar uma venda não cancela as parcelas de comissão. | Igual. Decidir se deve cancelar. |
| D-009 | Corrigido | Cancelar parcela pela lista apaga a observação dela. | Mantém a observação. |
| D-010 | Corrigido | Venda com "cliente rápido" que falha na validação deixa o cliente criado sem venda, e sem código. | Tudo numa transação; o cliente criado recebe `CLI-AAAA-000000`. |
| D-011 | Corrigido | No modal "Gerar comissões", "Gerar padrão por multiplicador" esvazia a tabela e não recria as linhas (clona a primeira linha depois de apagá-la). | Recria as parcelas pelo multiplicador. |
| D-012 | Diferença visual | Datas em campo de texto dd/mm/aaaa; buscas com select2; listas com appTable. | Campo de data nativo do navegador, busca com lista própria e tabela própria (busca, ordenação, paginação, Excel em CSV, impressão). |
| D-013 | Corrigido | Na importação XLSX/XLS, célula de data no formato padrão do Excel chega como m/d/aaaa e é lida como dia/mês (data inválida); valores formatados com separador de milhar americano são mal convertidos. Uma única prévia fica na sessão, sem impedir dupla confirmação; o nome do cliente sem documento apaga o documento existente. | Lê o valor bruto da célula; a prévia pertence ao usuário e só confirma uma vez; documento existente é mantido. |
| D-014 | Diferença visual | Data do follow-up de reajuste pedida por `prompt()`; o sistema abre no painel do RISE. | Janela com campo de data (padrão hoje + 7); o sistema abre no Green Dashboard. |
| D-015 | Corrigido | Em Reajustes, a venda de fidelidade mais próxima do lead pode ser uma cancelada com a mesma data da válida. | Só considera vendas não canceladas/estornadas. |
| D-016 | Mantido | No painel, "Comissões por parceiro/grade" e "por operadora" ignoram os filtros; a competência não soma como recebidas as parcelas "Divergente". No ROI por venda, a comissão prevista inclui parcelas canceladas/estornadas. | Igual. Decidir se devem filtrar e excluir canceladas. |
| D-017 | Mantido (segurança) | Acesso marcado como "Privado" no cofre aparece e pode ser revelado por qualquer pessoa com a permissão: o campo só é gravado. | Igual. **Recomendado restringir ao responsável e ao admin antes de produção** (decisão sua). |
| D-018 | Corrigido | Senhas cifradas com o encrypter do Rise; a senha revelada aparece num aviso de 10 s. | AES-256-GCM com chave versionada fora do banco (`VAULT_KEYS`) e rotação (`pnpm vault:rotate`). Segredos legados precisam da chave original na migração. A senha revelada aparece numa janela de 10 s. |
| D-019 | Corrigido | Lead do Meta que casa com cliente existente (telefone/e-mail) renomeia o cliente, volta o tipo para "não informado", substitui os dados do contato principal (campo vazio apaga) e as observações do lead. Clientes criados assim ficam sem código. | Preenche só o que estiver vazio; não renomeia nem apaga. Cliente novo recebe `CLI-AAAA-000000`. |
| D-020 | Não portado | A configuração `green_meta_mock_payload` faz a sincronização ler um JSON (ou arquivo do servidor) no lugar da Graph API. | Não existe. Os testes usam uma Graph API simulada local; `META_GRAPH_BASE_URL` é recusada em produção. |
| D-021 | Mudança necessária | Usuários e permissões vinham do RISE: a permissão era do **papel** e valia para todos que o tinham. | Tela própria "Usuários e permissões" (só administrador), com as mesmas 12 opções, marcadas **por pessoa**. A migração copia as permissões do papel para cada pessoa. A conta de acesso é criada no Supabase Auth e ligada pelo ID. Se precisar editar por papel, é uma função nova a decidir. |
