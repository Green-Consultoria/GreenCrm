# Guia do Claude Code

Extraia a pasta Green_Proxima_Fase na raiz do projeto TypeScript já desenvolvido, ao lado de apps, packages e supabase. Não copie o projeto sobre o repositório PHP. Verifique instruções existentes e registre conflitos de escopo. O inventário anterior de 224 itens é a referência de migração. Este ciclo tem uma lista independente. A evolução visual e a segregação são os novos objetivos. O trabalho local não autoriza publicação.

## Ordem e dependências

1. G01–04. Inspecionar situação atual e estabelecer uma base confiável. Registrar versão e falhas prévias. Usar banco local isolado. Confirmar o workspace antes de instalar ou migrar. Manter a revisão original recuperável.
2. G05–08 e parte de G13, G15 e G17. Consultar ESTEIRA.md e antecipar F01, F03 e F06 na demonstração, incluindo a jornada da seção 1 do PLANO.md. Entregar uma lista de leads real com ficha, busca, total e navegação. Demonstrar com Ana, Caio e gerente. Verificar que a base antiga não ganhou acesso por omissão. Não liberar para usuários durante coexistência de rotas antigas sem escopo.
3. G09–12. Revisar ROTAS.csv, expandir operações compostas e atualizar para novas rotas. Guardar em teste a correspondência exata com ACCESS. A planilha sugere decisões e não é código de produção. Incluir também rotas públicas em inventário separado, especialmente login e webhook. Migrar leituras, gravações, validações de pais e caches. Fechar a superfície inteira antes do piloto.
4. G13–19. Completar design, acessibilidade e navegação. Incorporar paginação G39 já nas primeiras consultas. Trabalhar em telas funcionais, sem dados fixos fora de testes. Separar revisão estética de validação de funcionamento.
5. G20–31. Primeiro recebimento e atribuição, depois atendimento, cotação, venda e implantação. Reaproveitar serviços e componentes. Proteger alterações de lógica com testes de caracterização. G22 automático e G23 com horários reais só entram após validação de parâmetros.
6. G32–38. Preservar as correções já feitas. Exigir autorização de negócio para mudanças monetárias ou migração de saldos. G36 e G37 dependem das fórmulas revisadas e dos escopos completos.
7. G39–43. Medir, corrigir e repetir. Preparar localmente scripts, ambiente de demonstração e roteiros G44–49. Separar explicitamente o que bloqueia homologação do que bloqueia produção.
8. G44–49 exigem ambientes e decisões específicos. G50–53 são opções para avaliação posterior. Não contratar provedor nem iniciar esses módulos automaticamente.

## Ritmo de trabalho

- Na retomada verificar git status, último diff, andamento.json e primeiro item em curso. Usar o código do projeto como verdade sobre a implementação atual. Consultar o PHP apenas para esclarecer uma regra. Evitar leituras completas do ZIP e do histórico do terminal.
- Registrar estado pendente, em_curso, bloqueado, em_revisao ou validado, evidência e próxima ação para cada ID. Trabalhar com uma fatia por vez. Não sobrescrever alterações de terceiros. Se houver Git dedicado, criar commits locais pequenos por entrega. Nunca fazer push automático.
- Para cada fatia registrar teste antes da mudança, implementação, teste após mudança e efeito visual se pertinente. Se a função já estiver pronta, demonstrar com evidência sem reescrever. Se houver duas falhas idênticas, revisar o diagnóstico e mudar de abordagem. Em bloqueio externo, avançar nos itens independentes.
- Usar os scripts existentes, após confirmar o banco descartável. Instalar com pnpm install --frozen-lockfile. Rodar pnpm lint, pnpm typecheck, pnpm test:unit, pnpm test:integration, pnpm build e pnpm e2e. Revisar scripts de evidências antes de regenerar resultados legados. Não executar admin:create, admin:link, vault:rotate, legacy:import ou mudanças em banco remoto por conveniência.
- Não contabilizar testes pulados como aprovados. Manter evidências em docs/evolucao/Gxx.md com revisão, comando, resultado, arquivos, limitações, comparação e rollback. Nenhum segredo ou cliente real em capturas.
- Só encerrar a entrega local com README atualizado, instruções de demonstração, pendências e relatório de cobertura por recurso e perfil. Para retomar outra sessão, ler andamento.json e reiniciar pela primeira dependência pendente.
