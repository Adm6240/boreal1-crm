# Boreal — integrador histórico da cópia local

1. Pare a versão anterior com Ctrl+C e feche o Access.
2. Extraia os quatro arquivos deste pacote diretamente em C:\TesteBoreal, substituindo os scripts anteriores. Não substitua o arquivo .accdb.
3. No PowerShell, desbloqueie os dois scripts e inicie:

```powershell
Unblock-File -LiteralPath "C:\TesteBoreal\Iniciar-Teste.ps1"
Unblock-File -LiteralPath "C:\TesteBoreal\Read-Local-Services.ps1"
& "C:\TesteBoreal\Iniciar-Teste.ps1"
```

Cole a chave do integrador já gerada no Boreal quando solicitada. Ela não aparece em texto aberto. Se precisar copiar novamente, use Mostrar / ocultar no Boreal antes de selecionar/copiar o conteúdo completo. Não compartilhe a chave no chat.

O programa lê exclusivamente C:\TesteBoreal\SistManut2015-2007.accdb. Cria uma cópia temporária, recusa a tabela OS se for vinculada e a consulta em modo de leitura. Nenhuma macro é executada. Não conecta ao banco da empresa.

A leitura agora inclui todos os anos com datas entre 1900 e 2100. Considera orçamento (Orçado_por + E-mail_Orcamento_Data) e fechamento (Finalizado_por + E-mail_Fechamento_Data). Cada serviço vale uma execução; pesos 2 e 3. Laudos não entram. Serviços sem autor são informados separadamente e excluídos da produtividade.

Espere o Resultado com ok: true. A primeira carga histórica pode ser demorada; o console confirma cada lote. Uma carga incompleta mantém o painel anterior. Limite: 500.000 O.S. / 1.000.000 de serviços por carga; o programa interrompe ao exceder, sem publicar resultado parcial.

No Boreal versão 2.70, abra Manutenção, escolha Integrador — cópia local, informe De/Até e clique Atualizar consulta. A faixa de datas e o total de serviços recebidos aparecem acima dos filtros. A consulta aceita até 20.000 serviços por intervalo; reduza o período se o limite for informado. A amostra enviada permanece uma fonte separada e cobre somente novembro de 2026.

## Provar uma atualização real

1. Consulte um dia e técnico conhecidos; abra Conferir os serviços contabilizados e anote a O.S. e o responsável.
2. Pare o programa com Ctrl+C. Abra somente a cópia local acima no Access. Anote o valor original de Orçado_por ou Finalizado_por daquela O.S.
3. Troque temporariamente esse responsável por outro nome de teste, preservando a data do serviço. Salve e feche o Access.
4. Reinicie o integrador com o comando acima e a mesma chave. Espere novo Resultado ok: true.
5. Consulte o mesmo dia no Boreal. A O.S. deverá ter o novo responsável; o total de serviços não aumenta por causa da troca.
6. Restaure o responsável original na cópia, salve/feche e sincronize novamente.

O programa verifica mudanças no arquivo a cada 60 segundos; o painel consulta novos envios a cada 30 segundos. Some a duração da cópia, leitura e envio. Enquanto não há mudanças, o horário do último recebimento não avança. O computador precisa ficar ligado e o integrador aberto para sincronizar. Este teste não instala serviço automático no Windows.
