-- Prévia de importação. O legado guardava uma prévia por sessão; aqui ela pertence a um usuário
-- e só pode ser confirmada uma vez.
create table green.import_previews (
  id uuid primary key default gen_random_uuid(),
  user_id integer not null,
  file_name varchar(255) not null,
  rows jsonb not null,
  has_errors boolean not null default false,
  batch_id integer references green.import_batches(id),
  confirmed_at timestamptz,
  created_at timestamptz not null default now()
);
create index idx_import_previews_user on green.import_previews (user_id);

grant select, insert, update, delete on green.import_previews to green_api;
alter table green.import_previews enable row level security;
create policy api_access on green.import_previews for all to green_api using (true) with check (true);

do $$
declare r text;
begin
  foreach r in array array['anon','authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on green.import_previews from %I', r);
    end if;
  end loop;
end $$;
