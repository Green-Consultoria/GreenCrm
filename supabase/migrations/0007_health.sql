-- A API e o worker conferem, antes de atender, se o banco está na versão que o código espera.
-- green_migrations é criado pelo migrador (pnpm db:migrate), que é o caminho suportado.
grant usage on schema green_migrations to green_api, green_worker;
grant select on green_migrations.applied to green_api, green_worker;
