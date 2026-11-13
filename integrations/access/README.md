# Boreal Integrador Access — 1.0

Programa de sincronização unidirecional de O.S. de uma cópia consistente do Access para o Boreal Workstation. O integrador está desenvolvido; a conexão com o banco real depende do mapeamento e da instalação no Windows. Nenhum banco real foi fornecido ou acessado durante o desenvolvimento.

## Proteção do banco crítico

- O programa NÃO faz backup, não lê o caminho do banco de produção por ACE e não escreve no Access. Não inclui nenhum comando INSERT/UPDATE/DELETE/DDL para Access.
- A rotina de backup existente precisa gerar uma cópia CONSISTENTE e FECHADA. Não use cópia simples de arquivo .accdb em uso. O backup do próprio Access pode exigir acesso exclusivo e não deve ser agendado a cada minuto sem avaliar a operação.
- Uma conta dedicada executa o integrador: negar acesso ao diretório de produção; permitir somente leitura na pasta dos backups publicados. A conta de backup deve ser outra. Não execute como administrador/SYSTEM.
- O integrador copia os BYTES do backup para uma pasta temporária; só essa cópia descartável é aberta pelo provedor ACE, com Mode=Read. Confere SHA-256 antes/depois e elimina a cópia ao terminar. O backup publicado nunca é aberto pelo motor Access.
- Tabelas vinculadas e consultas são recusadas para impedir que uma cópia abra conexões para produção. A inspeção de MSysObjects precisa funcionar; em caso de permissão negada, a leitura PARA. Não amplie permissões no banco de produção para resolver: prepare uma cópia local materializada com as tabelas necessárias.
- A barreira efetiva é a permissão da conta no servidor. Não há garantia de risco zero nem de cópia consistente apenas pelo hash. O hash verifica integridade da transferência, não consistência transacional.

## Requisitos

Windows com Windows PowerShell 5.1, Python 3.11+ (somente biblioteca padrão, sem pip), provedor Microsoft ACE OLEDB compatível com a arquitetura do PowerShell. Drivers não são instalados por este pacote. Confirme compatibilidade com o Office existente antes de instalar qualquer provedor.

Saída HTTPS/443 para boreal-workstation.danielle-faria141475.chatgpt.site. Não exige abrir portas de entrada na empresa. A chave é exclusiva para recepção do espelho; não permite editar estoque, O.S. ou usuários no Workstation.

## Instalação assistida — responsável pelo servidor

1. Extraia em `C:\BorealIntegrador`. Restrinja a edição do programa/configuração à administração do servidor. Dê à conta executora escrita apenas no diretório de estado e na sua pasta temporária.
2. Copie `config.example.json` para `config.json`. O padrão vem DESATIVADO. Defina `backupDirectory`, `stateDirectory`, nome REAL da tabela e campos. Depois altere `enabled` para `true`.
3. Obtenha um backup consistente fora da produção. Publique esse backup com `Publish-Backup.ps1`, informando a DATA REAL da captura (não a data em que foi copiado):

```powershell
.\Publish-Backup.ps1 -OfflineBackup 'D:\BackupsFechados\manutencao.accdb' -CapturedAt '2026-11-13T16:00:00-03:00' -Destination 'D:\BorealFeed' -ConfirmConsistentBackup
```

Esse script abre somente o backup fornecido, como arquivo de bytes, com leitura exclusiva. Cria um novo arquivo imutável e publica `ready.json` atomicamente. NÃO apontar para produção. A conta do integrador não deve ter permissão de executar a rotina de backup nem de publicar manifestos.

4. Confirme tabelas e colunas sem enviar dados:

```powershell
python .\integrator.py --inspect
python .\integrator.py --dry-run
```

`--inspect` exige campos mínimos configurados, mas não consulta suas linhas; lista nomes das tabelas locais e colunas. `--dry-run` valida leitura, ID único e campos obrigatórios, sem rede. A ausência de acesso a MSysObjects impede inclusive a inspeção. O comando é de diagnóstico local, por isso sua saída pode conter nomes internos: não publique em logs compartilhados.

5. No Workstation, como ADM, abra **Manutenção → Integração de O.S. — Access → Gerar / substituir chave**. A chave é exibida uma única vez. Guarde-a no ambiente da CONTA DEDICADA, não no JSON nem na linha de comando:

```powershell
# Execute na sessão da conta dedicada. O prompt oculta a chave digitada.
$secret = Read-Host 'Chave do integrador' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
try { [Environment]::SetEnvironmentVariable('BOREAL_INTEGRATOR_TOKEN',[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr),'User') }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
```

A variável de ambiente não é um cofre: administradores e a conta executora podem acessá-la. Restrinja a conta e o diretório de estado. Abra uma NOVA sessão da conta para testar. Não envie a chave por chat/e-mail.

