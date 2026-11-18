# Rotina de backup do Boreal

## Política

- Destino: armazenamento privado R2 já vinculado ao Boreal, sob `system-backups/v1/`.
- Frequência pretendida: todos os dias às 03h, America/Sao_Paulo. O agendamento só deve ser considerado ativo após confirmação na plataforma.
- Retenção: 30 dias; limpeza somente após uma nova cópia completa e verificada. Partes de execuções que falharam expiram após sete dias, também depois de um backup novo válido.
- Abrangência: tabelas, tipos SQLite, esquema, índices, views, triggers, arquivos do bucket e metadados. Sessões ativas e contadores de tentativas não são restaurados. O conteúdo dos próprios backups não é incluído recursivamente.
- Cada snapshot de dados usa uma transação D1 única. Exportação posterior é paginada. Arquivos são copiados com condição de ETag e verificação SHA-256; arquivos vinculados ausentes fazem a execução falhar.
- Banco e R2 não possuem uma transação conjunta. Se um arquivo for alterado ou removido durante a captura, o backup falha e pode ser repetido. Uma cópia incompleta nunca é anunciada como concluída.
- A rotina cria somente registros de backup e arquivos no prefixo reservado. Ela não restaura, apaga ou substitui dados comerciais.
- Backups contêm dados confidenciais, inclusive credenciais em hash e configurações necessárias à recuperação. Acesso e download são exclusivos de administradores reais; o perfil de diretoria não recebe esse privilégio pelo mapeamento genérico de permissões.
- A nuvem usada pelo sistema é a mesma usada para as cópias. Isso protege principalmente contra exclusões e alterações acidentais; perda da conta ou exclusão da infraestrutura exige uma cópia externa previamente baixada.

## Execução automática

O servidor MCP do próprio Site expõe somente:

- `boreal_backup_run`: inicia ou continua a cópia diária. Sem `runId`, reutiliza o backup do dia em Brasília; com `runId`, continua a mesma execução. Chamadas repetidas são idempotentes. A cópia diária pode ser tentada novamente até três vezes se falhar.
- `boreal_backup_status`: retorna estados e totais, sem linhas do banco nem conteúdo dos arquivos.

O MCP requer identidade autenticada pela plataforma e vínculo com uma conta ativa de administrador, não excluída e com a senha inicial já trocada. Não aceita identidade enviada como argumento da ferramenta nem depende de uma senha compartilhada gravada no agendamento. A conexão deve ser instalada/conectada antes de confirmar que a rotina automática funciona.

Uma execução recebe `id` e `status`. Enquanto o estado não for `complete`, repetir `boreal_backup_run` com o mesmo `runId`. Se receber `busy`, aguardar aproximadamente dez segundos e tentar novamente. Se `cleanupPending` for verdadeiro, repetir para concluir a retenção. Em `failed`, iniciar uma nova tentativa diária sem `runId`, até o limite de três. Não alterar os arquivos comerciais para tentar corrigir uma falha de backup.

Concluir somente depois de `status=complete`, `verifiedAt` preenchido e `cleanupPending=false`. Consultar `boreal_backup_status` para confirmar o registro persistido. Não colocar credenciais no prompt da rotina, em arquivos de configuração públicos ou em logs.

## Uso manual e download

Em Configurações → Usuários, um administrador encontra a seção Backup do Boreal. “Fazer backup agora” cria uma execução manual; “Baixar cópia” exporta um arquivo NDJSON. Cópias grandes são divididas em volumes; todos os volumes devem ser guardados juntos.

O download exige sessão administrativa, usa resposta sem cache e nunca cria link público no bucket. Atualizar a página não executa um backup automático; isso depende da rotina na nuvem.

## Recuperação segura

O utilitário `tools/restore_backup.py` aceita os volumes baixados e cria uma base SQLite e uma pasta de arquivos numa pasta local NOVA. Ele valida SHA-256, volumes, quantidades, intervalos dos arquivos, chaves estrangeiras e integridade SQLite. Não escreve no banco em produção e recusa destino já existente.

Exemplo para a equipe técnica:

```text
python tools/restore_backup.py backup-volume-1.ndjson backup-volume-2.ndjson --output recuperacao-nova
```

O resultado contém `boreal.sqlite`, `files/` e o manifesto. Validar a aplicação com essa base isolada antes de planejar qualquer substituição de produção. A restauração real de produção exige autorização específica, revisão dos acessos recuperados e configuração dos bindings/segredos da plataforma; esses segredos não são exportados pelo backup de dados.

## Verificação

`tests/backups.test.mjs` cobre dados tipados, inteiros de 64 bits, binários, valores nulos, consistência durante alterações, idempotência, leases, retenção, falta de arquivos, corrupção, permissões e recuperação isolada. Para também executar o teste do utilitário Python, definir `BOREAL_TEST_PYTHON` para um executável Python disponível.
