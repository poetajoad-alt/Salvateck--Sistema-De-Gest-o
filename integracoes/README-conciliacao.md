# Conciliação fiscal de OS

Esta etapa liga notas NFS-e arquivadas a ordens concluídas e registra a
conferência administrativa no PostgreSQL. O fluxo é acessado em
conciliacao-fiscal.html; a nota precisa estar validada antes de criar
sugestões.

## Fontes e critérios

- PostgreSQL guarda notas importadas, metadados de XML/PDF, snapshots de OS e
  vínculos com histórico de auditoria.
- Firestore continua sendo a fonte oficial da OS. O navegador envia só os IDs;
  a API relê cada documento no servidor antes de sincronizar ou confirmar.
- Uma OS fica elegível quando a fonte confirma versaoFluxo igual a 2,
  status concluída, valorSalvateck positivo e documento fiscal válido do
  condomínio/tomador. Os campos usados na revisão são ID, código, versão,
  status, prestador, tomador e valor. A revisão SHA-256 detecta alteração
  desses campos.
- OSs antigas, incompletas, com outra versão ou ainda abertas não são
  importadas como elegíveis. A migration 011 inicia snapshots antigos como
  inelegíveis; a sincronização atualiza o estado após nova leitura do Firestore.
- O tomador da OS precisa coincidir com o documento da nota; prestador e
  ambiente também devem coincidir. Limites de valor são conferidos em centavos.

## Uso pela tela

1. Abra uma nota em notas-fiscais.html e confira o XML, os dados do prestador e
   tomador, o ambiente e os valores.
2. Registre a validação manual com um motivo objetivo. Notas com conflito ou
   sem XML arquivado ficam bloqueadas.
3. Abra a conciliação da nota e clique em Atualizar OSs. O cliente coleta os
   IDs de OSs concluídas do novo ciclo, em lotes de até 100; o servidor
   revalida os documentos.
4. Confira os candidatos e o saldo. Uma sugestão fica pendente de revisão.
5. Confirme ou rejeite cada sugestão com uma justificativa. Confirmação relê
   a OS no Firestore e revalida sua revisão antes da transação PostgreSQL.

## Auditoria e fronteiras

Validação de nota registra UID, horário e motivo. Sugestões registram UID,
horário e evidência do método. Confirmações e rejeições registram UID, horário
e justificativa; o histórico é exibido dentro da conciliação.

A conciliação não cria nem altera lançamentos no Financeiro, não calcula
indicadores do Dashboard e não emite cobranças. A tela de Financeiro continua
responsável pelos lançamentos existentes; o Dashboard continua responsável
pelos indicadores. A próxima integração de cobrança será o Asaas; Sicoob vem
em seguida, depois da homologação. Nenhum dos dois adaptadores está ativo nesta
etapa. Não são gerados boletos, QR codes, códigos de barras ou baixas fictícias.

## Verificação local

Na pasta integracoes, usando Node.js 22:

~~~sh
npm test
npm run test:db
~~~

Para abrir no Live Server, deixe a API local ativa com os overrides Firebase e
fiscal. Adicione a origem exata do Live Server a FISCAL_WEB_ORIGINS. O endpoint
usa a configuração local de ambiente e CNPJ do prestador; nenhum dos dois é
aceito do navegador.
