-- Sincronização manual da Meta como trabalho da fila (G20): pedido, progresso e retomada.
-- Só acrescenta colunas; as execuções antigas ficam como estão (sem locked_at, não contam como ativas).
alter table green.meta_sync_runs
  add column requested_by integer,
  add column total integer,
  add column attempts integer not null default 0,
  add column locked_at timestamptz;

create index idx_meta_run_active on green.meta_sync_runs (id) where status in ('queued', 'running');
