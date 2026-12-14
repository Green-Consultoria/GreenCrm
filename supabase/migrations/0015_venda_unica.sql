-- G29: o mesmo formulário enviado duas vezes registra uma venda só.
alter table green.sales add column request_id text;
create unique index uk_sales_request on green.sales (request_id) where request_id is not null;
