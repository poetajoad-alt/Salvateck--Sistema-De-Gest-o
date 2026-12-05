# Emissão de recibos Salvateck

## Regras de negócio

- Administradores ativos emitem recibos vinculados somente em OS agendadas ou concluídas, ou recibos avulsos explicitamente sem OS e sem lançamento financeiro. A regra é validada novamente no servidor.
- O histórico permanece acessível ao administrador em qualquer status.
- Um lançamento de receita pago e vinculado à OS pode originar um recibo válido; cancelamento libera o vínculo para reemissão com novo número.
- Recebimento manual exige confirmação explícita e não cria/edita dados financeiros. Para recebimentos idênticos (inclusive entre emissão manual e vinculada), diferencie a referência (por exemplo, parcela 1 e parcela 2).
- A emissão não altera status nem valor da OS. CPF/CNPJ é informado no recibo; não altera cadastro. A partir do modelo 2, novos recibos incluem a assinatura vetorial do responsável, autorizada pela administração. Recibos e reservas do modelo 1 permanecem no formato original.
- PDFs são gerados no servidor e armazenados em Storage privado. A função autenticada entrega o arquivo, não um link público.
- Se a geração falhar depois da reserva, retomar pelo histórico preserva o número. Cancelamentos são auditados, não apagam o documento e bloqueiam nova distribuição pelo aplicativo.

## Ativação em ambiente de testes e produção

1. Validar a branch e executar, na pasta functions, o comando node --test recibos.test.js. Não foram adicionadas dependências npm.
2. Em um projeto Firebase de homologação, testar Authentication, Firestore Rules, Storage e Functions com as contas admin/cliente/funcionário e registros fictícios. Não utilizar o ambiente real para emissões de teste.
3. Confirmar com a administração o último número utilizado fora do app (o exemplo 057 não prova que é o último). Criar, pelo console Firebase privilegiado, o documento contadores/recibos com o campo ultimoNumero do tipo inteiro. Se 057 for o último, o valor inteiro é 57. Nunca reinicializar um contador já existente.
4. Conferir projeto com firebase use salvateck-app e identidade de deploy. Publicar primeiro as regras: firebase deploy --only firestore:rules,storage
5. Publicar funções específicas: firebase deploy --only functions:emitirRecibo,functions:finalizarRecibo,functions:obterPdfRecibo,functions:cancelarRecibo
6. Verificar a execução e as permissões no Firebase. Somente então aprovar merge na main e publicação da Vercel.
7. Conferir instalação PWA e atualização do cache. Validar visualização/download/compartilhamento em Android, iOS e desktop. Caso o dispositivo não suporte Web Share de arquivos, baixar e encaminhar manualmente.

## Verificações de aceitação

- Ações em OS agendadas e concluídas, e bloqueio para demais status, inclusive acesso direto a URL e chamada direta.
- Perfil de cliente, funcionário e administrador inativo não podem ler nem emitir recibos; operações diretas no Firestore/Storage não modificam recibos, contador nem vínculos.
- Teste concorrente de emissão: números diferentes, uma emissão por vínculo, repetição idempotente da mesma tentativa; recuperação após falha de PDF.
- Pagamento parcial e integral, com e sem vínculo financeiro; não duplicar lançamento nem mudar status da OS.
- CPF/CNPJ, valores por extenso, página única, valores longos, acentos, logotipo e área de assinatura.
- Cancelamento, motivo, histórico e reemissão com número novo. O PDF original permanece arquivado no bucket e não é mais disponibilizado no app após cancelamento.
- Regressão das ações de OS, vistorias, orçamento, agenda, financeiro, autenticação e notificações.

## Observações

As regras administrativas genéricas do Firestore foram ajustadas para excluir recibos, vínculos e contador de recibos sem retirar as permissões gerais de outras coleções. Validar isso em emulador antes de publicar.

## Preenchimento automático

A OS registra valorSalvateck; data e forma de pagamento ficam em pagamentoEm e formaPagamento do lançamento vinculado em financeiro. Um único recebimento pago sem recibo ativo é selecionado automaticamente; múltiplos exigem escolha. Valor e forma registrados ficam protegidos. A data do pagamento é sempre editável no recibo: uma data válida do Financeiro é sugerida, senão a data atual. O administrador confirma a data real, que deve ser válida e não futura. A emissão não modifica o Financeiro e o vínculo continua protegido contra recibos duplicados. Sem recebimento pago, sugere-se o modo manual, data atual e valor da OS, editáveis e sujeitos à confirmação explícita do recebimento real. O pagador é sugerido pelo vínculo com cliente/condomínio e pode ser alterado. A referência inclui código e descrição da OS. Nenhuma confirmação é marcada automaticamente.

## Assinatura do responsável

O modelo 2 reutiliza os mesmos contornos vetoriais e identificação de js/pdf-assinatura.js (PDF de orçamento), empacotados em functions/recibos-assinatura.js porque o Firebase publica somente functions/. Não é necessário acessar imagem remota nem incluir dependência. O teste compara os dados vetoriais com a fonte do orçamento. Atualizar ambos os módulos se a assinatura mudar. A assinatura visual não equivale a uma assinatura digital criptográfica. O PDF de um recibo já emitido não é regenerado. Publicar emitirRecibo e finalizarRecibo juntos para que emissão e retomada usem o mesmo modelo.

## Central de Recibos e emissão avulsa

O card Recibos (somente administrador) abre emitir-recibo.html sem parâmetro os. O mesmo formulário é usado para emissão avulsa, com pagador, CPF/CNPJ, valor, referência, forma e data preenchidos manualmente. O modo avulso exige avulso: true e ordemId/financeiroId vazios; a ausência acidental de OS em chamadas vinculadas continua inválida. O contador, coleção, PDF privado, confirmação, idempotência, bloqueio de recebimentos idênticos dentro da mesma origem/OS, retomada e cancelamento são compartilhados. Não cria OS, cadastro ou financeiro. O histórico global consulta recibos autorizados do servidor, permite busca, filtros por origem/status, exibe total dos filtros e renderiza em lotes de 30 (a consulta ainda lê a coleção inteira; considerar paginação de servidor quando crescer). Registros anteriores sem avulso são classificados pelo ordemId. Acesso pela OS permanece restrito ao seu histórico. Não reinicializar o contador. Publicar as funções emitirRecibo e finalizarRecibo a partir da branch atualizada antes do frontend. Nenhuma alteração nas regras de produção é necessária. Assinatura e layout do PDF não foram modificados.

### Filtros rápidos da central

A lista começa recolhida e é exibida após selecionar um dos seis cartões: Todos, Emitidos, Em processamento, Cancelados, Avulsos e Vinculados à OS. Os contadores representam o histórico completo, inclusive registros cancelados. A busca e o total aparecem dentro da categoria selecionada; clicar novamente no cartão ativo ou em Recolher fecha os resultados. Após emitir, os filtros são atualizados e a lista volta a ficar recolhida. O histórico da tela vinculada à OS mantém o comportamento anterior.
