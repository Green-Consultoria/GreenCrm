# Índice de interfaces

Extração estática parcial de Views. Abrir cada arquivo para completar rótulos, valores condicionais, scripts, filtros, ordem, permissões, estados e efeitos. crm corresponde a Green_crm e meta_leads a Green_meta_leads.

## V01 · crm / dashboard_cards.php

Ver conteúdo dinâmico no PHP.

## V02 · crm / ficha_lead.php

Textos e colunas · Informações capa, Informações filtradas, Nome, Cargo/função, Telefone, Email, Principal, Ações, Idade, Data nascimento, Parentesco, Código, Status, Validade, Opção selecionada, Data venda, Operadora, Plano, Valor, Implantação, Fidelidade, Competencia, Venda, Tipo, Esperado, Recebido, Data, Assunto, Descricao, Usuario, Título, Vencimento, Responsável, Entidade, Acao, Antes, Depois

Ações e destinos · leads, lead_modal_form, quote_modal_form, interaction_modal_form, task_modal_form, sale_modal_form, contact_modal_form, life_modal_form

## V03 · crm / implantation_checklist.php

Textos e colunas · Item, Status, Nota, Conclusão, Ação

## V04 · crm / importar_modal.php

Textos e colunas · Arquivo

Campos · file

Ações e destinos · import_preview

## V05 · crm / importar_preview.php

Textos e colunas · Linha, Cliente, Documento, Operadora original, Operadora normalizada, Plano original, Plano normalizado, Valor venda, Data venda, Implantacao, Fidelidade, Comissao total, Bonus, Total legado, Parcelas detectadas, Total esperado calculado, Total legado informado, Diferenca, Acao prevista, Erros, Avisos

## V06 · crm / importar_relatorio.php

Textos e colunas · Relatorio de importacao, Linha, Acao, Entidade, ID, Erro, Aviso

## V07 · crm / index.php

Textos e colunas · Green Dashboard, Período início, Período fim, Origem, Consultor, Operadora, Status, Temperatura

Campos · date_from, date_to, source_id, consultant_id, operator_id, status_id, temperature

Ações e destinos · leads, lead_modal_form, sale_modal_form, import_modal_form, renewals

## V08 · crm / kanban.php

Textos e colunas · Funil

Ações e destinos · lead_modal_form, leads, lead/, interaction_modal_form, task_modal_form, quote_modal_form, sale_modal_form

## V09 · crm / lista_ad_campaigns.php

Textos e colunas · Anúncios — Campanhas, Status, Busca

Campos · status, search

Ações e destinos · ad_modal_form, ad_sets, ads, roi

## V10 · crm / lista_ad_sets.php

Textos e colunas · Anúncios — Conjuntos, Campanha, Status, Busca

Campos · campaign_id, status, search

Ações e destinos · ad_modal_form, ad_campaigns, ads

## V11 · crm / lista_ads.php

Textos e colunas · Anúncios — Criativos, Campanha, Status, Busca

Campos · campaign_id, status, search

Ações e destinos · ad_modal_form, ad_campaigns, ad_sets

## V12 · crm / lista_commission_grades.php

Textos e colunas · Grades de comissão

Ações e destinos · commission_grade_modal_form

## V13 · crm / lista_commissions.php

Textos e colunas · Comissões, ">R$ 0,00

Campos · only_overdue, only_divergent

## V14 · crm / lista_data_quality.php

Textos e colunas · Dados Pendentes

## V15 · crm / lista_leads.php

Textos e colunas · Clientes / Capa comercial, Cod Cliente, Nome, CPF/CNPJ, Telefone, Email, Status, Temperatura, Origem, Operadora, Plano, Qtd de vidas, Idades, Mes de reajuste, Valor pago (min), Valor pago (max), Valor proposta (min), Valor proposta (max), Regiao, Hospital de preferencia, Observacoes, Busca geral

Campos · client_code, client_name, document_number, phone, email, status_id, temperature, source_id, operator_id, plan, lives_qty, ages, renewal_month, current_paid_min, current_paid_max, proposed_min, proposed_max, region, hospital, notes, search

Ações e destinos · lead_modal_form

## V16 · crm / lista_passwords.php

Textos e colunas · Banco de senhas, Categoria, Responsável, Busca

Campos · category, owner_user_id, search

Ações e destinos · password_modal_form

## V17 · crm / lista_quotes.php

Textos e colunas · Cotações

Ações e destinos · quote_modal_form, sales

## V18 · crm / lista_renewals.php

Textos e colunas · Reajustes

Campos · renewal_month, operator_id, status_id, temperature, consultant_id, fidelity_days, only_without_future_task, only_without_recent_contact

## V19 · crm / lista_sales.php

Textos e colunas · Vendas

Ações e destinos · import_modal_form, sale_modal_form

## V20 · crm / lista_tasks.php

