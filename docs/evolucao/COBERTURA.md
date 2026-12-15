# Cobertura de acesso por recurso e perfil

Revisão `e6a2fc5`, dados sintéticos. "Testado" quer dizer que há um caso automatizado. Cada rota autenticada
também é exercitada, permitida e negada por alcance, em `g09-matriz-rotas` (ver [G09](G09.md)).

## Por recurso

| Recurso | Regra no servidor | Permitido testado | Negado testado | Situação |
|---|---|---|---|---|
| Lista, total, busca e páginas de leads | alcance de carteira | 11 perfis | busca e filtro com dados de outro | testado |
| Ficha, formulário, contatos, vidas, histórico | carteira; cadastro compartilhado protegido | consultor, gerente, admin | leitura e escrita de outro | testado |
| Exportação de leads | permissão própria + carteira | consultor com exceção | sem permissão | testado |
| Distribuição e transferência | permissão própria + destino elegível | gerente, admin | consultor | testado |
| Funil, tarefas | carteira | consultor | de outro | testado |
| Cotações | carteira; aceita fica congelada | consultor | de outro | testado |
| Vendas e implantação | alcance de vendas ou responsável pela implantação | consultor, gerente, financeiro | de outro, inclusive como pai de outro registro | testado; o perfil Implantação só no seed |
| Comissões | permissão + alcance financeiro | financeiro, dono | sem permissão e fora do alcance, inclusive baixa e estorno | testado |
| Grades | permissão de ver comissões | admin | consultor | testado |
| Painel | cada soma no alcance | 5 perfis | sem alcance vê zero | testado |
| Reajustes, dados pendentes | carteira ou vendas | consultor | não traz nomes de outro | testado |
| Anúncios e ROI | permissão de marketing; ROI por vendas | marketing | ROI vazio sem vendas | parcial |
| Meta (fila) | permissão; contatos só com permissão ou lead visível | gerente, marketing | marketing sem nomes e busca | testado |
| Importação | permissões e alcance total nos três domínios | admin | gerente | testado |
| Cofre | dono e autorizados (fase anterior) | dono | gerente e admin | testado |
| Observações, vidas e trilhas de auditoria (G42) | alcance de carteira; trilha só com permissão própria; observação do checklist só com `green_crm_manage_sales` | admin, gerente, consultor dono, implantação com a permissão | financeiro, marketing, outro consultor, sem alcance | testado: marca sentinela em cada campo, ~50 rotas por perfil (`g42-privacidade`) |
| Usuários, cargos, equipes, exceções | somente administrador; sem autoelevação | admin | demais e o próprio | testado |
| Buscas do formulário de venda | carteira | consultor | de outro | testado |

## Perfis do cenário

| Perfil | Carteira | Vendas | Financeiro | Vê comissões | Observação |
|---|---|---|---|---|---|
| Consultor | próprios | próprios | próprios | não | comissão só se concedida |
| Gerente | equipes + fila sem dono | equipes | equipes | sim | transfere; exporta |
| Financeiro | nenhum | todos | todos | sim | venda sem observações comerciais |
| Implantação | nenhum | próprios (designados) | nenhum | não | |
| Marketing | nenhum | nenhum | nenhum | não | campanhas; fila da Meta sem nomes |
| Administrador | todos | todos | todos | sim | pode ser restringido a "nenhum" (técnico) |
| Direção | — | — | — | — | usar alcance "todos"; não há perfil próprio no cenário |

## Antes de usar dados reais
1. Homologar o G12 no Supabase (revogação, recuperação, MFA).
2. Rever o alcance herdado de cada pessoa (`pnpm deploy:check` avisa).
