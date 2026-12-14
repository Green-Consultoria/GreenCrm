-- G27: vigência de operadoras e planos e inativação de etapas. Nada é apagado nem convertido.
alter table green.operators add column valid_from date, add column valid_until date;
alter table green.plans add column valid_from date, add column valid_until date;
alter table green.operators add constraint operators_vigencia check (valid_until is null or valid_from is null or valid_until >= valid_from);
alter table green.plans add constraint plans_vigencia check (valid_until is null or valid_from is null or valid_until >= valid_from);
alter table green.lead_statuses add column active boolean not null default true;
