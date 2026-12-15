-- G37: período a que o gasto digitado se refere. Sem período, o gasto vale para todo o histórico.
alter table green.ad_campaigns add column spend_from date, add column spend_to date;
alter table green.ad_sets add column spend_from date, add column spend_to date;
alter table green.ads add column spend_from date, add column spend_to date;
