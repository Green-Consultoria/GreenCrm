-- G28: versão da cotação e o que foi enviado e aceito. Cotações antigas começam na versão 1, sem marcas.
alter table green.quotes add column version integer not null default 1, add column sent_version integer, add column accepted_version integer;
