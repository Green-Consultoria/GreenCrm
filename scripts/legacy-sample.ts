/**
 * Massa sintética no formato de uma exportação MySQL do Green CRM antigo, para ensaiar a migração.
 * Nenhum dado real. Uso: pnpm legacy:sample --saida .tmp/legado-sintetico.sql
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { encryptCi4 } from "../packages/db/src/migration/legacy-format";

/** Chave artificial, válida somente para esta massa. */
export const SAMPLE_LEGACY_KEY = "chave-artificial-do-sistema-antigo-0123456789";
export const SAMPLE_SECRET = "senha-sintetica-do-portal";

type Cell = string | number | null;
type Row = Record<string, Cell>;

const ESCAPES: Record<string, string> = { "\\": "\\\\", "'": "\\'", '"': '\\"', "\n": "\\n", "\r": "\\r", "\0": "\\0", "\u001a": "\\Z" };
const literal = (value: Cell) =>
  value === null ? "NULL" : typeof value === "number" ? String(value) : `'${Array.from(value, (c) => ESCAPES[c] ?? c).join("")}'`;

function serialize(value: Record<string, string>): string {
  const text = (s: string) => `s:${Buffer.byteLength(s)}:"${s}";`;
  return `a:${Object.keys(value).length}:{${Object.entries(value).map(([k, v]) => text(k) + text(v)).join("")}}`;
}

export interface SampleOptions {
  /** Acrescenta um histórico de um lead que não existe. */
  orphan?: boolean;
}