Textos e colunas · Tarefas e lembretes, Responsável, Status, Prioridade, Vencimento, Busca

Campos · responsible_id, status, priority, due_filter, search

Ações e destinos · task_general_modal_form

## V21 · crm / modal_ad.php

Textos e colunas · ID externo (Meta), Status, Campanha, Conjunto, Thumb do criativo (URL), Métricas (preenchimento manual / futura API), Investimento (R$), Leads, Impressões, Alcance, Cliques, CPL (R$), CTR (%), Vendas vinculadas, Comissão prevista (R$), ROI

Campos · id, type, name, external_id, status, campaign_id, adset_id, creative_thumb_url, spend, leads, impressions, reach, clicks, cpl, ctr, sales_count, expected_commission, roi

Ações e destinos · save_ad

## V22 · crm / modal_commission_generation.php

Textos e colunas · Multiplicador total, Parcela, Competência, Ano, Percentual, Valor esperado, Tipo, Observação

Campos · sale_id, installment_no[], due_month[], due_year[], commission_rate[], expected_amount[], commission_type[], notes[]

Ações e destinos · generate_commissions

## V23 · crm / modal_commission_grade.php

Textos e colunas · Nome, Parceiro, Descrição, Status

Campos · id, name, partner_name, description, status

Ações e destinos · save_commission_grade

## V24 · crm / modal_commission_grade_version.php

Textos e colunas · Nome da versão, Vigência início, Vigência fim, Arquivo/origem, Observações, Status

Campos · id, grade_id, version_name, valid_from, valid_until, source_file_name, notes, status

Ações e destinos · save_commission_version

## V25 · crm / modal_commission_payment.php

Textos e colunas · Valor desta baixa, Pago em, Forma, Notas

Campos · id, received_amount, paid_at, payment_method, notes

Ações e destinos · save_commission_payment

## V26 · crm / modal_commission_rule.php

Textos e colunas · Operadora (cadastrada), Operadora (texto livre), Plano (cadastrado), Produto/linha, Tipo de produto, Faixa de vidas, Comissão total (multiplicador), Observações, Status, Distribuição das parcelas, Nº, Label, Percentual, Offset (meses), Observação

Campos · id, grade_version_id, operator_id, operator_name_text, plan_id, product_name, product_type, lives_range_text, total_multiplier, notes, status, installment_no[], installment_label[], commission_rate[], due_offset_months[], installment_notes[]

Ações e destinos · save_commission_rule

## V27 · crm / modal_contact.php

Textos e colunas · Nome, Cargo/função, Telefone, Email, Principal

Campos · id, lead_id, client_id, name, role, phone, email, is_primary

Ações e destinos · save_contact

## V28 · crm / modal_interaction.php

Textos e colunas · Tipo, Assunto, Descricao

Campos · lead_id, interaction_type, subject, description

Ações e destinos · save_interaction

## V29 · crm / modal_lead.php

Textos e colunas · Dados do cliente, Cod Cliente, Tipo, CPF/CNPJ, Nome, Razao social, Contatos, WhatsApp/Telefone, Email, Comercial, Origem, ID origem, Status, Temperatura, Plano atual / necessidade, Operadora atual, Plano atual, Tipo de plano desejado, Qtd vidas, Idades, Mes reajuste, Valor pago, Valor proposta, Regiao, Hospital de preferencia, Observacoes

Campos · id, client_id, client_code, client_type, document_number, name, legal_name, phone, email, source_id, source_lead_id, status_id, temperature, current_operator_id, current_plan_name, desired_plan_type, lives_qty, ages_text, renewal_month, current_paid_value, proposed_value, region, preferred_hospital_text, notes

Ações e destinos · save_lead

## V30 · crm / modal_life.php

Textos e colunas · Nome, Idade, Nascimento, Parentesco

Campos · id, lead_id, name, age, birth_date, relationship

Ações e destinos · save_life

## V31 · crm / modal_operator.php

Textos e colunas · Nome, Aliases, Status

Campos · id, name, aliases, status

Ações e destinos · save_operator

## V32 · crm / modal_password.php

Textos e colunas · Nome do acesso, Categoria, Responsável, Sistema / URL, Usuário / Login, Senha, Visibilidade, Observações

Campos · id, title, category, owner_user_id, system_url, login_username, password, visibility_scope, notes

Ações e destinos · save_password

## V33 · crm / modal_plan.php

Textos e colunas · Nome, Status

Campos · id, name, status

Ações e destinos · save_plan

## V34 · crm / modal_quote.php

Textos e colunas · Lead ID, Status, Valida ate, Observações, Opção inicial da cotação, Operadora, Plano, Plano texto, Valor mensal, Vidas, Tipo de produto, Acomodação, Etiqueta, Coparticipação, Sim, Hospital preferido, Atende, Rede/hospitais, Hospital de preferência, Pontos positivos, Pontos negativos

