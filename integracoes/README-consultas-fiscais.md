# API administrativa fiscal e conciliação de OS

Consulta e revisão administrativa de documentos fiscais, sem emissão fiscal,
emissão bancária ou deploy. Usa Firebase Auth (token verificado e revogação consultada) e perfil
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

## Revisão fiscal e conciliação de OS

As operações abaixo também exigem administrador ativo. Os motivos informados
ficam limitados a 8–500 caracteres e são gravados junto do UID autenticado e do
horário no PostgreSQL.

- POST /fiscal/notas/1/validar — { "motivo": "XML, tomador, ambiente e valores conferidos." }.
  Só libera nota pendente com XML arquivado, dados essenciais válidos e sem
  conflito de importação. A validação é manual; não verifica autenticidade nem
  tributos.
- POST /fiscal/ordens/sincronizar — { "ids": ["id-firestore"] }, até 100 IDs
  únicos por chamada. O servidor relê cada documento na coleção ordens do Firestore.
  Apenas registros versaoFluxo igual a 2 e status concluída, com valor e
  documento do tomador válidos, ficam elegíveis. Registros antigos ou
  incompletos não são promovidos.
- GET /fiscal/notas/1/conciliacao — retorna candidatos compatíveis e histórico
  de vínculos no escopo de ambiente e prestador.
- POST /fiscal/notas/1/conciliacao/alocacoes — { "osId": "id-firestore", "valorCentavos": "37000" }.
  Cria uma sugestão manual e registra o UID de quem criou.
- POST /fiscal/alocacoes/9/confirmar — { "motivo": "Nota, tomador e valor conferidos." }.
  Relê a OS no Firestore e confere revisão, identidade e saldos antes de
  confirmar.
- POST /fiscal/alocacoes/9/rejeitar — { "motivo": "A OS não corresponde ao serviço da nota." }.
  Registra responsável, horário e motivo da rejeição.

A migração 011 acrescenta campos de auditoria e bloqueia OSs existentes até
que sejam relidas. Vínculos confirmados ficam registrados nesta conciliação;
este fluxo não cria nem altera lançamentos no Financeiro ou indicadores do
Dashboard.


## Tela administrativa de notas fiscais

A página `notas-fiscais.html` é uma consulta documental para administradores. Ela lista notas com filtros de status/período, apresenta os dados fiscais e baixa XML/PDF pelo endpoint autenticado. Não calcula indicadores financeiros nem substitui o Financeiro ou o Dashboard.

Para acesso pelo navegador, configure `FISCAL_WEB_ORIGINS` no `.env` com as origens exatas autorizadas, separadas por vírgula (por exemplo, `http://localhost:5500,http://127.0.0.1:5500` em desenvolvimento), e reinicie a API com os arquivos Compose Firebase e fiscal. A lista é restrita a HTTPS ou HTTP local em desenvolvimento; não use curingas. Em produção, a página precisa apontar para uma API HTTPS publicada e incluir somente a origem oficial da aplicação nessa variável. O endereço da API pode ser definido antes de carregar `js/notas-fiscais.js` por `window.SALVATECK_INTEGRACOES_API`; sem essa configuração, a página usa `http://127.0.0.1:3015` para desenvolvimento local.
