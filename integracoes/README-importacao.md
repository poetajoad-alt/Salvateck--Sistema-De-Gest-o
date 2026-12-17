# Persistência inicial de NFS-e

Migration 005 adiciona hash SHA-256 e versão do XML original a fiscal.notas_fiscais, além de fiscal.conflitos_importacao. Não altera as migrations 001 a 004.

O serviço interno src/fiscal/importar-xml.cjs recebe o XML e contexto fiscal confiável, chama o leitor, e grava os metadados em transação. A chave fiscal única por ambiente impede duplicações concorrentes. Reimportação do mesmo hash retorna o registro anterior sem mudar seu estado. Hash diferente (ou registro antigo sem hash) gera registro de conflito sem substituir valores ou situação fiscal. Repetições do mesmo conflito não duplicam registros. Identidade divergente é rejeitada. A divergência por bytes pode refletir apenas formatação; exige conferência e não prova fraude.

A importação nunca aprova uma nota. O status inicial é pendente_validacao. Não há geração de cobrança, conexão com o Sicoob ou ADN, nem endpoint de negócio. O hash não substitui assinatura digital e não comprova autenticidade. O XML/PDF original ainda não é persistido; a etapa de Storage privado e preservação das evidências precede o uso real. A resolução de conflitos, a indicação de bloqueio no fluxo de aprovação, o controle de eventos fiscais e o cursor NSU também ainda serão implementados. O serviço não deve ser usado em produção antes desses controles e da autorização Firebase.

Teste automatizado com PostgreSQL descartável cobre importação concorrente, repetição, preservação de situação cancelada, divergência e isolamento do contexto. Não usar notas reais nos testes versionados.

A partir de integracoes:
```powershell
docker compose up -d --build api
docker compose logs migrate
Invoke-RestMethod http://127.0.0.1:3015/ready
docker compose exec db psql -U salvateck_local -d salvateck_integracoes -P pager=off -c "\dt fiscal.*"
```
