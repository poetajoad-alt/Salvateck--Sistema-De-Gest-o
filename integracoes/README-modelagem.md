# Modelagem física inicial — Fiscal e Cobranças

Migrations 003 e 004 são aditivas. Não alteram migrations já aplicadas.
- fiscal: notas_fiscais, documentos_fiscais e sincronizacoes.
- cobrancas: cobrancas, parcelas, boletos e pagamentos.
- integracao: migrations e eventos preexistentes.

Valores de operações em centavos (bigint; converter sem perda de precisão no Node); vencimentos em date, instantes em timestamptz. Identificadores de cadastros/Financeiro referenciam Firestore, não replicam os cadastros. A aplicação verificará a existência e autorização desses vínculos. Dados de teste e produção têm escopo separado; usar bancos e credenciais independentes também. Sem segredos no banco nem URLs públicas de documentos. Dados de pagadores são privados e terão acesso controlado.

Regras de integridade: nota única por ambiente/chave, apenas uma cobrança não cancelada por nota, até seis parcelas numeradas e datas distintas, uma tentativa de boleto ativa por parcela (inclusive registro incerto), pagamento deduplicado por referência e natureza, referências entre tabelas não cruzam ambientes. Parcelas podem existir em rascunho sem boleto. Não reemitir em caso de timeout até consultar o provedor. Cancelamento de cobrança com pagamentos depende de tratamento de estorno/saldo, não basta atualizar status.

Juros de 2% ao mês = 200 pontos-base, informados pelo cliente. Default zero até aprovação da regra e homologação bancária/legal; multa separada. Nenhum cálculo de tributos nem juros real implementado. Não se pressupõe formato dos identificadores externos ou suporte específico do Sicoob sem documentação/credenciais homologadas.

Próximas etapas: serviço transacional para aprovar plano de parcelas (soma exata, quantidade e datas em ordem, elegibilidade fiscal); autenticação Firebase e regras de acesso; parser XML seguro; prova de conceito NFS-e e Sicoob em ambiente autorizado; conciliação/auditoria/outbox para Financeiro, com proteção contra duplicidade e estornos. Os schemas de Laudos e tabelas complementares não fazem parte deste incremento.

Aplicação local a partir de integracoes:
```powershell
docker compose up -d --build api
docker compose ps -a
Invoke-RestMethod http://127.0.0.1:3015/ready
```
O migrador aplica somente arquivos novos, e o readiness confirma o histórico completo. Não executar down -v. Ainda não há endpoints de negócio.
