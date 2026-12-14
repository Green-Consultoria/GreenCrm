# G02 · Rotas antigas e onde cada uma vive hoje

Gerado de `progresso/itens.json` (evidências de `npm run evidencias`). A coluna do meio são as chamadas
que o teste de cada ID precisou fazer no Green novo. A ação principal e o destino após salvar de cada
tela estão em [G02.md](G02.md).

| ID | Rota antiga (controlador) | Correspondência observada | Arquivo | Estado |
|---|---|---|---|---|
| R001 | `GET /green_crm/ (Green::index)` | `GET /green_crm, GET /api/dashboard` | `apps/web/src/pages/dashboard.tsx` | validado |
| R002 | `GET /green_crm/index (Green::index)` | `GET /green_crm/index` | `apps/web/src/app.tsx` | validado |
| R003 | `POST /green_crm/dashboard_data (Green::dashboard_data)` | `GET /api/dashboard` | `apps/api/src/routes/management.ts` | validado |
| R004 | `GET /green_crm/renewals (Green_renewals::index)` | `GET /green_crm/renewals` | `apps/web/src/pages/renewals.tsx` | validado |
| R005 | `POST /green_crm/renewals_list_data (Green_renewals::list_data)` | `GET /api/renewals` | `apps/api/src/routes/management.ts` | validado |
| R006 | `POST /green_crm/create_renewal_followup (Green_renewals::create_renewal_followup)` | `POST /api/renewals/followup` | `apps/api/src/routes/management.ts` | validado |
| R007 | `GET /green_crm/data_quality (Green_data_quality::index)` | `GET /green_crm/data_quality` | `apps/web/src/pages/data-quality.tsx` | validado |
| R008 | `POST /green_crm/data_quality_list_data (Green_data_quality::list_data)` | `GET /api/data-quality` | `apps/api/src/routes/management.ts` | validado |
| R009 | `GET /green_crm/kanban (Green_kanban::index)` | `GET /green_crm/kanban, GET /api/kanban` | `apps/web/src/pages/kanban.tsx` | validado |
| R010 | `POST /green_crm/update_lead_status (Green_kanban::update_lead_status)` | `POST /api/kanban/move` | `apps/api/src/routes/tasks.ts` | validado |
| R011 | `GET /green_crm/leads (Green_leads::index)` | `GET /green_crm/leads` | `apps/web/src/pages/leads.tsx` | validado |
| R012 | `POST /green_crm/leads_list_data (Green_leads::list_data)` | `GET /api/leads` | `apps/api/src/routes/leads.ts` | validado |
| R013 | `POST /green_crm/lead_modal_form (Green_leads::modal_form)` | `GET /api/leads/:id/form` | `apps/web/src/pages/lead-modals.tsx` | validado |
| R014 | `POST /green_crm/save_lead (Green_leads::save)` | `POST /api/leads` | `apps/api/src/routes/leads.ts` | validado |
| R015 | `POST /green_crm/delete_lead (Green_leads::delete)` | `DELETE /api/leads/:id` | `apps/api/src/routes/leads.ts` | validado |
| R016 | `GET /green_crm/lead/(:num) (Green_leads::view/$1)` | `GET /green_crm/lead/:id, GET /api/leads/:id` | `apps/web/src/pages/lead-record.tsx` | validado |
| R017 | `POST /green_crm/contact_modal_form (Green_leads::contact_modal_form)` | `GET /api/leads/:id` | `apps/web/src/pages/lead-modals.tsx` | validado |
| R018 | `POST /green_crm/save_contact (Green_leads::save_contact)` | `POST /api/contacts` | `apps/api/src/routes/leads.ts` | validado |
| R019 | `POST /green_crm/delete_contact (Green_leads::delete_contact)` | `DELETE /api/contacts/:id` | `apps/api/src/routes/leads.ts` | validado |
| R020 | `POST /green_crm/life_modal_form (Green_leads::life_modal_form)` | `GET /api/leads/:id` | `apps/web/src/pages/lead-modals.tsx` | validado |
| R021 | `POST /green_crm/save_life (Green_leads::save_life)` | `POST /api/leads/:id/lives` | `apps/api/src/routes/leads.ts` | validado |
| R022 | `POST /green_crm/interaction_modal_form (Green_leads::interaction_modal_form)` | `GET /api/leads/:id` | `apps/web/src/pages/lead-modals.tsx` | validado |
| R023 | `POST /green_crm/save_interaction (Green_leads::save_interaction)` | `POST /api/leads/:id/interactions` | `apps/api/src/routes/leads.ts` | validado |
| R024 | `POST /green_crm/task_modal_form (Green_leads::task_modal_form)` | `GET /api/leads/:id` | `apps/web/src/pages/lead-modals.tsx` | validado |
| R025 | `POST /green_crm/save_task (Green_leads::save_task)` | `POST /api/leads/:id/tasks` | `apps/api/src/routes/leads.ts` | validado |
| R026 | `POST /green_crm/complete_task (Green_leads::complete_task)` | `POST /api/tasks/:id/complete` | `apps/api/src/routes/leads.ts` | validado |
| R027 | `GET /green_crm/sales (Green_sales::index)` | `GET /green_crm/sales` | `apps/web/src/pages/sales.tsx` | validado |
| R028 | `POST /green_crm/sales_list_data (Green_sales::list_data)` | `GET /api/sales` | `apps/api/src/routes/commerce.ts` | validado |
| R029 | `POST /green_crm/sale_modal_form (Green_sales::modal_form)` | `GET /api/sales/form` | `apps/web/src/pages/sales.tsx` | validado |
| R030 | `POST /green_crm/import_modal_form (Green_imports::modal_form)` | `GET /api/sales` | `apps/web/src/pages/import-modal.tsx` | validado |
| R031 | `POST /green_crm/import_preview (Green_imports::preview)` | `POST /api/imports/preview` | `apps/api/src/routes/imports.ts` | validado |
| R032 | `POST /green_crm/confirm_import (Green_imports::confirm)` | `POST /api/imports/preview/:uuid/confirm` | `apps/api/src/routes/imports.ts` | validado |
| R033 | `GET /green_crm/import_report/(:num) (Green_imports::report/$1)` | `GET /green_crm/import_report/:id, GET /api/imports/:id` | `apps/web/src/pages/import-modal.tsx` | validado |
| R034 | `GET /green_crm/search_leads (Green_sales::search_leads)` | `GET /api/sales/search-leads` | `apps/api/src/routes/commerce.ts` | validado |
| R035 | `POST /green_crm/search_leads (Green_sales::search_leads)` | `POST /api/sales/search-leads` | `apps/api/src/routes/commerce.ts` | validado |
| R036 | `GET /green_crm/search_clients (Green_sales::search_clients)` | `GET /api/sales/search-clients` | `apps/api/src/routes/commerce.ts` | validado |
| R037 | `POST /green_crm/search_clients (Green_sales::search_clients)` | `POST /api/sales/search-clients` | `apps/api/src/routes/commerce.ts` | validado |
| R038 | `POST /green_crm/save_sale (Green_sales::save)` | `POST /api/sales` | `apps/api/src/routes/commerce.ts` | validado |
| R039 | `POST /green_crm/cancel_sale (Green_sales::cancel)` | `POST /api/sales/:id/cancel` | `apps/api/src/routes/commerce.ts` | validado |
| R040 | `POST /green_crm/commission_preview (Green_sales::commission_preview)` | `POST /api/sales/preview-commission` | `apps/api/src/routes/commerce.ts` | validado |
| R041 | `POST /green_crm/recalculate_commission (Green_sales::recalculate_commission)` | `POST /api/sales/:id/recalculate` | `apps/api/src/routes/commerce.ts` | validado |
| R042 | `POST /green_crm/convert_lead_to_sale (Green_sales::convert_lead_to_sale)` | `GET /api/sales/form` | `apps/web/src/pages/sales.tsx` | validado |
| R043 | `GET /green_crm/sale_implantation_checklist/(:num) (Green_sales::sale_implantation_checklist/$1)` | `GET /api/sales/:id/checklist` | `apps/api/src/routes/commerce.ts` | validado |
| R044 | `POST /green_crm/update_implantation_item (Green_sales::update_implantation_item)` | `POST /api/checklist/:id` | `apps/api/src/routes/commerce.ts` | validado |
| R045 | `GET /green_crm/quotes (Green_quotes::index)` | `GET /green_crm/quotes` | `apps/web/src/pages/quotes.tsx` | validado |
| R046 | `POST /green_crm/quotes_list_data (Green_quotes::list_data)` | `GET /api/quotes` | `apps/api/src/routes/commerce.ts` | validado |
| R047 | `GET /green_crm/quote/(:num) (Green_quotes::view/$1)` | `GET /green_crm/quote/:id, GET /api/quotes/:id` | `apps/web/src/pages/quotes.tsx` | validado |
| R048 | `POST /green_crm/quote_modal_form (Green_quotes::modal_form)` | `GET /api/quotes` | `apps/web/src/pages/quotes.tsx` | validado |
| R049 | `POST /green_crm/quote_option_modal_form (Green_quotes::option_modal_form)` | `GET /api/quotes/:id` | `apps/web/src/pages/quotes.tsx` | validado |
| R050 | `POST /green_crm/save_quote (Green_quotes::save)` | `POST /api/quotes` | `apps/api/src/routes/commerce.ts` | validado |
| R051 | `POST /green_crm/save_quote_option (Green_quotes::save_option)` | `POST /api/quote-options` | `apps/api/src/routes/commerce.ts` | validado |
| R052 | `POST /green_crm/delete_quote_option (Green_quotes::delete_option)` | `DELETE /api/quote-options/:id` | `apps/api/src/routes/commerce.ts` | validado |
| R053 | `POST /green_crm/select_quote_option (Green_quotes::select_option)` | `POST /api/quote-options/:id/select` | `apps/api/src/routes/commerce.ts` | validado |
| R054 | `POST /green_crm/send_quote (Green_quotes::mark_as_sent)` | `POST /api/quotes/:id/send` | `apps/api/src/routes/commerce.ts` | validado |
| R055 | `POST /green_crm/accept_quote (Green_quotes::accept)` | `POST /api/quotes/:id/accept` | `apps/api/src/routes/commerce.ts` | validado |
| R056 | `POST /green_crm/convert_selected_quote_option_to_sale (Green_quotes::convert_selected_to_sale)` | `POST /api/quotes/:id/convert` | `apps/api/src/routes/commerce.ts` | validado |
| R057 | `GET /green_crm/commissions (Green_commissions::index)` | `GET /green_crm/commissions` | `apps/web/src/pages/commissions.tsx` | validado |
| R058 | `POST /green_crm/commissions_list_data (Green_commissions::list_data)` | `GET /api/commissions` | `apps/api/src/routes/commerce.ts` | validado |
| R059 | `POST /green_crm/commissions_summary_data (Green_commissions::summary_data)` | `GET /api/commissions/summary` | `apps/api/src/routes/commerce.ts` | validado |
| R060 | `POST /green_crm/commission_generation_modal_form (Green_commissions::generation_modal_form)` | `GET /api/sales/:id/commissions` | `apps/web/src/pages/sales.tsx` | validado |
| R061 | `POST /green_crm/generate_commissions (Green_commissions::generate)` | `POST /api/commissions/generate` | `apps/api/src/routes/commerce.ts` | validado |
| R062 | `POST /green_crm/commission_payment_modal_form (Green_commissions::payment_modal_form)` | `GET /api/commissions` | `apps/web/src/pages/commissions.tsx` | validado |
| R063 | `POST /green_crm/save_commission_payment (Green_commissions::save_payment)` | `POST /api/commissions/:id/payment` | `apps/api/src/routes/commerce.ts` | validado |
| R064 | `POST /green_crm/cancel_commission (Green_commissions::cancel)` | `POST /api/commissions/:id/cancel` | `apps/api/src/routes/commerce.ts` | validado |
| R065 | `POST /green_crm/mark_as_reversed (Green_commissions::mark_as_reversed)` | `POST /api/commissions/:id/reverse` | `apps/api/src/routes/commerce.ts` | validado |
| R066 | `POST /green_crm/create_commission_adjustment (Green_commissions::create_adjustment)` | `POST /api/commissions/adjustment` | `apps/api/src/routes/commerce.ts` | validado |
| R067 | `GET /green_crm/commission_grades (Green_commission_grades::index)` | `GET /green_crm/commission_grades` | `apps/web/src/pages/grades.tsx` | validado |
| R068 | `POST /green_crm/commission_grades_list_data (Green_commission_grades::grades_list_data)` | `GET /api/grades` | `apps/api/src/routes/grades.ts` | validado |
| R069 | `POST /green_crm/commission_grade_modal_form (Green_commission_grades::commission_grade_modal_form)` | `GET /api/grades` | `apps/web/src/pages/grades.tsx` | validado |
| R070 | `POST /green_crm/save_commission_grade (Green_commission_grades::save_grade)` | `POST /api/grades` | `apps/api/src/routes/grades.ts` | validado |
| R071 | `POST /green_crm/inactivate_commission_grade (Green_commission_grades::inactivate_grade)` | `POST /api/grades/:id/inactivate` | `apps/api/src/routes/grades.ts` | validado |
| R072 | `GET /green_crm/commission_grade/(:num) (Green_commission_grades::view/$1)` | `GET /green_crm/commission_grade/:id` | `apps/web/src/pages/grades.tsx` | validado |
| R073 | `POST /green_crm/commission_versions_list_data (Green_commission_grades::versions_list_data)` | `GET /api/grades/:id` | `apps/api/src/routes/grades.ts` | validado |
| R074 | `POST /green_crm/commission_version_modal_form (Green_commission_grades::commission_version_modal_form)` | `GET /api/grades/:id` | `apps/web/src/pages/grades.tsx` | validado |
| R075 | `POST /green_crm/save_commission_version (Green_commission_grades::save_version)` | `POST /api/grade-versions` | `apps/api/src/routes/grades.ts` | validado |
| R076 | `POST /green_crm/duplicate_commission_version (Green_commission_grades::duplicate_version)` | `POST /api/grade-versions/:id/duplicate` | `apps/api/src/routes/grades.ts` | validado |
| R077 | `POST /green_crm/inactivate_commission_version (Green_commission_grades::inactivate_version)` | `POST /api/grade-versions/:id/inactivate` | `apps/api/src/routes/grades.ts` | validado |
| R078 | `GET /green_crm/commission_grade_version/(:num) (Green_commission_grades::version/$1)` | `GET /green_crm/commission_grade_version/:id` | `apps/web/src/pages/grades.tsx` | validado |
| R079 | `POST /green_crm/commission_rules_list_data (Green_commission_grades::rules_list_data)` | `GET /api/grade-versions/:id` | `apps/api/src/routes/grades.ts` | validado |
| R080 | `POST /green_crm/commission_rule_modal_form (Green_commission_grades::commission_rule_modal_form)` | `GET /api/grade-rules/:id` | `apps/api/src/routes/grades.ts` | validado |
| R081 | `POST /green_crm/save_commission_rule (Green_commission_grades::save_rule)` | `POST /api/grade-rules` | `apps/api/src/routes/grades.ts` | validado |
| R082 | `POST /green_crm/delete_commission_rule (Green_commission_grades::delete_rule)` | `DELETE /api/grade-rules/:id` | `apps/api/src/routes/grades.ts` | validado |
| R083 | `POST /green_crm/inactivate_commission_rule (Green_commission_grades::inactivate_rule)` | `POST /api/grade-rules/:id/inactivate` | `apps/api/src/routes/grades.ts` | validado |
| R084 | `GET /green_crm/tasks (Green_tasks::index)` | `GET /green_crm/tasks` | `apps/web/src/pages/tasks.tsx` | validado |
| R085 | `POST /green_crm/tasks_list_data (Green_tasks::list_data)` | `GET /api/tasks` | `apps/api/src/routes/tasks.ts` | validado |
| R086 | `POST /green_crm/task_general_modal_form (Green_tasks::modal_form)` | `GET /api/tasks/options` | `apps/web/src/pages/tasks.tsx` | validado |
| R087 | `POST /green_crm/save_general_task (Green_tasks::save_general_task)` | `POST /api/tasks` | `apps/api/src/routes/tasks.ts` | validado |
| R088 | `POST /green_crm/update_task_status (Green_tasks::update_status)` | `POST /api/tasks/:id/status` | `apps/api/src/routes/tasks.ts` | validado |
| R089 | `POST /green_crm/delete_task (Green_tasks::delete)` | `DELETE /api/tasks/:id` | `apps/api/src/routes/tasks.ts` | validado |
| R090 | `GET /green_crm/passwords (Green_passwords::index)` | `GET /green_crm/passwords` | `apps/web/src/pages/passwords.tsx` | validado |
| R091 | `POST /green_crm/passwords_list_data (Green_passwords::list_data)` | `GET /api/passwords` | `apps/api/src/routes/passwords.ts` | validado |
| R092 | `POST /green_crm/password_modal_form (Green_passwords::modal_form)` | `GET /api/passwords/:id` | `apps/web/src/pages/passwords.tsx` | validado |
| R093 | `POST /green_crm/save_password (Green_passwords::save)` | `POST /api/passwords` | `apps/api/src/routes/passwords.ts` | validado |
| R094 | `POST /green_crm/reveal_password (Green_passwords::reveal)` | `POST /api/passwords/:id/reveal` | `apps/api/src/routes/passwords.ts` | validado |
| R095 | `POST /green_crm/log_copy_password (Green_passwords::log_copy)` | `POST /api/passwords/:id/copy` | `apps/api/src/routes/passwords.ts` | validado |
| R096 | `POST /green_crm/delete_password (Green_passwords::delete)` | `DELETE /api/passwords/:id` | `apps/api/src/routes/passwords.ts` | validado |
| R097 | `GET /green_crm/ad_campaigns (Green_ads::campaigns)` | `GET /green_crm/ad_campaigns` | `apps/web/src/pages/ads.tsx` | validado |
| R098 | `POST /green_crm/campaigns_list_data (Green_ads::campaigns_list_data)` | `GET /api/ads/campaign` | `apps/api/src/routes/management.ts` | validado |
| R099 | `GET /green_crm/ad_sets (Green_ads::ad_sets)` | `GET /green_crm/ad_sets` | `apps/web/src/pages/ads.tsx` | validado |
| R100 | `POST /green_crm/ad_sets_list_data (Green_ads::ad_sets_list_data)` | `GET /api/ads/adset` | `apps/api/src/routes/management.ts` | validado |
| R101 | `GET /green_crm/ads (Green_ads::ads)` | `GET /green_crm/ads` | `apps/web/src/pages/ads.tsx` | validado |
| R102 | `POST /green_crm/ads_list_data (Green_ads::ads_list_data)` | `GET /api/ads/ad` | `apps/api/src/routes/management.ts` | validado |
| R103 | `GET /green_crm/roi (Green_ads::roi)` | `GET /green_crm/roi` | `apps/web/src/pages/ads.tsx` | validado |
| R104 | `POST /green_crm/roi_list_data (Green_ads::roi_list_data)` | `GET /api/ads/roi` | `apps/api/src/routes/management.ts` | validado |
| R105 | `POST /green_crm/ad_modal_form (Green_ads::ad_modal_form)` | `GET /api/ads/campaign/:id` | `apps/web/src/pages/ads.tsx` | validado |
| R106 | `POST /green_crm/save_ad (Green_ads::save_ad)` | `POST /api/ads/campaign, POST /api/ads/adset, POST /api/ads/ad` | `apps/api/src/routes/management.ts` | validado |
| R107 | `POST /green_crm/delete_ad (Green_ads::delete_ad)` | `DELETE /api/ads/ad/:id` | `apps/api/src/routes/management.ts` | validado |
| R108 | `GET /green_crm/settings/statuses (Green_settings::statuses)` | `GET /green_crm/settings/statuses` | `apps/web/src/pages/settings.tsx` | validado |
| R109 | `GET /green_crm/settings/operators (Green_settings::operators)` | `GET /green_crm/settings/operators` | `apps/web/src/pages/settings.tsx` | validado |
| R110 | `GET /green_crm/settings/plans (Green_settings::plans)` | `GET /green_crm/settings/plans` | `apps/web/src/pages/settings.tsx` | validado |
| R111 | `POST /green_crm/statuses_list_data (Green_settings::statuses_list_data)` | `GET /api/settings/statuses` | `apps/api/src/routes/catalog.ts` | validado |
| R112 | `POST /green_crm/status_modal_form (Green_settings::status_modal_form)` | `GET /api/settings/statuses` | `apps/web/src/pages/settings.tsx` | validado |
| R113 | `POST /green_crm/save_status (Green_settings::save_status)` | `POST /api/settings/statuses` | `apps/api/src/routes/catalog.ts` | validado |
| R114 | `POST /green_crm/operators_list_data (Green_settings::operators_list_data)` | `GET /api/settings/operators` | `apps/api/src/routes/catalog.ts` | validado |
| R115 | `POST /green_crm/operator_modal_form (Green_settings::operator_modal_form)` | `GET /api/settings/operators` | `apps/web/src/pages/settings.tsx` | validado |
| R116 | `POST /green_crm/save_operator (Green_settings::save_operator)` | `POST /api/settings/operators` | `apps/api/src/routes/catalog.ts` | validado |
| R117 | `POST /green_crm/plans_list_data (Green_settings::plans_list_data)` | `GET /api/settings/plans` | `apps/api/src/routes/catalog.ts` | validado |
| R118 | `POST /green_crm/plan_modal_form (Green_settings::plan_modal_form)` | `GET /api/settings/plans` | `apps/web/src/pages/settings.tsx` | validado |
| R119 | `POST /green_crm/save_plan (Green_settings::save_plan)` | `POST /api/settings/plans` | `apps/api/src/routes/catalog.ts` | validado |
| R120 | `GET /green_meta_leads/webhook (Meta_webhook::index)` | `GET /green_meta_leads/webhook` | `apps/api/src/routes/meta.ts` | validado |
| R121 | `POST /green_meta_leads/webhook (Meta_webhook::index)` | `POST /green_meta_leads/webhook` | `apps/api/src/routes/meta.ts` | validado |
| R122 | `GET /green_meta_leads/ (Green_meta_leads::index)` | `GET /green_meta_leads` | `apps/web/src/pages/meta.tsx` | validado |
| R123 | `GET /green_meta_leads/index (Green_meta_leads::index)` | `GET /green_meta_leads/index` | `apps/web/src/app.tsx` | validado |
| R124 | `POST /green_meta_leads/list_data (Green_meta_leads::list_data)` | `GET /api/meta/leads` | `apps/api/src/routes/meta.ts` | validado |
| R125 | `POST /green_meta_leads/lead_modal_form (Green_meta_leads::lead_modal_form)` | `GET /api/meta/leads/:id` | `apps/web/src/pages/meta.tsx` | validado |
| R126 | `POST /green_meta_leads/sync (Green_meta_leads::sync)` | `POST /api/meta/sync` | `apps/api/src/routes/meta.ts` | validado |
| R127 | `POST /green_meta_leads/reprocess (Green_meta_leads::reprocess)` | `POST /api/meta/reprocess` | `apps/api/src/routes/meta.ts` | validado |
| R128 | `GET /green_meta_leads/settings (Green_meta_leads::settings)` | `GET /green_meta_leads/settings` | `apps/web/src/pages/meta.tsx` | validado |
| R129 | `POST /green_meta_leads/save_settings (Green_meta_leads::save_settings)` | `POST /api/meta/settings` | `apps/api/src/routes/meta.ts` | validado |
