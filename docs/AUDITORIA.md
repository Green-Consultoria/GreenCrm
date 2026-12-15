# Auditoria técnica (2026-12-12)

Feita sobre o código local, depois das correções aprovadas (D-005, D-007, D-008, D-016, D-017, D-021 em
[DIFERENCAS.md](DIFERENCAS.md)). Nenhum ambiente externo foi acessado para testar: não há conta de Supabase,
Railway nem Meta.

## Corrigido

Cada item tem teste de regressão em `tests/integration/` (ou `tests/e2e/` quando indicado).

| ID | Gravidade | Problema encontrado | Correção | Teste |
|---|---|---|---|---|
| A1 | Alta | Modo Supabase: depois de "Encerrar sessões", o token renovado voltava a valer. | A revogação compara com a hora do login (`amr`), não com a emissão do token. | `reg-auditoria` |
| A2 | Alta | Evento do Meta com falha definitiva não tinha como voltar; um evento que derrubasse o worker seria repetido sem limite. | Botão "Tentar de novo" (administrador) e limite de 8 tentativas também na trava vencida. | `reg-auditoria` |
| A3 | Média | Era possível ter dois contatos principais, e a lista podia mostrar o antigo. | Marcar um como principal desmarca os demais. | `reg-auditoria` |
| A4 | Média | A tarefa só oferecia os 500 leads mais recentes (como no PHP): salvar a tarefa de um lead antigo desfazia o vínculo. | A lista traz todos. | `reg-auditoria` |
| A5 | Baixa | Cotação de venda estornada não podia gerar outra venda. | Estornada libera, como cancelada. | `reg-auditoria` |
| A6 | Baixa | Grade aceitava vigência final anterior à inicial, e uma regra podia ser movida de versão por um pedido montado. | Recusados. | `reg-auditoria` |
| A7 | Média | A mesma baixa enviada duas vezes (ou por duas pessoas) somava duas vezes. | A tela informa o recebido que mostrou; se mudou, a baixa é recusada. | `reg-auditoria` |
| A8 | Média | Reenviar a mesma planilha duplicava vendas e comissões sem aviso. | A prévia aponta venda já existente, linha repetida e arquivo já importado; confirmar exige decisão registrada (G35). | `reg-auditoria`, `g35-importacao` |
| A9 | — | Entrada malformada: 12 formatos em todas as rotas de gravação e filtros nas consultas. Nenhum erro interno nem lixo gravado. | Teste mantido. | `reg-entradas` |
| A10 | Alta | Publicação: `/health` só testava a conexão; nada conferia login, isolamento ou cofre antes de publicar. | `/health` confere a versão do banco; `pnpm deploy:check`; `pnpm ensaio:producao`. | `reg-publicacao` |
| A11 | Alta | `@fastify/static` com falhas de segurança publicadas. | Atualizado; `pnpm audit --prod` sem avisos. | suíte |
| A12 | Média | O `xlsx` vinha do site do fabricante sem hash no lockfile. | Hash registrado; o pnpm recusa arquivo diferente. | `reg-publicacao` |
| A13 | Baixa | O cliente podia escolher o próprio IP pelo `X-Forwarded-For`. | Só o salto da borda é aceito. | `reg-publicacao` |
| A14 | Baixa | O worker aceitava `META_GRAPH_BASE_URL` em produção: o token da página poderia ir a outro endereço. | Recusada, como já era na API. | revisão |
| A15 | — | Listas inteiras sem compressão. | Respostas comprimidas; pedidos comprimidos não são descompactados. | `reg-publicacao` |
| A16 | Alta para a migração | A carga copia os efeitos dos erros do sistema antigo (parcela em dobro, parcela aberta em venda cancelada). | `pnpm deploy:check` lista as vendas afetadas; nada é alterado sozinho. | `reg-publicacao` |
| A17 | — | Pacote `packages/contracts` vazio. | Removido (ver "Desvio do plano"). | suíte |

## Revisado sem achado

- **Segurança:** consultas parametrizadas; nomes de tabela e coluna de listas fixas; sem `dangerouslySetInnerHTML`; CSP e
  HSTS; sessão em cabeçalho (sem cookie, sem CSRF); CSV exportado com fórmulas neutralizadas; logs sem query,
  corpo ou token; assinatura do webhook sobre os bytes originais; cofre com AES-256-GCM presa ao registro.
- **Banco:** 36 tabelas, todas com RLS; `anon`/`authenticated` sem acesso; logins dos processos restritos;
  chaves estrangeiras nas relações de pai e filho; estados limitados por `check`; migrações com checksum.
- **Responsividade:** 42 endereços e 40 janelas em 1440, 1280, 768 e 390 px com textos longos, sem nada cortado
  ou rolagem lateral (`tests/e2e/reg-responsivo.spec.ts`). Só Chromium: faltam aparelhos reais e Safari.
- **Incompleto ou simulado:** não há `TODO`, dado fixo de demonstração nem botão sem ação no produto. O que é
  simulado existe só nos testes: a Graph API do Meta e a assinatura de tokens do Supabase.

## Riscos que ficam

