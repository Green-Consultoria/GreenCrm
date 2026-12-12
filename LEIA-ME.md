# Green · início no Windows

Este pacote orienta a implementação. Ainda não contém a aplicação migrada. Use uma pasta nova fora do repositório do RISE, com Git, Node.js LTS e Claude Code instalado e autenticado pela assinatura claude.ai. O script baixa a revisão indicada no plano, extrai os 117 arquivos dos plugins para consulta local e descarta a cópia Git temporária. Não executa PHP nem escreve no GitHub.

1. Extraia o ZIP, abra a pasta Green no terminal do VS Code e confira se CLAUDE.md e preparar.mjs estão visíveis.
2. Execute no PowerShell, uma linha por vez. Se a preparação falhar, resolva o acesso ao GitHub antes de avançar.

```powershell
node preparar.mjs
node conferir.mjs
claude --version
Get-Content -Raw -Encoding UTF8 .\INICIAR.txt | Set-Clipboard
claude
```

3. Na sessão interativa, confirme que confia na pasta após revisar os arquivos. Cole a linha copiada com Ctrl+V e pressione Enter. Ela começa com /goal. Se a área de transferência não funcionar, abra INICIAR.txt e copie a linha inteira.
4. Confira em /config a opção de continuar automaticamente ao atingir o limite. Use Claude Code atualizado, de preferência v2.1.269 ou posterior. A espera automática requer v2.1.234 ou posterior. Use a sessão interativa local com assinatura ativa. Não use claude -p, modo em segundo plano ou chave de API para esse fluxo. Confira /usage e as configurações de cobrança antes de deixar rodando. O pacote não habilita créditos extras.
5. Mantenha o computador ligado, sem suspensão e o terminal aberto. Com a cota esgotada, a sessão elegível espera e retoma. O Claude Code limita a três retomadas automáticas por objetivo. Para janelas acima de 24 horas pode ser necessário escolher a espera manual em /rate-limit-options. Permissões, falhas de autenticação ou suspensão prolongada também podem exigir intervenção. Não há garantia de execução ininterrupta. Evite desativar todas as permissões. Se disponível, avalie o modo Auto na pasta dedicada.

## Acompanhamento

Em outro terminal, rode node conferir.mjs e leia progresso/ESTADO.md. A primeira execução deve mostrar 224 itens pendentes. Os números acompanham os registros documentais, sem substituir a execução dos testes. Em caso de terminal fechado, volte à mesma pasta e rode claude --continue se a sessão anterior for a do Green. Caso contrário, selecione a sessão com claude --resume. Confira /goal e, se o objetivo já não estiver ativo, cole INICIAR.txt novamente. Preserve a pasta e o progresso.

O plano não inclui credenciais. Não cole chaves no chat. Integração real, migração de produção e publicação ficam para uma janela autorizada após os testes. Consulte [a documentação do objetivo](https://code.claude.com/docs/en/goal) e [as condições de retomada](https://code.claude.com/docs/en/interactive-mode#wait-for-a-usage-limit-to-reset).
