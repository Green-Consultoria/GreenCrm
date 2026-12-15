# Demonstração local

Dados sintéticos num banco descartável. Não toca no banco do `pnpm dev` nem em serviços externos.

```sh
pnpm install --frozen-lockfile   # só na primeira vez
pnpm demo
```
Abra `http://127.0.0.1:4180`. O terminal mostra as contas; a senha de todas é `demonstracao-green`.
`Ctrl+C` encerra e apaga tudo. Para outra porta: variável `GREEN_DEMO_PORT`.

## Jornada (seção 1 do plano)
1. **lia@example.test** (gerente): Leads → "Sem responsável" mostra *Marina Meta*, que chegou pela Meta.
   "Distribuir" → Ana, com um motivo.
2. **caio@example.test** (consultor): a lista não mostra a oportunidade de Ana; a busca por "Marina" não
   encontra nada; o endereço da ficha, copiado, responde "Lead não encontrado".
3. **ana@example.test** (consultora): abra a ficha, "Registrar interação" e "Criar tarefa". "Nova cotação"
   com uma opção, "Adicionar opção" com outra, "Marcar aceita" (a janela pede qual) e "Converter opção
   selecionada em venda". A venda abre com a implantação pendente e sem nada de comissão.
4. **bia@example.test** (financeiro): Vendas → a venda nova mostra "Comissão a configurar". Leads: zero.
5. **lia@example.test**: a lista mostra Ana como responsável e o status "Vendido". Converter de novo a mesma
   cotação é recusado e aponta a venda existente.

## Padrão visual
O rodapé traz os atalhos; «Menu» abre o menu completo numa folha lateral. `Ctrl K` abre a busca. O botão do topo
alterna claro e escuro. (A fonte do padrão é baixada por `pnpm fontes`; sem ela a tela usa a do sistema.)

## Também dá para mostrar
- **bia@example.test** (financeiro): Financeiro → Fechamento mensal, por competência (sem comissões geradas o
  relatório mostra o estado vazio). Na venda, as observações comerciais e a do cadastro do cliente não aparecem
  para quem não tem carteira (G42).
- **admin@example.test**: Usuários → "Ver acesso" (alcance e origem), "Simular impacto", Equipes.
- **semalcance@example.test**: entra, mas não enxerga registro nenhum, até alguém definir o alcance.

A mesma jornada, automatizada, está em `tests/e2e/j12-equipe.spec.ts` (capturas em
`docs/evolucao/capturas/`).