export function buildLegacySample(options: SampleOptions = {}): string {
  const at = "2026-03-10 09:30:00";
  const base = { created_at: at, updated_at: at, created_by: 1, updated_by: 1, deleted: 0 };
  const stamped = { created_at: at, updated_at: at, deleted: 0 };

  const tables: Record<string, Row[]> = {
    users: [
      { id: 1, first_name: "Admin", last_name: "Legado", email: "admin@legado.example.test", user_type: "staff", is_admin: 1, role_id: 0, password: "HASH-QUE-NAO-PODE-SAIR", status: "active", deleted: 0 },
      { id: 5, first_name: "Carla", last_name: "Consultora", email: "Carla@legado.example.test", user_type: "staff", is_admin: 0, role_id: 2, password: "HASH-QUE-NAO-PODE-SAIR", status: "active", deleted: 0 },
      { id: 9, first_name: "Portal", last_name: "Cliente", email: "portal@legado.example.test", user_type: "client", is_admin: 0, role_id: 0, password: "HASH-QUE-NAO-PODE-SAIR", status: "active", deleted: 0 },
      { id: 12, first_name: "Antigo", last_name: "Vendedor", email: "antigo@legado.example.test", user_type: "staff", is_admin: 0, role_id: 2, password: "HASH-QUE-NAO-PODE-SAIR", status: "inactive", deleted: 1 },
    ],
    roles: [{ id: 2, title: "Consultor", permissions: serialize({ green_crm_view: "1", green_crm_manage_sales: "", green_crm_manage_commission_grades: "", green_crm_view_passwords: "1", ticket: "all" }), deleted: 0 }],
    settings: [
      { setting_name: "green_meta_form_ids", setting_value: "900000000000001", deleted: 0 },
      { setting_name: "green_meta_since_days", setting_value: "45", deleted: 0 },
      { setting_name: "green_meta_mock_payload", setting_value: "C:/arquivo-que-nao-deve-ser-lido.json", deleted: 0 },
      { setting_name: "app_title", setting_value: "Outro sistema", deleted: 0 },
    ],

    green_operators: [
      { id: 1, name: "AMIL", normalized_name: "AMIL", aliases: "AML", status: "Ativo", ...base },
      { id: 3, name: "BRADESCO", normalized_name: "BRADESCO", aliases: "", status: "Ativo", ...base },
      // Caso D-001: o instalador antigo excluía operadoras criadas pela equipe.
      { id: 9, name: "OPERADORA DO INTERIOR", normalized_name: "OPERADORA DO INTERIOR", aliases: null, status: "Ativo", ...base, deleted: 1 },
    ],
    green_lead_statuses: [
      { id: 1, title: "Novo", sort: 1, is_final: 0, is_won: 0, is_lost: 0, ...base },
      { id: 3, title: "Em atendimento", sort: 3, is_final: 0, is_won: 0, is_lost: 0, ...base },
      { id: 10, title: "Vendido", sort: 10, is_final: 1, is_won: 1, is_lost: 0, ...base },
      { id: 11, title: "Perdido", sort: 11, is_final: 1, is_won: 0, is_lost: 1, ...base },
    ],
    green_sources: [
      { id: 1, title: "Manual", ...base },
      { id: 5, title: "Meta Ads", ...base },
      { id: 8, title: "Facebook Lead Ads", ...base },
    ],
    green_clients: [
      { id: 1, client_code: "CLI-2026-000001", client_type: "PF", name: "Joana Sintética", legal_name: null, document_type: "CPF", document_number: "00000000000", status: "Ativo", notes: "Aspas 'simples' e \"duplas\", barra \\ e\nsegunda linha; DROP TABLE x; -- texto, não é SQL 😀", ...base },
      { id: 2, client_code: "CLI-2026-000002", client_type: "PJ", name: "Padaria Exemplo", legal_name: "Padaria Exemplo LTDA", document_type: "CNPJ", document_number: "00000000000000", status: "Ativo", notes: null, ...base },
      { id: 4, client_code: "CLI-2026-000004", client_type: "NAO_INFORMADO", name: "Marcos do Anúncio", legal_name: null, document_type: "NAO_INFORMADO", document_number: null, status: "Ativo", notes: "", ...base },
    ],
    green_client_contacts: [
      { id: 1, client_id: 1, name: "Joana", role: null, phone_original: "(62) 98000-0001", phone_normalized: "62980000001", email: "joana@example.test", is_primary: 1, ...base },
      { id: 2, client_id: 2, name: "Pedro", role: "Sócio", phone_original: "62980000002", phone_normalized: "62980000002", email: null, is_primary: 1, ...base },
      { id: 3, client_id: 4, name: "Marcos", role: null, phone_original: "62980000004", phone_normalized: "62980000004", email: null, is_primary: 1, ...base },
    ],
    green_plans: [{ id: 1, operator_id: 1, name: "S750", normalized_name: "S750", product_type: "PME", accommodation: "Apartamento", coparticipation: 1, status: "Ativo", ...stamped }],
    green_leads: [
      { id: 1, lead_code: "LD-2026-000001", client_id: 1, source_id: 1, source_lead_id: null, status_id: 10, temperature: "quente", owner_id: 5, current_operator_id: 1, current_plan_name: "Antigo", lives_qty: 2, ages_text: "30, 32", renewal_month: 5, current_paid_value: "1200.50", proposed_value: "999.90", region: "Goiânia", preferred_hospital_text: null, notes: "Indicação", lost_reason: null, next_followup_at: "2026-04-01 14:00:00", ...base },
      { id: 2, lead_code: "LD-2026-000002", client_id: 2, source_id: 1, source_lead_id: null, status_id: 3, temperature: "morno", owner_id: 12, current_operator_id: 9, current_plan_name: null, lives_qty: 8, ages_text: null, renewal_month: null, current_paid_value: null, proposed_value: null, region: null, preferred_hospital_text: null, notes: null, lost_reason: null, next_followup_at: null, ...base, created_by: 12 },
      { id: 4, lead_code: "LD-2026-000004", client_id: 4, source_id: 8, source_lead_id: "880000000000001", campaign_id: "770000000000001", adset_id: null, ad_id: null, meta_form_id: "900000000000001", status_id: 1, temperature: "", owner_id: null, current_operator_id: null, current_plan_name: null, lives_qty: null, ages_text: null, renewal_month: null, current_paid_value: null, proposed_value: null, region: "Anápolis", preferred_hospital_text: null, notes: "Origem: Facebook Lead Ads", lost_reason: null, next_followup_at: "0000-00-00 00:00:00", ...base },
      { id: 6, lead_code: "LD-2026-000006", client_id: 1, source_id: 1, source_lead_id: null, status_id: 11, temperature: "frio", owner_id: 5, current_operator_id: 3, current_plan_name: null, lives_qty: 1, ages_text: null, renewal_month: null, current_paid_value: null, proposed_value: null, region: null, preferred_hospital_text: null, notes: null, lost_reason: "Preço", next_followup_at: null, ...base, deleted: 1 },
    ],
    green_interactions: [
      { id: 1, lead_id: 1, interaction_type: "system", subject: "Lead criado", description: null, ...base },
      { id: 2, lead_id: 1, interaction_type: "call", subject: "Ligação", description: "Retornar em abril", ...base },
      ...(options.orphan ? [{ id: 3, lead_id: 999, interaction_type: "system", subject: "Histórico sem lead", description: null, ...base }] : []),
    ],
    green_lead_lives: [{ id: 1, lead_id: 1, name: "Titular", age: 30, birth_date: "1996-02-29", relationship: "Titular", ...base }],
    green_commission_grades: [{ id: 1, name: "Tabela Sintética", partner_name: "Parceiro Exemplo", description: null, status: "Ativa", ...base }],
    green_commission_grade_versions: [{ id: 1, grade_id: 1, version_name: "2026", valid_from: "2026-01-01", valid_until: "0000-00-00", status: "Ativa", notes: null, source_file_name: null, ...base }],
    green_commission_rules: [{ id: 1, grade_id: 1, grade_version_id: 1, operator_id: 1, operator_name_text: null, plan_id: 1, product_name: "PME", product_type: "PME", lives_range_text: "2 a 29", total_multiplier: "3.0000", notes: null, status: "Ativo", ...base }],
    green_commission_rule_installments: [
      { id: 1, rule_id: 1, installment_no: 1, installment_label: "1ª", commission_rate: "1.0000", due_offset_months: 0, notes: null, ...stamped },
      { id: 2, rule_id: 1, installment_no: 2, installment_label: "2ª", commission_rate: "2.0000", due_offset_months: 1, notes: null, ...stamped },
    ],
    green_quotes: [{ id: 1, quote_code: "COT-2026-000001", lead_id: 1, client_id: 1, status: "Aceita", valid_until: "2026-04-30", selected_option_id: 2, notes: null, ...base }],
    green_quote_options: [
      { id: 1, quote_id: 1, operator_id: 3, plan_id: null, plan_name: "Nacional", product_type: "PME", monthly_value: "1500.00", lives_qty: 2, accommodation: "Enfermaria", coparticipation: 0, economy_amount: null, economy_percent: null, hospital_match: 0, highlight_label: null, network_notes: null, preferred_hospital_notes: null, pros: null, cons: null, is_selected: 0, ...base },
      { id: 2, quote_id: 1, operator_id: 1, plan_id: 1, plan_name: "S750", product_type: "PME", monthly_value: "999.90", lives_qty: 2, accommodation: "Apartamento", coparticipation: 1, economy_amount: "200.60", economy_percent: "16.71", hospital_match: 1, highlight_label: "Melhor custo", network_notes: "Rede local", preferred_hospital_notes: null, pros: "Preço", cons: null, is_selected: 1, ...base },
    ],
    green_sales: [
      { id: 1, sale_code: "VD-2026-000001", lead_id: 1, quote_id: 1, quote_option_id: 2, client_id: 1, operator_id: 1, plan_id: 1, plan_name: "S750", sale_date: "2026-03-15", sale_value: "999.90", total_commission_multiplier: "3.0000", commission_grade_id: 1, commission_grade_version_id: 1, commission_status: "gerada", bonus_amount: null, legacy_total: null, implantation_date: "2026-04-01", fidelity_until: "2027-03-31", contract_number: "CT-1", consultant_id: 5, status: "Implantada", implantation_status: "implantada", notes: null, ...base },
      { id: 2, sale_code: "VD-2026-000002", lead_id: null, quote_id: null, quote_option_id: null, client_id: 2, operator_id: 9, plan_id: null, plan_name: "Regional", sale_date: "2026-02-10", sale_value: "4321.07", total_commission_multiplier: null, commission_grade_id: null, commission_grade_version_id: null, commission_status: null, bonus_amount: "150.00", legacy_total: "4471.07", implantation_date: null, fidelity_until: null, contract_number: null, consultant_id: 12, status: "Vendida", implantation_status: "pendente", notes: null, ...base },
      { id: 3, sale_code: "VD-2026-000003", lead_id: null, quote_id: null, quote_option_id: null, client_id: 4, operator_id: 3, plan_id: null, plan_name: null, sale_date: "2026-02-20", sale_value: "0.10", total_commission_multiplier: null, commission_grade_id: null, commission_grade_version_id: null, commission_status: null, bonus_amount: null, legacy_total: null, implantation_date: null, fidelity_until: null, contract_number: null, consultant_id: 5, status: "Cancelada", implantation_status: "cancelada", notes: null, ...base },
    ],
    green_commission_installments: [
      { id: 1, sale_id: 1, commission_rule_id: 1, installment_no: 1, installment_label: "1ª", commission_type: "comissao", due_month: 3, due_year: 2026, due_date: "2026-03-15", base_amount: "999.90", commission_rate: "1.0000", expected_amount: "999.90", received_amount: "999.90", paid_at: "2026-03-20 11:00:00", payment_method: "PIX", status: "Recebido", notes: null, ...base },
      { id: 2, sale_id: 1, commission_rule_id: 1, installment_no: 2, installment_label: "2ª", commission_type: "comissao", due_month: 4, due_year: 2026, due_date: "2026-04-15", base_amount: "999.90", commission_rate: "2.0000", expected_amount: "1999.80", received_amount: "0.10", paid_at: null, payment_method: null, status: "Parcial", notes: "Conferir", ...base },
      { id: 3, sale_id: 2, commission_rule_id: null, installment_no: 1, installment_label: null, commission_type: "bonus", due_month: 3, due_year: 2026, due_date: null, base_amount: "4321.07", commission_rate: null, expected_amount: "150.00", received_amount: "0.00", paid_at: null, payment_method: null, status: "Previsto", notes: null, ...base },
    ],
    green_sale_implantation_checklist: [{ id: 1, sale_id: 1, item_key: "contrato", title: "Contrato assinado", status: "concluido", completed_at: at, completed_by: 5, notes: null, ...base }],
    green_tasks: [
      { id: 1, lead_id: 1, client_id: 1, sale_id: null, title: "Retorno", description: null, due_date: "2026-04-01 14:00:00", responsible_id: 5, priority: "alta", status: "aberta", notes: null, ...base },
      { id: 2, lead_id: null, client_id: 2, sale_id: 2, title: "Cobrar documentos", description: null, due_date: null, responsible_id: 12, priority: "media", status: "Concluida", notes: null, ...base },
    ],
    green_audit_logs: [{ id: 1, entity_type: "lead", entity_id: 1, action: "status_changed", old_data: '{"status_id":3}', new_data: '{"status_id":10}', user_id: 5, created_at: at, deleted: 0 }],
    green_import_batches: [{ id: 1, file_name: "vendidos-sintetico.xlsx", source_type: "crm_vendidos", imported_by: 1, total_rows: 1, success_rows: 1, error_rows: 0, ...stamped }],
    green_import_rows: [{ id: 1, batch_id: 1, row_number: 2, raw_json: '{"nome":"Padaria Exemplo"}', action: "created", entity_type: "sale", target_id: 2, error_message: null, warning_message: null, ...stamped }],
    green_password_vault: [
      { id: 1, title: "Portal da operadora", category: "Operadora", system_url: "https://portal.example.test", login_username: "corretora", encrypted_password: encryptCi4(SAMPLE_SECRET, SAMPLE_LEGACY_KEY), notes: null, owner_user_id: 5, visibility_scope: "team", last_rotated_at: at, ...base },
      { id: 2, title: "Acesso desativado", category: null, system_url: null, login_username: null, encrypted_password: null, notes: null, owner_user_id: 1, visibility_scope: "private", last_rotated_at: null, ...base, deleted: 1 },
    ],
    green_ad_campaigns: [{ id: 1, external_id: "770000000000001", name: "Campanha Sintética", objective: "LEADS", status: "active", spend: "850.00", impressions: 12000, reach: 9000, clicks: 300, leads: 1, cpl: "850.00", ctr: "2.5000", sales_count: 0, expected_commission: null, roi: null, last_synced_at: null, ...base }],
    green_ad_sets: [{ id: 1, campaign_id: 1, external_id: "760000000000001", name: "Conjunto", status: "active", spend: "850.00", ...base }],
    green_ads: [{ id: 1, adset_id: 1, campaign_id: 1, external_id: "750000000000001", name: "Anúncio", creative_thumb_url: null, status: "paused", spend: "850.00", ...base }],
    green_meta_raw_leads: [
      { id: 1, facebook_lead_id: "880000000000001", facebook_page_id: "780000000000001", facebook_form_id: "900000000000001", campaign_name: "Campanha Sintética", full_name: "Marcos do Anúncio", phone_original: "62980000004", phone_normalized: "62980000004", raw_payload: '{"id":"880000000000001"}', facebook_created_time: at, green_client_id: 4, green_lead_id: 4, process_status: "created", imported_at: at, updated_at: at, deleted: 0 },
    ],
    green_meta_sync_runs: [{ id: 1, started_at: at, finished_at: at, status: "success", processed: 1, created: 1, updated: 0, duplicate_updates: 0, errors: 0, message: "processed=1 created=1" }],
    green_meta_webhook_events: (["processed", "processing", "failed", "pending"] as const).map((status, i) => ({
      id: i + 1,
      leadgen_id: `88000000000000${i + 1}`,
      page_id: "780000000000001",
      form_id: "900000000000001",
      ad_id: null,
      created_time: "2026-03-10 12:30:00",
      status,
      attempts: status === "failed" ? 8 : status === "pending" ? 0 : 1,
      // Pendentes e presos no futuro: o ensaio não pode depender de uma Graph real.
      available_at: "2099-01-01 00:00:00",
      locked_at: status === "processing" ? at : null,
      processed_at: status === "processed" ? at : null,
      last_http_status: status === "failed" ? 500 : null,
      last_error_code: status === "failed" ? "graph_2" : null,
      created_at: at,
      updated_at: at,
    })),
  };

  const out = ["-- Exportação sintética do Green CRM (ensaio de migração)", "/*!40101 SET NAMES utf8mb4 */;"];
  for (const [name, rows] of Object.entries(tables)) {
    const table = `\`rise_${name}\``;
    const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
    const list = columns.map((c) => `\`${c}\``).join(", ");
    const values = rows.map((r) => `(${columns.map((c) => literal(r[c] ?? null)).join(",")})`).join(",\n");
    // Metade no formato do mysqldump (ordem das colunas no CREATE TABLE), metade no do phpMyAdmin.
    if (Object.keys(tables).indexOf(name) % 2) {
      out.push(`CREATE TABLE ${table} (\n${columns.map((c) => `  \`${c}\` text`).join(",\n")},\n  PRIMARY KEY (\`${columns[0]}\`)\n) ENGINE=InnoDB;`);
      out.push(`LOCK TABLES ${table} WRITE;`, `INSERT INTO ${table} VALUES ${values};`, "UNLOCK TABLES;");
    } else out.push(`INSERT INTO ${table} (${list}) VALUES\n${values};`);
  }
  return out.join("\n") + "\n";
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { saida: { type: "string", default: ".tmp/legado-sintetico.sql" }, orfao: { type: "boolean", default: false } } });
  const target = resolve(process.env.INIT_CWD ?? process.cwd(), values.saida);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, buildLegacySample({ orphan: values.orfao }));
  console.log(`Massa sintética em ${target}. Chave artificial (LEGACY_ENCRYPTION_KEY): ${SAMPLE_LEGACY_KEY}`);
}
