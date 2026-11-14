# Teste conectado — novembro de 2026

Este modo acompanha APENAS `C:\TesteBoreal\SistManut2015-2007.accdb`, a copia particular do usuario. Nao aceita pasta de rede nem servidor. Nao exige criar ready.json nem declarar um backup certificado. A copia foi feita manualmente: o teste verifica funcionamento, nao valida integridade do banco empresarial.

1. Feche o Access. Extraia o pacote novo em `C:\TesteBoreal\IntegradorV2`.
2. Abra PowerShell e execute `& 'C:\TesteBoreal\IntegradorV2\Iniciar-Teste.ps1' -SemEnvio`. Esse teste le e informa quantidades sem rede.
3. No Workstation, em Manutencao > Integracao de O.S. — Access, gere/substitua a chave. A anterior sera revogada. Nao envie a chave pelo chat.
4. Execute `& 'C:\TesteBoreal\IntegradorV2\Iniciar-Teste.ps1'`. Cole a chave no prompt oculto (entrada pode parecer vazia) e pressione Enter. A chave fica apenas no ambiente desse processo, sem arquivo ou gravacao permanente.
5. Aguarde `Resultado: {"ok": true, "count": ...}`. No painel escolha **Integrador — copia local**. O painel verifica novos dados a cada 30 segundos enquanto estiver aberto, preservando os filtros.
6. Para testar uma alteracao: pare o ciclo com Ctrl+C, abra SOMENTE a copia local no Access, escolha uma OS conhecida e anote os valores anteriores. Altere um dos campos de servico (`Orçado_por`/`E-mail_Orcamento_Data` ou `Finalizado_por`/`E-mail_Fechamento_Data`) para uma data de novembro/2026. Salve e FECHE o Access. Execute novamente o iniciador com a chave. No painel, filtre o dia e confirme o servico. Restaure os valores depois do teste e sincronize novamente.
7. Para continuar automaticamente, deixe a janela do programa aberta. Verifica alteracoes de tamanho/data de modificacao a cada 60 segundos. O Access pode impedir a captura enquanto estiver aberto para edicao; salve e feche apos mudar. O tempo inclui copiar/ler um arquivo de aproximadamente 2 GB e transmitir os dados. Nao promete atualizacao instantanea.
8. Ctrl+C interrompe o programa. Desativar conexao no Workstation revoga novos envios. O painel preserva os ultimos dados recebidos, mostrando a data e avisando quando estiver antiga.

## Protecoes

- Abre o arquivo local como fluxo de bytes somente leitura, negando escrita simultanea enquanto cria uma copia temporaria. Nunca abre o original local no ACE, nem inicia formularios/macros do Access.
- Na copia temporaria, DAO abre em read-only e inspeciona TableDef.Connect e Attributes. Se a tabela OS for vinculada, PARA antes da consulta. Falta de DAO tambem interrompe: nao ampliar permissoes do banco para contornar.
- ACE 12.0, PowerShell de 32 bits, chave `Data Source` corrigida. Nao usa MSysObjects. SHA-256 antes/depois da leitura da copia de trabalho.
- Consulta SQL somente SELECT parametrizado. Uma linha por OS, gerando orcamento e fechamento separadamente. Filtra pela data de cada servico no mes 11/2026, inclusive OS antigas com servico nesse mes. Nao usa Data_Entrada como filtro.
- Novas capturas substituem o espelho inteiro do mes somente depois da confirmacao completa. Alterar tecnico/data corrige a mesma chave OS+servico, sem somar novamente; servicos removidos ou movidos para fora de novembro saem do espelho no proximo envio.
- Datas sem responsavel sao excluidas e informadas. Nenhum laudo e contado. Snapshot totalmente vazio e recusado, preservando o painel, ate conferencia manual.
- Um unico programa por computador por bloqueio de arquivo. Envio HTTPS autenticado, sem redirecionamentos. O endpoint so aceita contrato de servicos para este mes neste teste.
- O painel indica se e amostra estatica ou dados do integrador. Sem primeiro envio confirmado, a opcao conectada fica vazia; nao disfarca a amostra como conexao.

## Limites

O codigo e protocolo foram testados automaticamente no ambiente de desenvolvimento; ACE/DAO precisam de validacao no seu Windows. Acesso ao computador particular nao foi fornecido. O teste ponta a ponta depende da execucao local e da confirmacao do primeiro lote. Esse modo nao e a instalacao em producao no servidor.
