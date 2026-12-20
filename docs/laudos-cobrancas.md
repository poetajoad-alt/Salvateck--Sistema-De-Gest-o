# Salvateck — plano de implementação de Laudos e Cobranças

## Escopo contratado

Investimento de desenvolvimento: R$ 5.500 pelos dois módulos. Infraestrutura exclusiva do cliente, consumo de IA, tarifas bancárias e manutenção continuada separados. Referência de custo não equivale a garantia de preço de terceiros.

- Laudos: central administrativa, avulso ou vinculado à OS, rascunhos, fotos, texto manual, áudio, transcrição, redação assistida, revisão, numeração, PDF multipágina, versões e compartilhamento.
- Cobranças: notas NFS-e Nacional, importação XML/PDF e manual, identificação de tomador, validação de valor líquido, integrações Asaas e Sicoob para boleto/Pix (Asaas primeiro, Sicoob em seguida), 1 a 6 parcelas com valores e vencimentos ajustáveis, emissão conjunta, pacote NF + boletos, baixa, histórico, inadimplência e integração com Financeiro/Dashboard. Juros de 2% ao mês informados pelo cliente, sujeitos à validação contratual/legal antes de ativar; não confundir com multa fixa.
- Não inclui migração integral dos módulos existentes ou emissão fiscal pelo app. Não usar IA para determinar valor, tributos, diagnóstico, registro técnico ou aprovação.

## Arquitetura e fontes oficiais

- PWA, Auth, Firestore, Storage e Functions atuais preservados. A coleção usuarios é usada para verificar a função admin e a condição de atividade no servidor; o guard de interface não é autorização.
- VPS exclusiva Salvateck: Docker, Node.js 22 inicialmente, PostgreSQL, n8n e proxy HTTPS. Banco e painel administrativo não expostos publicamente. Instâncias/usuários de banco separados para app e n8n, menor privilégio. Definir versões fixas e configuração de backup antes do deploy.
- Firestore: cadastros, OS e financeiro continuam como fontes dos módulos atuais. PDF e evidências privados no Storage. Definir a fonte primária de laudos e revisões antes de criar as tabelas; não duplicar escrita livre.
- PostgreSQL: registros de integração, documentos fiscais/metadados, cobranças/parcelas, eventos externos, fila de entrega, auditoria. Asaas será homologado primeiro e Sicoob em seguida; cada provedor será a fonte da situação e dos valores efetivamente liquidados das próprias cobranças. O backend mantém registros locais e projeção no Firestore.
- n8n orquestra transcrição/redação, sincronização e verificações. Não escreve diretamente em financeiro e não aprova documentos.
- Contratos internos autenticados, tokens Firebase validados no backend (projeto correto, conta ativa, função admin); permissões no servidor, sem confiança em UID recebido do cliente.

## Sequência e aceite por etapa

Prioridade atual: iniciar a integração de cobrança pelo Asaas e, depois da homologação, integrar Sicoob. Laudos seguem em paralelo quando possível. Confirmar credenciais de sandbox do Asaas e, para Sicoob, convênio, credenciais, mTLS/OAuth, condições, tarifas e habilitação do boleto híbrido antes de produção. Não presumir que o certificado fiscal serve para uma API bancária.

1. Fundação: repositório, contratos de domínio, testes, migrations, serviço API, Docker e healthchecks; provisionar VPS separadamente; testar backup/restore e credenciais.
2. Laudos manuais: central, dados da OS/avulso, fotos, rascunho, revisão, contador transacional e PDF. Testar acesso negado, edição, paginação e emissão idempotente.
3. Laudos com IA: áudio no Android/iOS/desktop, transcrição revisável, prompt versionado com exemplos anonimizados, saída estruturada, limite de consumo, falha com alternativa manual. Não inventar medições, diagnóstico, procedimentos ou normas. Revisão humana obrigatória, inclusive responsabilidade técnica/ART/TRT quando aplicável. Registrar versões; não reutilizar assinatura sem autorização.
4. Homologar Laudos em ambiente separado, com dados fictícios, e entregar após aceite.
5. Realizar a prova de conceito fiscal e bancária: validar titularidade/validade e autorização do certificado A1, consultar ADN da NFS-e por NSU, testar primeiro o Asaas Sandbox para boleto/Pix e registro de parcelas, depois o ambiente autorizado do Sicoob. Conferir juros em cada provedor. Se API fiscal indisponível, usar importação manual XML/PDF como contingência; sem automatizar login Gov.br. Conferir acesso ao PDF oficial.
6. Central de Cobranças: nota fiscal como origem (chave única, cancelamentos e substituições), cadastro por CPF/CNPJ, valor aprovado pelo admin, parcelas em centavos e datas civis, emitir todos os boletos após aprovação, pacote de arquivos. Emissão parcial/falhas: recuperar IDs externos antes de repetir solicitações. Não gerar Pix/código de barras fictício.
7. Conciliação: autenticar webhooks, persistir evento antes de responder sucesso, deduplicar IDs, consultar cobrança na API, validar vínculo, valor e moeda. Tratar eventos repetidos, atrasados, compensação, estornos, cancelamentos e recuperação periódica. Registrar valor original, juros, tarifa, bruto e líquido separadamente. Baixas manuais com motivo e auditoria, sem duplicidade posterior.
8. Financeiro/Dashboard e homologação: mapear cada parcela a um único lançamento, resolver previamente vínculos com receitas existentes e impedir edição direta de registros gerados pelo provedor. Estado confirmado não é saldo disponível. Definir semântica de status e datas, testar caixa e inadimplência; transferência entre contas da própria empresa não é nova receita. Recibo continua respeitando as regras existentes. Publicar somente com aceite, teste de regressão e plano de rollback.

