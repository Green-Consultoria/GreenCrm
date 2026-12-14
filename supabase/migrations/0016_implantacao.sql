-- G30: cada item do checklist pode ter responsável e prazo. Os itens obrigatórios ficam em green.settings.
alter table green.sale_implantation_checklist
  add column assignee_id integer references green.profiles(id),
  add column due_date date;
