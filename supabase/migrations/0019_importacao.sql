-- G35: impressão do arquivo, decisão registrada para o que já foi gravado e conciliação por mês.
-- Lotes antigos ficam sem impressão e sem totais: nada é reconstruído.
alter table green.import_batches
  add column file_hash varchar(64),
  add column skipped_rows integer not null default 0,
  add column repeated_decision varchar(10),
  add column decision_reason varchar(500),
  add column totals jsonb;

alter table green.import_previews
  add column file_hash varchar(64),
  add column repeated jsonb;

create index idx_import_batches_hash on green.import_batches (file_hash) where not deleted;
