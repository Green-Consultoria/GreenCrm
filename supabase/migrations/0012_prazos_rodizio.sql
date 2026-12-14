-- G22: rodízio opcional por equipe, desligado até alguém ligar. G23 usa apenas a tabela de configurações.
-- Estrutura aditiva: quem não mexer em nada continua só com a fila manual.

alter table green.teams
  add column rotation boolean not null default false,
  add column load_limit integer not null default 20 check (load_limit between 1 and 500);

alter table green.team_members
  add column available boolean not null default true;

create index idx_leads_queue on green.leads (created_at, id) where owner_id is null and not deleted;