| # | Risco | O que reduz |
|---|---|---|
| 1 | Nunca exercitado em Supabase, Railway e Meta reais; `Dockerfile` não construído. | Roteiro de homologação em [DEPLOY.md](DEPLOY.md). |
| 2 | Migração ensaiada só com dados sintéticos (tabelas do RISE, cifra do CodeIgniter e fuso são premissas). | Ensaio com cópia real antes da virada ([MIGRACAO.md](MIGRACAO.md)). |
| 3 | A1 depende do `amr` do Supabase: conferido no código-fonte dele, não num projeto real. | Item 4 da homologação. |
| 4 | Administrador pode redefinir o acesso de outra pessoa e entrar como ela (D-023). O sistema não exige segundo fator. | Poucos administradores; MFA no provedor de e-mail; a troca fica na auditoria. |
| 5 | Listas sem paginação no servidor: resolvido no G39. Com 100 mil leads, reajustes e dados pendentes do administrador ainda passam da meta. | [evolucao/G39.md](evolucao/G39.md). |
| 6 | "Sincronizar" do Meta roda dentro do pedido: formulários grandes podem estourar o tempo do provedor. | Janela de dias curta; o webhook é o caminho normal. |
| 7 | Resolvido no G41: limite por pessoa, para exportar e importar, no webhook e na saúde, com 429 e `Retry-After`. O contador é em memória, por processo (exato com uma réplica do web). | [evolucao/G41.md](evolucao/G41.md). Limite na borda, se houver abuso real. |
| 8 | Resolvido no G35: o XLSX descompactado tem teto de 60 MB e o CSV é cortado durante a leitura. | [evolucao/G35.md](evolucao/G35.md). |
| 9 | Resolvido no G40 para o consumidor: `/health/worker` (para monitor externo) e o aviso na tela da Meta enxergam worker parado e fila atrasada. O Railway continua consultando só `/health`, no deploy. | [evolucao/G40.md](evolucao/G40.md). Falta configurar o monitor externo (homologação). |
| 10 | Referências opcionais sem chave estrangeira (como no legado). | `pnpm deploy:check` aponta as perdidas. |
| 11 | Resolvido no G34: toda baixa exige chave de operação e versão da parcela. | [evolucao/G34.md](evolucao/G34.md). |
| 12 | O build depende do site do SheetJS; `pnpm add`/`update` apagam o hash do lockfile. | O teste acusa a falta do hash. |
| 13 | Backup e restauração: ensaiados no G42 só em base sintética local (as 42 tabelas voltam iguais, cofre legível com a chave certa, rotação na cópia); o ensaio com o backup do provedor e com volume real falta. Perder `VAULT_KEYS` continua perdendo as senhas. | [RECUPERACAO.md](RECUPERACAO.md) e itens de operação em [DEPLOY.md](DEPLOY.md). |
| 14 | Privacidade: base de tratamento, prazos de retenção, pedidos de titulares e prazo dos backups sem definição; contato do cliente visível ao Financeiro; nenhuma rotina de expurgo. | [PRIVACIDADE.md](PRIVACIDADE.md), "Decisões pendentes". |
| 15 | Release (G43): os portões rodam e bloqueiam localmente (provado com quebras deliberadas), mas os jobs do CI **nunca foram executados** (sem GitHub nem Docker aqui) e ainda não são verificações obrigatórias do repositório; a imagem Docker nunca foi construída. | [RELEASE.md](RELEASE.md), "O que o CI não faz sozinho". Tornar os jobs obrigatórios e rodar `pnpm ensaio:imagem` onde houver Docker é item de homologação. |

## Mantido como no sistema antigo (pede decisão sua)

1. "Bônus manual" e "Multiplicador manual" da venda não geram comissão: entram no texto das observações (o PHP faz o mesmo). Desde o G37 a tela diz que é só anotação.
2. A ficha permite marcar o lead como Vendido ou Perdido sem venda nem motivo; o funil exige os dois.
3. Aceitar uma cotação leva o lead para "Proposta aceita"/"Negociação" mesmo que já esteja vendido.
4. Investimento, impressões, leads, vendas, comissão prevista e ROI dos anúncios são digitados; ao lado, a tela mostra o que os registros dizem (G37: colunas separadas, "no CRM", e a legenda diz qual é qual).
5. Excluir um lead mantém as vendas e tarefas dele.
6. Venda no dia 29, 30 ou 31: a parcela de um mês sem esse dia passa para o seguinte, que pode ficar com duas e o
   anterior sem nenhuma (a simulação avisa).
7. Sem regra para o plano ou o tipo da venda, vale a primeira regra cadastrada da operadora, mesmo que seja de
   outro plano (a simulação avisa).
8. A faixa de vidas das regras de comissão não entra no cálculo.
9. Recalcular usa a versão da grade vigente na data da venda, e não a que ficou congelada nela (a mensagem avisa).

## Desvio do plano

O plano pedia validação Zod e um pacote de contratos compartilhados. A validação do Zod ficou só na
configuração; os pedidos são validados e convertidos nos serviços, com o banco como segunda barreira. O
pacote de contratos estava vazio e foi removido. A rodada A9 não mostrou ganho que justifique reescrever essa
camada agora.
