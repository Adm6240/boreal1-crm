# Acessos do Boreal

Acesso próprio por e-mail e senha, sobreposto à política de audiência do Sites. A publicação mantém o endereço restrito à proprietária; cadastrar um usuário na aplicação não libera automaticamente a política externa do Sites. Nenhum convite é enviado pelo cadastro.

## Primeiro acesso e usuários

Somente a identidade encaminhada e verificada da proprietária pode iniciar o primeiro cadastro administrativo. Ela deve definir uma senha antes de acessar os dados. Depois dessa definição, os cabeçalhos da plataforma não substituem a senha/sessão da aplicação. O vínculo inicial fica registrado pelo ID autenticado.

Configurações → Usuários permite adicionar, editar, desativar, definir ID, e-mail, perfil, nome de consultor e senha inicial. Desativar mantém a autoria/histórico. As contas de Felipe, Viviane, consultores e setores precisam ser cadastradas com seus e-mails reais; nenhuma identidade foi presumida. Para Viviane gerenciar usuários, selecionar Administrador; Coordenação comercial permite editar CRM e metas, mas não administrar contas nem movimentar a operação.

A senha padrão é configurável e guardada somente como hash. Novos usuários e redefinições exigem confirmação no próximo login, com opção de manter a senha atual ou definir outra. A redefinição é feita por outro administrador; o usuário pode alterar a própria senha na aba Conta. Não há envio automático de recuperação por e-mail.

## Segurança e permissões

- Hash bcrypt com custo 12; mínimo de 11 caracteres e limite explícito de 72 bytes, sem truncamento silencioso.
- Sessão opaca de 256 bits, guardada no banco por SHA-256, cookie Secure/HttpOnly/SameSite=None e Partitioned e duração máxima de 8 horas.
- Limite de tentativas por e-mail e origem de rede; mutações verificam a origem.
- Troca/redefinição de senha e desativação encerram sessões. Alteração de e-mail/perfil também invalida sessões.
- Todas as APIs de dados exigem sessão ativa e confirmação da senha inicial concluída.
- Comercial: CRM editável; configuração de metas e realizado individual filtrados no servidor; resultado geral agregado; próprios pedidos em consulta operacional. A autoria comercial dos novos pedidos é definida pelo perfil autenticado.
- Estoque, Manutenção e Expedição: leitura dos pedidos, ações somente do próprio setor. Sem acesso às APIs de CRM, usuários ou metas.
- Administrador: usuários, CRM, metas e operação. Coordenação comercial: CRM e metas, sem ações operacionais.
- As regras operacionais existentes continuam verificando etapa, revisão e dados obrigatórios, além do perfil.

## Metas e legado

Configurações de metas passam a ser persistidas em D1. No primeiro acesso administrativo, a configuração anterior do navegador é importada se ainda não existir configuração no banco; em seguida o cache anterior é removido. Consultores recebem apenas a própria distribuição individual e o total da empresa.

As atividades/anotações e oportunidades preexistentes conservam a implementação legada local/demonstrativa. Esta alteração não migra esses dados para colaboração entre dispositivos nem cria isolamento de carteira por cliente. O controle administrativo e as permissões operacionais/metas têm verificação no servidor. Antes de uso comercial amplo, a persistência compartilhada do CRM legado deve ser tratada separadamente.

## Verificação

`npm run build` e `npm test`. Testes isolados verificam login, primeira troca, redefinição, revogação, desativação, senha padrão, IDs duplicados, limites de tentativas, proteção da origem, limites por setor, privacidade das metas e telas administrativas/comerciais. Dados e senhas de teste não são inseridos em produção.
