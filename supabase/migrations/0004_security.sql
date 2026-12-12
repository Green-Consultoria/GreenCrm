-- Triggers de updated_at, papéis mínimos, grants e RLS.
-- O navegador nunca acessa o schema green: somente a API e o worker.

do $$
declare t record;
begin
  for t in select table_name from information_schema.columns
           where table_schema = 'green' and column_name = 'updated_at' loop
    execute format('create trigger touch_updated_at before update on green.%I for each row execute function green.touch_updated_at()', t.table_name);
  end loop;
end $$;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'green_api') then
    create role green_api nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'green_worker') then
    create role green_worker nologin;
  end if;
end $$;

revoke all on schema green from public;
grant usage on schema green to green_api, green_worker;

grant select, insert, update, delete on all tables in schema green to green_api;
grant usage, select on all sequences in schema green to green_api;

-- O worker só alcança o necessário para processar leads da Meta.
grant select on green.profiles, green.settings, green.sources, green.lead_statuses, green.operators to green_worker;
grant select, insert, update on green.clients, green.client_contacts, green.leads, green.interactions, green.audit_logs,
  green.meta_raw_leads, green.meta_sync_runs, green.meta_webhook_events, green.worker_heartbeats to green_worker;
grant insert on green.sources to green_worker;
grant usage, select on all sequences in schema green to green_worker;

revoke all on all functions in schema green from public;
grant execute on all functions in schema green to green_api, green_worker;

do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'green' loop
    execute format('alter table green.%I enable row level security', t.tablename);
    execute format('create policy api_access on green.%I for all to green_api using (true) with check (true)', t.tablename);
    if has_table_privilege('green_worker', format('green.%I', t.tablename), 'select') then
      execute format('create policy worker_access on green.%I for all to green_worker using (true) with check (true)', t.tablename);
    end if;
  end loop;
end $$;

-- Papéis públicos do Supabase (quando existirem) ficam sem qualquer acesso.
do $$
declare r text;
begin
  foreach r in array array['anon','authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on schema green from %I', r);
      execute format('revoke all on all tables in schema green from %I', r);
      execute format('revoke all on all sequences in schema green from %I', r);
      execute format('revoke all on all functions in schema green from %I', r);
    end if;
  end loop;
end $$;
