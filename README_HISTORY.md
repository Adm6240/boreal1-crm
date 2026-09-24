# Histórico de e-mails do cliente

Os e-mails aparecem na ficha existente do cliente, junto das anotações e atividades concluídas. Não há módulo nem aba de caixa de entrada. A lista de clientes abre essa mesma ficha.

## Dados e armazenamento

- O site mantém o acesso privado definido pelo Sites. As rotas da aplicação exigem `oai-authenticated-user-id` encaminhado pelo dispatcher autenticado.
- D1 (`DB`): clientes do histórico, mensagens e metadados de anexos. R2 (`BUCKET`): mensagem original e bytes dos anexos. Os arquivos não têm URLs públicas.
- Os cadastros anteriores ainda são demonstrativos. A identificação inicial do cliente legado usa nome normalizado + UF; mudanças futuras de nome devem preservar a identidade persistida em `history_clients`.
- Anotações e atividades mantêm o comportamento preexistente. Apenas o novo histórico de e-mails utiliza armazenamento no servidor nesta etapa.
- Importação de mensagens `.eml` e `.msg`, até 10 MB e 40 anexos. Mensagens com o mesmo Message-ID não são duplicadas dentro do mesmo cliente. A versão original é preservada.
- Mensagens são listadas em páginas de 30; o corpo completo só é carregado ao expandir o registro. HTML é sanitizado e isolado, e imagens remotas não são carregadas.

## Recebimento automático por Cco — ainda não ativado

Nenhuma caixa de e-mail, alias ou domínio de recebimento foi provisionado nesta alteração. Usar o programa Outlook não identifica quem hospeda a conta nem concede acesso administrativo à caixa. O botão de copiar endereço permanece oculto enquanto a integração não estiver configurada.

A aplicação oferece `POST /api/client-history/inbound` para um receptor autenticado. Ele deve enviar a mensagem MIME original com `Content-Type: message/rfc822`, o destinatário do envelope em `X-Boreal-Recipient` e a credencial da integração em `X-Boreal-Ingest-Key`.

Para ativar, o administrador deve primeiro provisionar e validar um receptor que entregue mensagens MIME completas com anexos. O padrão de endereço será `LOCAL+TOKEN@DOMINIO`, sendo TOKEN opaco, por cliente, gerado pela aplicação. O receptor precisa preservar o destinatário original, aceitar apenas os remetentes comerciais autorizados e autenticar a entrega. A chave adicional da aplicação não substitui a autenticação do Sites: o receptor também precisa de acesso de automação compatível com o dispatcher privado. Não tornar o site público nem contornar suas restrições para habilitar o receptor.

Depois de validar o fluxo de ponta a ponta, configurar os valores de produção pelo Sites: `BOREAL_INBOUND_DOMAIN`, `BOREAL_INBOUND_LOCAL_PART`, `BOREAL_INGEST_KEY` (segredo com pelo menos 32 caracteres) e `BOREAL_INBOUND_ENABLED=true`. Os campos locais correspondentes estão em `.env.example`; nenhum segredo deve entrar no repositório.

Sem essa etapa externa, funciona a inclusão no histórico de um arquivo de e-mail salvo no Outlook. Isso não equivale ao recebimento automático em Cco e deve ser comunicado ao usuário.

## Verificação

`npm run build` preserva os arquivos visuais e mapas em `public/` e gera um Worker ESM. `npm test` verifica os formatos EML/MSG, assinatura e anexos, autenticação, duplicatas, isolamento entre clientes, recebimento com chave e fluxo da ficha. Os testes usam mensagens sintéticas e armazenamento isolado; não enviam e-mails.