## Registro da fundação inicial (histórico)

A pasta integracoes contém domínio puro, API local de saúde, Docker Compose, migrations de eventos e schemas fiscal/cobrancas ainda vazios, com testes. Não possui workflow n8n, adaptadores externos, rotas de negócio ou autenticação Firebase no backend ainda. Nenhuma rota de negócio, configuração Firebase, regra ou interface atual foi alterada.

Executar na raiz do repositório (Node.js 22):
```sh
node --test integracoes/testes/cobrancas.test.cjs integracoes/testes/laudos.test.cjs
```

O contrato de parcelamento usa centavos inteiros, até seis parcelas e datas ISO civis crescentes. O contrato de texto da IA exige revisão humana, mesmo com a estrutura válida; não garante correção factual. Regras de datas e limites de cada provedor serão verificados nos adaptadores, começando pelo Asaas e seguindo com Sicoob. Campos e modelo de PDF serão confirmados com o cliente.

## Credenciais e ambientes

Nunca versionar certificado .p12, senha, credenciais Asaas/Sicoob/OpenAI, conta de serviço, documentos fiscais reais ou logs com dados pessoais. O certificado deve ser disponibilizado por canal seguro; confirmar validade e trocar se houver risco de exposição. Guardar segredos fora do checkout e fora da raiz pública da PWA. Separar ambientes, contas de teste e produção; limitar retenção de áudios e históricos n8n. Restringir a superfície publicada pela Vercel antes de adicionar código de servidor. Não fazer deploy, cobrança real ou provisionamento pago nesta etapa.

## Estado atual da branch

- Consulta administrativa de NFS-e: filtros, detalhe e download protegido dos XML/PDF arquivados no bucket privado.
- Validação fiscal manual: exige XML arquivado, dados essenciais, ausência de conflito e uma justificativa do administrador; grava UID, horário e motivo. Não valida tributos automaticamente.
- Conciliação: o administrador atualiza IDs de OSs concluídas do novo ciclo; a API relê o Firestore, calcula revisão de origem e espelha os dados elegíveis no PostgreSQL. OSs antigas não são promovidas.
- Vínculos fiscais: sugestão, confirmação e rejeição auditadas; confirmação relê a OS e verifica identidade, revisão e saldos. A tela não cria lançamento no Financeiro.
- Cobranças: criação, consulta, edição e cancelamento de rascunhos e telas de acompanhamento. Emissão, aprovação, baixa bancária e projeção de parcelas no Financeiro permanecem bloqueadas até a integração Asaas ser homologada primeiro e a integração Sicoob e conciliação bancária serem concluídas em seguida.
- Laudos: contratos de domínio e estrutura inicial. A central de laudos, PDF, fluxo de revisão e recursos de IA ainda dependem das etapas seguintes.

Financeiro continua sendo a tela de lançamentos. Dashboard continua agregando indicadores. A conciliação e o acompanhamento de cobranças mostram o fluxo fiscal e bancário sem repetir lançamentos de receita ou despesa.

Executar na pasta integracoes (Node.js 22):
~~~sh
npm test
npm run test:db
~~~

Nenhuma chamada real ao Asaas ou Sicoob, emissão fiscal, publicação de regras Firebase ou alteração em produção foi habilitada nesta etapa.
