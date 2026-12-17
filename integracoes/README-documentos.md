# Documentos fiscais privados (incremento local)

PostgreSQL guarda a referência, tamanho, SHA-256 e geração do objeto. XML/PDF
originais ficam em um bucket Google Cloud Storage exclusivo no projeto
salvateck-app, acessível pelo Firebase Admin SDK. Não usar o bucket de imagens
e recibos atual. Não criar URLs assinadas, tokens de download, ACLs públicas,
nem vincular o bucket fiscal a aplicativos clientes. As regras Storage atuais
não foram alteradas. O IAM do bucket e do projeto precisa ser revisado.

Configuração manual (não altera o bucket existente):
- Criar novo bucket com nome globalmente único `salvateck-fiscal-...`,
  classe Standard, acesso uniforme e prevenção de acesso público **enforced**.
  Selecionar localização conforme a política de dados da empresa; não configurar
  expiração/deleção automática. Conferir cobrança e orçamento antes de criar.
- Confirmar o número do projeto salvateck-app no console.
- Conceder à identidade autorizada somente storage.buckets.get,
  storage.objects.create e storage.objects.get no bucket fiscal (avaliar
  papel personalizado e permissões herdadas, não conceder storage.admin
  à API). Não reutilizar a chave de outro projeto. Revisar IAM antes de
  gravar documentos reais; manter credencial fora do repo como no README-firebase-local.
- Configurar variáveis FISCAL_STORAGE_BUCKET (sem gs://),
  FISCAL_STORAGE_PROJECT_NUMBER, FISCAL_AMBIENTE e FISCAL_PRESTADOR_DOCUMENTO
  (confirmados independentemente) no ambiente local. Usar os três arquivos
  Compose: docker-compose.yml, docker-compose.firebase.yml e docker-compose.fiscal.yml.
- `docker compose exec -T api node src/fiscal/arquivar-local.cjs --check`
  verifica projeto, acesso uniforme e bloqueio de acesso público. Não escreve.
  O número do projeto e o nome do bucket são configuração confiável, não
  parâmetros vindos de HTTP. O check não substitui revisão de IAM nem prova
  permissão de escrita.

Arquivamento local (etapa posterior ao check): o comando `--arquivar` recebe
JSON em stdin: notaId (string), xml (base64), pdf (base64, opcional),
pdfConferido (true se o operador conferiu que o PDF corresponde ao XML).
O XML deve corresponder exatamente ao hash e identidade já importados; não
aceita substituição. O PDF só recebe validação superficial de formato/tamanho
(máximo 10 MiB); não comprova autenticidade, correspondência ou ausência de
conteúdo malicioso. Não há rota HTTP, download no frontend ou aprovação fiscal.
A nota preserva seu status, inclusive pendente_validacao.

Nomes determinísticos por ambiente, hash da chave e hash do documento;
upload condicional sem substituir objetos. Confirmação por leitura da geração
e conferência dos bytes. A transação PostgreSQL bloqueia a nota e confirma
as referências juntas. Storage e PostgreSQL não têm transação distribuída:
falha após upload pode deixar objeto sem referência; repetir com os mesmos
bytes para recuperar, não excluir automaticamente. Arquivos divergentes
exigem revisão futura. A migration 006 pressupõe documentos_fiscais vazia,
como nos incrementos anteriores; se houver linhas antigas, parar e revisar
em vez de preencher referências fictícias.

Testes: simulação do Storage e banco descartável. A validação real do bucket,
IAM, upload repetido e restauração em ambiente autorizado é obrigatória antes
de uso operacional. Sem nova permissão, sem emissão de boletos e sem deploy.
