# API administrativa de consulta e download fiscal

Incremento somente de leitura, sem emissão, alteração fiscal, cobrança ou
deploy. Usa Firebase Auth (token verificado e revogação consultada) e perfil
Firestore ativo com role admin. O cliente nunca fornece bucket, caminho, CNPJ
do prestador ou ambiente; a API usa FISCAL_AMBIENTE e FISCAL_PRESTADOR_DOCUMENTO
do servidor, já configurados no override fiscal local. Sem configuração
válida, as rotas respondem 503 após autorização. O ambiente de produção fiscal
não significa deploy do sistema. O sandbox nunca aparece nas consultas
configuradas para producao, e vice-versa.

## Contrato HTTP (localhost:3015)

Todas as rotas exigem `Authorization: Bearer <ID token Firebase>`. Nunca
colocar token na URL, colar em chat ou guardar em logs.

- GET /fiscal/notas — lista (itens, pagina, limite, temMais). Página padrão 1,
  limite 25, máximo 100; ordenação por emissão decrescente, depois ID
  decrescente. Paginação por offset (pode deslocar registros se houver
  importações simultâneas). Parâmetros opcionais, uma vez cada:
  - status: pendente_validacao, valida, cancelada, substituida
  - de / ate: YYYY-MM-DD, inclusivos, datas conforme America/Sao_Paulo
  - clienteId / condominioId: ID Firebase vinculado (exato, ainda não há
    processo automático de vinculação)
  - tomadorDocumento: CNPJ/CPF do tomador, somente dígitos
  - numero: número exato da nota
  - pagina / limite: inteiros positivos (pagina até 1000)
- GET /fiscal/notas/1 — detalhe, com descrição, chave de acesso e campos fiscais.
- GET /fiscal/notas/1/documentos/xml
- GET /fiscal/notas/1/documentos/pdf

Lista/detalhe retornam valores em centavos como strings decimais exatas, ou
null quando não conhecido, status fiscal persistido, indicador de conflitos
de importação e documentos referenciados (formato e tamanho, não URLs).
Não confirmam autenticidade da nota nem disponibilidade remota; esta é
conferida no momento do download. Requisições autenticadas de outro ambiente
ou prestador respondem 404, sem expor se o recurso existe.

Download confere o caminho determinístico, bucket configurado, geração,
tipo, tamanho e SHA-256 antes de retornar bytes (attachment, no-store,
sem redirecionamento nem URL pública). No máximo dois downloads simultâneos
em andamento na camada de consulta por processo; arquivos limitados a 2 MiB
(XML) e 10 MiB (PDF). A integridade não equivale a verificação fiscal ou
antimalware. Não visualizar conteúdo não confiável inline. 400 para
filtros/IDs inválidos, 401 sem autenticação, 403 sem papel admin ativo,
404 se nota/documento não encontrado no escopo, 503 em caso de falha do
banco, Storage, configuração ou autenticação. Mensagens sem PII ou segredos.

Não habilitar CORS amplo. Não publicar em produção sem rever IAM mínimo,
credenciais, isolamento, TLS/proxy, auditoria de acesso, limites de requisições
e retenção; não incluir documentos ou tokens em logs. O Storage continua
privado; a API não concede acessos diretos aos clientes.
