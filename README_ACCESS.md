# Acessos do Boreal

## Versão de produção 1.00

A versão 1.00 inicia o gerenciamento de pedidos em produção. A migração `0026_production_order_reset.sql` remove uma única vez os pedidos da fase beta e seus registros derivados de expedição e manutenção, reverte as respectivas baixas de estoque e preserva clientes, atividades, usuários, entradas de mercadoria e fases definidas manualmente.

## Regras de segurança

- Senhas temporárias individuais são obrigatórias. Novos usuários e redefinições nunca usam a senha padrão compartilhada.
- No primeiro acesso, é obrigatório escolher uma senha diferente. Não reintroduzir keepCurrent.
- A migração de segurança encerra sessões anteriores, exige troca pessoal e desativa as três contas genéricas de setor e outros acessos ainda ligados a hashes compartilhados. A conta proprietária e todos os históricos são preservados. Administradores devem cadastrar pessoas individuais para os setores; contas pessoais bloqueadas precisam de redefinição individual e reativação.
- Bcrypt custo 12, limite de 72 bytes, sessões opacas de oito horas, cookies Secure/HttpOnly e revogação em alterações relevantes.
- APIs de dados verificam sessão e conclusão da troca inicial. Mutações verificam Origin quando presente.
- Consultores acessam somente clientes vinculados às suas atividades importadas, pedidos, cadastros próprios ou autorizações adicionais de administrador. Toda leitura de mensagens, anexos e originais e toda alteração de cliente ou fase verifica essa carteira no servidor.
- As autorizações adicionais ficam em client_access. A tela de Usuários oferece concessão explícita. Remover uma concessão adicional não retira vínculos comerciais derivados de atividades/pedidos; revisar esses vínculos ou desativar a conta quando necessário.
- Estoque, Manutenção e Expedição mantêm permissões de operação por setor; administradores e coordenação mantêm acesso amplo ao CRM.
- Atividades novas são persistidas em user_activities por ID autenticado, com controle de revisão. Registros importados mantêm persistência existente.
- Rascunhos da aba usam AES-GCM com chave de usuário fornecida apenas em sua sessão autenticada. Não armazenar essa chave no navegador.
- Dados locais antigos são migrados no primeiro acesso. Administradores podem migrar todos os proprietários. Consultores migram somente registros identificados como seus; registros antigos de outras pessoas são preservados para migração por administrador no mesmo navegador. Não apagar dados antigos sem confirmar persistência.
- Logout aguarda gravações pendentes, limpa estado pessoal e recarrega a página em produção.
- Conteúdo HTML tem CSP e políticas de referência e permissões. Preservar origens de enquadramento do ChatGPT e conteúdo isolado dos e-mails.
- Exemplos de interface ficam somente em tests/fixtures, nunca em public ou no pacote de produção. Testes podem injetá-los; servidores não devem disponibilizá-los.
- A biblioteca de planilhas usa versão corrigida 0.20.3 do CDN oficial SheetJS. Não voltar ao pacote npm 0.18.5.
- security_events registra autenticação, mudanças de senha, gestão de usuários, carteiras e persistência. Não registrar senhas, tokens ou corpos de e-mail.

## Limites operacionais

O código não configura MFA nem a política de backup/restauração de D1 e R2. Esses controles devem ser confirmados na plataforma e na administração da empresa. A audience pública é preservada; dados permanecem protegidos pela autenticação própria. Não assumir que a lista de audiência externa limita um site público.

## Verificação

Executar build e testes antes de publicar. Cenários de segurança cobrem acessos cruzados, autorização administrativa, proteção de arquivos, atividades pessoais, conflitos de revisão, remoção de exemplos públicos, cabeçalhos, versões de dependências e migrações. Usar apenas dados fictícios nas verificações.

O conector de impressão USB usa exclusivamente http://127.0.0.1:19183, origem exata e token aleatório local. CSP permite somente esse destino de loopback. O código de conexão fica em memória da aba e não é guardado em sessionStorage; após novo login, informar novamente o código do conector.
