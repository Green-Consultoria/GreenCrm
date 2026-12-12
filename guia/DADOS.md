# Banco legado

Colunas iniciais dos CREATE em Database/install.sql. Aplicar também ALTER, seeds, índices e ajustes dos instaladores antes de definir o esquema final. Não usar esta lista isoladamente para gerar DDL.

| ID | Tabela | Origem | Colunas iniciais |
|---|---|---|---|
| D01 | green_clients | crm L1 | id, client_type, name, legal_name, document_type, document_number, status, notes, created_at, updated_at, created_by, updated_by, deleted |
| D02 | green_client_contacts | crm L25 | id, client_id, name, role, phone_original, phone_normalized, email, is_primary, created_at, updated_at, created_by, updated_by, deleted |
| D03 | green_operators | crm L49 | id, name, normalized_name, aliases, status, created_at, updated_at, created_by, updated_by, deleted |
| D04 | green_lead_statuses | crm L65 | id, title, sort, is_final, is_won, is_lost, created_at, updated_at, created_by, updated_by, deleted |
| D05 | green_sources | crm L81 | id, title, created_at, updated_at, created_by, updated_by, deleted |
| D06 | green_leads | crm L93 | id, lead_code, client_id, source_id, source_lead_id, status_id, temperature, owner_id, current_operator_id, current_plan_name, lives_qty, ages_text, renewal_month, current_paid_value, proposed_value, region, preferred_hospital_text, notes, lost_reason, next_followup_at, created_at, updated_at, created_by, updated_by, deleted |
| D07 | green_interactions | crm L130 | id, lead_id, interaction_type, subject, description, created_by, updated_by, created_at, updated_at, deleted |
| D08 | green_lead_lives | crm L147 | id, lead_id, name, age, birth_date, relationship, created_by, updated_by, created_at, updated_at, deleted |
| D09 | green_tasks | crm L167 | id, lead_id, title, due_date, responsible_id, status, notes, created_by, updated_by, created_at, updated_at, deleted |
| D10 | green_audit_logs | crm L187 | id, entity_type, entity_id, action, old_data, new_data, user_id, created_at, deleted |
| D11 | green_plans | crm L203 | id, operator_id, name, normalized_name, product_type, accommodation, coparticipation, status, created_at, updated_at, deleted |
| D12 | green_quotes | crm L225 | id, quote_code, lead_id, status, valid_until, selected_option_id, created_by, updated_by, created_at, updated_at, deleted |
| D13 | green_quote_options | crm L244 | id, quote_id, operator_id, plan_id, plan_name, monthly_value, lives_qty, accommodation, coparticipation, economy_amount, economy_percent, hospital_match, highlight_label, network_notes, pros, cons, is_selected, created_by, updated_by, created_at, updated_at, deleted |
| D14 | green_sales | crm L283 | id, sale_code, lead_id, client_id, operator_id, plan_id, plan_name, sale_date, sale_value, total_commission_multiplier, bonus_amount, legacy_total, implantation_date, fidelity_until, contract_number, consultant_id, status, implantation_status, notes, created_by, updated_by, created_at, updated_at, deleted |
| D15 | green_commission_installments | crm L324 | id, sale_id, installment_no, commission_type, due_month, due_year, due_date, base_amount, commission_rate, expected_amount, legacy_rate, legacy_amount, legacy_month_name, received_amount, paid_at, payment_method, status, notes, created_by, updated_by, created_at, updated_at, deleted |
| D16 | green_sale_implantation_checklist | crm L361 | id, sale_id, item_key, title, status, completed_at, completed_by, notes, created_at, updated_at, created_by, updated_by, deleted |
| D17 | green_import_batches | crm L382 | id, file_name, source_type, imported_by, total_rows, success_rows, error_rows, created_at, updated_at, deleted |
| D18 | green_import_rows | crm L399 | id, batch_id, row_number, raw_json, action, entity_type, target_id, error_message, warning_message, created_at, updated_at, deleted |
| D19 | green_password_vault | crm L465 | id, title, category, system_url, login_username, encrypted_password, notes, owner_user_id, visibility_scope, last_rotated_at, created_by, updated_by, created_at, updated_at, deleted |
| D20 | green_ad_campaigns | crm L488 | id, external_id, name, objective, status, spend, impressions, reach, clicks, leads, cpl, ctr, sales_count, expected_commission, roi, last_synced_at, created_at, updated_at, created_by, updated_by, deleted |
| D21 | green_ad_sets | crm L516 | id, campaign_id, external_id, name, status, spend, impressions, reach, clicks, leads, cpl, ctr, sales_count, expected_commission, roi, last_synced_at, created_at, updated_at, created_by, updated_by, deleted |
| D22 | green_ads | crm L544 | id, adset_id, campaign_id, external_id, name, creative_thumb_url, status, spend, impressions, reach, clicks, leads, cpl, ctr, sales_count, expected_commission, roi, last_synced_at, created_at, updated_at, created_by, updated_by, deleted |
| D23 | green_commission_grades | crm L613 | id, name, partner_name, description, status, created_by, updated_by, created_at, updated_at, deleted |
| D24 | green_commission_grade_versions | crm L631 | id, grade_id, version_name, valid_from, valid_until, status, notes, source_file_name, created_by, updated_by, created_at, updated_at, deleted |
| D25 | green_commission_rules | crm L653 | id, grade_id, grade_version_id, operator_id, operator_name_text, plan_id, product_name, product_type, lives_range_text, total_multiplier, notes, status, created_by, updated_by, created_at, updated_at, deleted |
| D26 | green_commission_rule_installments | crm L681 | id, rule_id, installment_no, installment_label, commission_rate, due_offset_months, notes, created_at, updated_at, deleted |
| D27 | green_meta_raw_leads | meta_leads L1 | id, facebook_lead_id, facebook_page_id, facebook_form_id, facebook_ad_id, facebook_campaign_id, facebook_adset_id, form_name, campaign_name, ad_name, full_name, phone_original, phone_normalized, email, region, extra_fields, raw_payload, facebook_created_time, green_client_id, green_lead_id, process_status, process_message, imported_at, updated_at, deleted |
| D28 | green_meta_sync_runs | meta_leads L36 | id, started_at, finished_at, status, processed, created, updated, duplicate_updates, errors, message |
| D29 | green_meta_webhook_events | meta_leads L52 | id, leadgen_id, page_id, form_id, ad_id, created_time, status, attempts, available_at, locked_at, processed_at, last_http_status, last_error_code, created_at, updated_at |