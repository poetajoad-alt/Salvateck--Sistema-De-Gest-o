# Salvateck — plano de implementação de Laudos e Cobranças

## Escopo contratado

Investimento de desenvolvimento: R$ 5.500 pelos dois módulos. Infraestrutura exclusiva do cliente, consumo de IA, tarifas bancárias e manutenção continuada separados. Referência de custo não equivale a garantia de preço de terceiros.

- Laudos: central administrativa, avulso ou vinculado à OS, rascunhos, fotos, texto manual, áudio, transcrição, redação assistida, revisão, numeração, PDF multipágina, versões e compartilhamento.
- Cobranças: notas NFS-e Nacional, importação XML/PDF e manual, identificação de tomador, validação de valor líquido, Asaas (boleto/Pix), 1 a 6 parcelas com valores e vencimentos ajustáveis, emissão conjunta, pacote NF + boletos, baixa, histórico, inadimplência e integração com Financeiro/Dashboard. Juros de 2% ao mês informados pelo cliente, sujeitos à validação contratual/legal antes de ativar; não confundir com multa fixa.
- Não inclui migração integral dos módulos existentes ou emissão fiscal pelo app. Não usar IA para determinar valor, tributos, diagnóstico, registro técnico ou aprovação.

## Arquitetura e fontes oficiais

- PWA, Auth, Firestore, Storage e Functions atuais preservados. A coleção usuarios é usada para verificar a função admin e a condição de atividade no servidor; o guard de interface não é autorização.
- VPS exclusiva Salvateck: Docker, Node.js 22 inicialmente, PostgreSQL, n8n e proxy HTTPS. Banco e painel administrativo não expostos publicamente. Instâncias/usuários de banco separados para app e n8n, menor privilégio. Definir versões fixas e configuração de backup antes do deploy.
- Firestore: cadastros, OS e financeiro continuam como fontes dos módulos atuais. PDF e evidências privados no Storage. Definir a fonte primária de laudos e revisões antes de criar as tabelas; não duplicar escrita livre.
- PostgreSQL: registros de integração, documentos fiscais/metadados, cobranças/parcelas, eventos externos, fila de entrega, auditoria. Asaas é a fonte da situação bancária e dos valores efetivamente liquidados; o backend mantém registros locais e projeção no Firestore.
- n8n orquestra transcrição/redação, sincronização e verificações. Não escreve diretamente em financeiro e não aprova documentos.
- Contratos internos autenticados, tokens Firebase validados no backend (projeto correto, conta ativa, função admin); permissões no servidor, sem confiança em UID recebido do cliente.

## Sequência e aceite por etapa

1. Fundação: repositório, contratos de domínio, testes, migrations, serviço API, Docker e healthchecks; provisionar VPS separadamente; testar backup/restore e credenciais.
2. Laudos manuais: central, dados da OS/avulso, fotos, rascunho, revisão, contador transacional e PDF. Testar acesso negado, edição, paginação e emissão idempotente.
3. Laudos com IA: áudio no Android/iOS/desktop, transcrição revisável, prompt versionado com exemplos anonimizados, saída estruturada, limite de consumo, falha com alternativa manual. Não inventar medições, diagnóstico, procedimentos ou normas. Revisão humana obrigatória, inclusive responsabilidade técnica/ART/TRT quando aplicável. Registrar versões; não reutilizar assinatura sem autorização.
4. Homologar Laudos em ambiente separado, com dados fictícios, e entregar após aceite.
5. Em paralelo às etapas anteriores, realizar prova de conceito fiscal e bancária: validar titularidade/validade e autorização do certificado A1, consultar ADN da NFS-e por NSU, usar Sandbox do Asaas e conferir boleto/Pix, registro de todas as parcelas e juros. Se API fiscal indisponível, importação manual XML/PDF como contingência; sem automatizar login Gov.br. Conferir acesso ao PDF oficial.
6. Central de Cobranças: nota fiscal como origem (chave única, cancelamentos e substituições), cadastro por CPF/CNPJ, valor aprovado pelo admin, parcelas em centavos e datas civis, emitir todos os boletos após aprovação, pacote de arquivos. Emissão parcial/falhas: recuperar IDs externos antes de repetir solicitações. Não gerar Pix/código de barras fictício.
7. Conciliação: autenticar webhooks, persistir evento antes de responder sucesso, deduplicar IDs, consultar cobrança na API, validar vínculo, valor e moeda. Tratar eventos repetidos, atrasados, compensação, estornos, cancelamentos e recuperação periódica. Registrar valor original, juros, tarifa, bruto e líquido separadamente. Baixas manuais com motivo e auditoria, sem duplicidade posterior.
8. Financeiro/Dashboard e homologação: mapear cada parcela a um único lançamento, resolver previamente vínculos com receitas existentes e impedir edição direta de registros gerados pelo provedor. Estado confirmado não é saldo disponível. Definir semântica de status e datas, testar caixa e inadimplência; transferência Asaas para Nubank não é nova receita. Recibo continua respeitando as regras existentes. Publicar somente com aceite, teste de regressão e plano de rollback.

## Primeira entrega de código

A pasta integracoes contém apenas domínio puro e testes iniciais. Não possui servidor, migrations, workflow n8n ou conectores externos ainda. Não requer instalação de dependências. Nenhuma rota, configuração Firebase, regra ou interface atual foi alterada.

Executar na raiz do repositório (Node.js 22):
```sh
node --test integracoes/testes/cobrancas.test.cjs integracoes/testes/laudos.test.cjs
```

O contrato de parcelamento usa centavos inteiros, até seis parcelas e datas ISO civis crescentes. O contrato de texto da IA exige revisão humana, mesmo com a estrutura válida; não garante correção factual. Regras de datas aceitas pelo Asaas e limites bancários serão verificadas no adaptador. Campos e modelo de PDF serão confirmados com o cliente.

## Credenciais e ambientes

Nunca versionar certificado .p12, senha, token Asaas/OpenAI, conta de serviço, documentos fiscais reais ou logs com dados pessoais. O certificado deve ser disponibilizado por canal seguro; confirmar validade e trocar se houver risco de exposição. Guardar segredos fora do checkout e fora da raiz pública da PWA. Separar ambientes, contas de teste e produção; limitar retenção de áudios e históricos n8n. Restringir a superfície publicada pela Vercel antes de adicionar código de servidor. Não fazer deploy, cobrança real ou provisionamento pago nesta etapa.
