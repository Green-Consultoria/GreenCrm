-- G39 · índices para busca e paginação em volume. Só acrescenta índices: nenhuma linha muda.
-- Reversão: apagar os índices "idx_*_search", "idx_leads_*_page", "idx_clients_name_order", "idx_sales_recent" e
-- "idx_interactions_recent". A função green.fold pode ficar: devolve o mesmo que a anterior.

-- Nome sem caractere acentuado não precisa passar pelo translate, a parte cara da função. O resultado é o mesmo
-- de 0001, por isso os índices que já a usam continuam válidos.
create or replace function green.fold(value text) returns text
language sql immutable parallel safe as $$
  select case when octet_length(value) = char_length(value) then lower(value)
    else lower(translate(value,
      'ÁÀÂÃÄÅáàâãäåÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñÝýÿ',
      'AAAAAAaaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNnYyy'))
  end
$$;

do $$
declare
  trgm text;
begin
  create extension if not exists pg_trgm;
  -- Provedores podem ter a extensão em outro esquema (Supabase usa "extensions").
  select n.nspname into trgm from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pg_trgm';

  -- "Contém" (like '%termo%'). O nome ignora acento e caixa; os demais, só a caixa.
  execute format('create index idx_clients_name_search on green.clients using gin (green.fold(name) %I.gin_trgm_ops)', trgm);
  execute format('create index idx_clients_code_search on green.clients using gin (lower(client_code) %I.gin_trgm_ops)', trgm);
  execute format('create index idx_clients_document_search on green.clients using gin (document_number %I.gin_trgm_ops)', trgm);
  execute format('create index idx_leads_code_search on green.leads using gin (lower(lead_code) %I.gin_trgm_ops)', trgm);
  execute format('create index idx_contacts_email_search on green.client_contacts using gin (lower(email) %I.gin_trgm_ops)', trgm);
  execute format('create index idx_contacts_phone_search on green.client_contacts using gin (phone_normalized %I.gin_trgm_ops)', trgm);
end $$;

-- Ordem por nome na lista de leads.
create index idx_clients_name_order on green.clients (green.fold(name), id);
-- Lista e funil ordenam pelos mais recentes dentro do recorte de acesso e da coluna.
create index idx_leads_status_page on green.leads (status_id, id desc) where not deleted;
create index idx_leads_owner_page on green.leads (owner_id, id desc) where not deleted;
create index idx_leads_team_page on green.leads (team_id, id desc) where not deleted;
create index idx_sales_recent on green.sales (sale_date desc, id desc) where not deleted;
-- Último contato de cada oportunidade (reajustes e Meu dia).
create index idx_interactions_recent on green.interactions (lead_id, created_at desc) where not deleted;