6. Faça `python .\integrator.py --once` nessa conta e confira o total em Manutenção. Isso envia as O.S. reais configuradas para o Workstation. Teste antes em uma cópia pequena controlada. Valide com o responsável quantidade, técnicos, datas e situações.
7. Após validar, instale pelo administrador: `.\Install-Task.ps1 -PythonExe 'C:\caminho\python.exe' -RunAsUser 'DOMINIO\conta-integrador'`. O instalador pede a senha dessa conta, registra tarefa de inicialização, sem privilégios elevados de execução e sem login interativo. Garanta direito de logon como tarefa em lote e carregamento do ambiente dessa conta. Inicie no Agendador e confirme execução após reiniciar o servidor.
8. Para interromper: desabilite a tarefa no Agendador e use **Desativar conexão** no Workstation. Para trocar a chave, gere outra e atualize o ambiente da conta; a anterior é imediatamente revogada para novos envios.

## Mapeamento

Uma tabela LOCAL com uma linha por O.S., ID estável e único, técnico e status obrigatórios. Se o Access guarda apenas códigos de técnico, será necessário preparar uma tabela de exportação materializada com os nomes. Não configure SQL arbitrário ou uma consulta com vínculos externos.

Campos disponíveis (`fields`: nome no integrador → coluna real):

| Campo | Uso |
|---|---|
| id | Chave única da O.S. (obrigatório) |
| technician | Nome/identificador consistente do técnico (obrigatório) |
| status | Situação original (obrigatório) |
| number | Número visível da O.S. |
| openedAt, startedAt, completedAt | Campos Access Date/Time; convertidos para UTC pelo fuso configurado |
| equipment, serial, serviceType | Equipamento, serial e serviço |
| quantity | Inteiro positivo; omita se não disponível |

Não interprete falta de início/fim como duração zero. Múltiplos técnicos/equipamentos numa O.S. exigem um segundo contrato de dados antes de medir produtividade individual; não duplique ID para contornar a validação. Este pacote prepara o espelho e o monitoramento da integração; não cria indicadores de produtividade sem validar essas regras com o banco real.

## Sincronização e falhas

- Varre as linhas do snapshot completo. Limite inicial: 100.000 O.S.; 100 por chamada HTTPS. Avalie duração/carga na homologação antes de aumentar frequência.
- Envio por lotes para uma geração em preparação. O painel só passa para a nova geração após recebimento completo e contagem conferida. Falha no meio mantém a geração anterior.
- Reenvio é idempotente. O checkpoint local só confirma após o servidor confirmar; resposta perdida na confirmação é recuperável.
- O.S. ausentes no novo snapshot saem do espelho ativo (sem excluir O.S. do Workstation). **O snapshot precisa ser COMPLETO e ter o mesmo escopo.** Não use filtros parciais. Snapshot vazio é recusado, para evitar apagar o painel acidentalmente.
- Correções são refletidas na próxima cópia. Os dados ficam separados das O.S. e do estoque do Workstation; nenhum fluxo operacional é disparado pela importação.
- A consulta local roda a cada 60 segundos por padrão. A informação só muda quando a rotina disponibiliza um backup novo. Se o backup é diário, o dashboard também terá dados diários, mesmo que o integrador consulte a cada minuto.
- `maxSnapshotAgeMinutes` impede enviar cópias vencidas. O status no Workstation mostra data da cópia e último envio; não representa que o banco de produção foi consultado naquele horário.
- Logs locais rotativos sem conteúdo das O.S., tokens ou caminhos. Checkpoint contém identificador do lote e hash. Falhas de ACE/driver precisam de diagnóstico Windows local; o log normal deliberadamente não inclui a mensagem bruta do provedor.
- Evita duas execuções locais simultâneas por bloqueio do sistema operacional. Destino HTTPS fixo, verificação TLS normal, redirecionamentos recusados. Não desabilite verificação de certificado.
- Retenção das gerações do lado do Workstation deve ser acompanhada pelo administrador durante o piloto. Não contém rotina automática de limpeza destrutiva. Limpe snapshots/gerações antigos conforme política de retenção após homologação.

## Verificação realizada e limites

Testes automatizados do protocolo/retomada e do recebimento no Workstation; teste de instalação, ACE, MSysObjects, tarefa e permissões precisa ser feito no Windows do servidor. O ambiente de desenvolvimento Linux não executa o provedor Access. O nome e esquema do banco real ainda não foram fornecidos. Nenhuma conexão com a produção foi realizada.

Referências: Microsoft — backup Access (https://support.microsoft.com/en-us/access/protect-your-data-with-backup-and-restore-processes); conexão OleDb (https://learn.microsoft.com/en-us/dotnet/api/system.data.oledb.oledbconnection.connectionstring).
