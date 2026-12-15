# Padrão visual do front de referência

**Estado:** em revisão (sua revisão estética). Pedido de 2026-12-15: "Todo o sistema deve ficar no padrão desse front".
Referência: [referencia/Green_CRM_front.html](referencia/Green_CRM_front.html) (o arquivo enviado, sem alterações).

## O que foi para o sistema todo
| Elemento do front de referência | No Green |
|---|---|
| Fonte Bricolage Grotesque (variável, largura e peso) | Arquivos locais em `apps/web/public/fonts` (a política de segurança da API só aceita o próprio endereço); sem chamada ao Google |
| Cores e tokens, claro e escuro | `apps/web/src/theme.css`: `--bg`, `--surface`, `--ink`, `--brand`, `--s0..s4`, `--warn`, `--bad`; os nomes antigos apontam para eles |
| Tema pelo sistema, com botão e lembrança neste aparelho | `public/tema.js` (antes da pintura), `theme-mode.ts`, `theme-button.tsx`; `data-bs-theme` acompanha, então os campos do Bootstrap também escurecem |
| Fundo de curvas de nível | `contour.tsx` (parado com "reduzir movimento", pausa com a aba oculta) |
| Topo: marca, busca, tema, perfil | `shell.tsx` (`Header`): busca, tema, iniciais e nome, **Sair** sempre à vista |
| Atalhos em pílula no rodapé | `Dock`: os quatro primeiros de Meu dia, Leads, Funil, Vendas, Comissões, Leads Meta, Usuários que a pessoa abre, mais "Menu"; o item atual mostra o nome |
| Folha de detalhes (lateral no computador, de baixo no celular) | Menu completo (`MenuSheet`, com os mesmos grupos e permissões de antes) e **todas as janelas** (`Modal`: lg e xl como folha lateral; confirmações ao centro; no celular, de baixo, com a alça) |
| Busca rápida Ctrl K / "/" | `CommandPalette`: clientes (só no alcance de quem procura), páginas e ações (tema, sair); setas e Enter |
| Etiquetas com ponto, painéis de cantos grandes, linhas finas, chips, botões arredondados | Selos (`.badge`), painéis (`.green-crm-content-panel`), tabelas sem zebra, filtros, botões e campos |
| Aviso em pílula com desfazer | Avisos em pílula acima do rodapé (sem "desfazer": as ações do Green não têm esse retorno) |
| Funil em colunas arredondadas, cartões, número grande nos indicadores | Funil, painel, Meu dia e ficha do lead |
| Entrada | Cartão central com a marca, tema e fundo |

## O que não foi copiado, e por quê
- Os dados e fluxos de demonstração do HTML (clientes fictícios, perfis trocáveis, "desfazer", ações do funil sem API): o Green usa os dados e regras reais.
- A barra lateral antiga saiu: o menu completo vive na folha "Menu" (mesmos itens, mesmas permissões).
- As teclas 1 a 5 para trocar de página: com formulários longos em tela, a chance de disparar sem querer é maior que o ganho.
- Tabelas continuam tabelas (rolam de lado com a coluna de ações presa), porque os dados são densos; no celular viram cartões como antes.

## Prova
- `tests/e2e/j15-navegacao.spec.ts`: atalhos e menu por rotina, foco de volta ao botão, busca rápida por botão, Ctrl K, "/", ações e tema lembrado.
- `tests/e2e/reg-responsivo.spec.ts`: todas as telas em 4 larguras sem corte nem rolagem lateral e com contraste mínimo, nos dois temas
  (`E2E_SCHEME=dark npx playwright test reg-responsivo`).
- Capturas de conferência: `SHOTS_DIR=<pasta> npx playwright test reg-responsivo` (claro) e com `E2E_SCHEME=dark` (escuro).

Em 2026-12-15 (sobre o código desta entrega):
- Navegador, suíte inteira em lotes: J01, J08, J09, J11, J12, J15–J17, J20, J32 (45 de 45); J02, J03, J05, J07, J10, J13, J14,
  J18, J19, J21–J26 (41 aprovados, 1 pulado: zoom no celular, como antes); J27–J31 e paridade de telas (47 de 47);
  inventário de telas e janelas `reg-responsivo` no claro e no escuro (4 de 4 em cada).
- Typecheck, lint e build certos. Unidade e integração não mudam (a mudança é só de interface).
- Capturas (dados sintéticos): [capturas/visual/](capturas/visual/) — `claro-1440-*`, `escuro-1440-*` e `celular-390-*`.

Correções que a troca de casca pediu nos testes, sem afrouxar nada:
- J20 (triagem): depois de unir os cadastros a busca digitada deixa de valer; o teste passou a limpá-la (antes só passava
  porque a busca ainda não tinha rodado quando a união acontecia).
- `reg-responsivo`: espera a animação da folha terminar antes de medir a largura das janelas.
- J15: menu, atalhos, foco de volta ao botão, busca rápida (botão, Ctrl K, "/"), ações, tema lembrado e rodapé inteiro na tela.

## Limitações
- Revisão estética sua pendente; Safari e aparelho real não testados (o fundo usa `mask-image` e o tema, `startViewTransition`, com plano B).
- O fundo animado consome algum processamento: com "reduzir movimento" no sistema ele fica parado.
- A folha lateral das janelas grandes cobre parte da tela; formulários muito largos (importação) usam a largura "xl".

## Fonte de terceiros: fora do Git (CLAUDE.md)
A Bricolage Grotesque (licença OFL 1.1) é arquivo de terceiros e **não** vai para o repositório. `pnpm fontes`
(`scripts/baixar-fonte.mjs`, chamado por `pnpm build` e pelos testes de navegador) baixa os dois `.woff2` e o `OFL.txt` para
`apps/web/public/fonts/`, confere o hash de cada um e segue sem erro se faltar rede: a tela usa a fonte do sistema.
Decisão sua, se quiser outra via: versionar a fonte (a regra do projeto diz para não) ou trocar por outra fonte já instalada.

## Reverter
Voltar `theme.css`, `app.tsx`, `index.html`, `main.tsx`, `ui.tsx`, `session.tsx` e remover `shell.tsx`, `contour.tsx`, `logo.tsx`, `theme-*.ts(x)` e `public/tema.js`. Não há migração.
