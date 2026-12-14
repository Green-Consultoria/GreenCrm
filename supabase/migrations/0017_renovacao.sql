-- G31: retorno por ciclo de contrato e oportunidade de renovação ligada à venda anterior.
alter table green.tasks
  add column cycle_date date,
  add column cycle_window integer;

-- A rotina pode rodar quantas vezes for: um retorno por contrato, vencimento e janela.
create unique index uk_tasks_renewal_cycle on green.tasks (sale_id, cycle_date, cycle_window)
  where purpose = 'renovacao' and cycle_window is not null;
create index idx_tasks_sale on green.tasks (sale_id) where sale_id is not null;

alter table green.leads add column renewal_of_sale_id integer references green.sales(id);
create index idx_leads_renewal_of on green.leads (renewal_of_sale_id) where renewal_of_sale_id is not null;