Campos · id, lead_id, status, valid_until, notes, operator_id, plan_id, plan_name, monthly_value, lives_qty, product_type, accommodation, highlight_label, coparticipation, hospital_match, network_notes, preferred_hospital_notes, pros, cons

Ações e destinos · save_quote, quote

## V35 · crm / modal_quote_option.php

Textos e colunas · Operadora, Plano, Plano livre, Valor mensal, Vidas, Tipo de produto, Acomodação, Etiqueta, Coparticipação, Sim, Hospital preferido, Atende, Rede/hospitais, Hospital de preferência, Pontos positivos, Pontos negativos

Campos · option_id, quote_id, operator_id, plan_id, plan_name, monthly_value, lives_qty, product_type, accommodation, highlight_label, coparticipation, hospital_match, network_notes, preferred_hospital_notes, pros, cons

Ações e destinos · save_quote_option

## V36 · crm / modal_sale.php

Textos e colunas · Buscar lead, Buscar cliente, Cliente rapido, Operadora, Consultor, Plano, Plano livre, Data da venda, Valor da venda, Data de implantacao, Fidelidade ate, Contrato/proposta, Grade de comissão, Bônus manual, Multiplicador manual, Status, Implantacao, Observacoes, Checklist implantação

Campos · id, quote_id, quote_option_id, lead_id, client_id, quick_client_name, quick_client_phone, quick_client_email, quick_client_document, operator_id, consultant_id, plan_id, plan_name, sale_date, sale_value, implantation_date, fidelity_until, contract_number, commission_grade_id, bonus_amount, total_commission_multiplier, status, implantation_status, notes

Ações e destinos · save_sale, search_leads, search_clients, commission_preview, update_implantation_item

## V37 · crm / modal_status.php

Textos e colunas · Titulo, Ordem, Flags

Campos · id, title, sort, is_final, is_won, is_lost

Ações e destinos · save_status

## V38 · crm / modal_task.php

Textos e colunas · Lead, Título, Descrição, Vencimento, Prioridade, Responsável, Status, Observações

Campos · id, lead_id, title, description, due_date, priority, responsible_id, status, notes

## V39 · crm / partials/dashboard_management.php

Textos e colunas · Status, Leads, Origem, Operadora, Vendas, Valor, Competencia, Prevista, Recebida, Grade, Parceiro, Venda, Cliente, Progresso, Acao, Fidelidade, Follow-up, Tarefa, Vencimento, Responsavel

Ações e destinos · sale_modal_form, lead/

## V40 · crm / partials/pending_commissions.php

Textos e colunas · Comissoes a receber, Competencia, Cliente, Venda, Esperado, Status

## V41 · crm / partials/recent_leads.php

Textos e colunas · Leads recentes, Lead, Cliente, Status, Temperatura, Operadora, Acao

Ações e destinos · lead_modal_form

## V42 · crm / partials/recent_sales.php

Textos e colunas · Vendas recentes, Venda, Cliente, Operadora, Valor, Status

## V43 · crm / permissions.php

Textos e colunas · Green CRM:, ">

## V44 · crm / quote_comparison.php

Ações e destinos · quotes, quote_option_modal_form, lead/, sales

## V45 · crm / roi_por_venda.php

Textos e colunas · Anúncios — ROI por venda

Ações e destinos · ad_campaigns, ads

## V46 · crm / settings_operators.php

Textos e colunas · Configuracoes Green

Ações e destinos · operator_modal_form, settings/statuses, settings/operators, settings/plans

## V47 · crm / settings_plans.php

Textos e colunas · Configuracoes Green

Ações e destinos · plan_modal_form, settings/statuses, settings/operators, settings/plans

## V48 · crm / settings_statuses.php

Textos e colunas · Configuracoes Green

Ações e destinos · status_modal_form, settings/statuses, settings/operators, settings/plans

## V49 · crm / view_commission_grade.php

Ações e destinos · commission_grades, commission_version_modal_form

## V50 · crm / view_commission_grade_version.php

Ações e destinos · commission_grade/, commission_rule_modal_form

## V51 · meta_leads / index.php

Textos e colunas · Trafego Pago / Facebook Leads

## V52 · meta_leads / modal_lead.php

Textos e colunas · Lead capturado &mdash; Facebook Lead Ads, Nome, Telefone, Email, Região, Campanha, Anúncio, Formulário, Facebook Lead ID, Capturado em, Status do processamento, Lead no Green CRM, Outros campos do formulário

Ações e destinos · lead/

## V53 · meta_leads / permissions.php

Textos e colunas · Leads Facebook:, Visualizar leads do Facebook, Executar sincronização

Campos · green_meta_leads_view, green_meta_leads_sync

## V54 · meta_leads / settings.php

Textos e colunas · Configurações &mdash; Leads Facebook, Versão da Graph API, Form IDs, Janela de busca (dias)

Campos · green_meta_form_ids, green_meta_since_days

Ações e destinos · save_settings