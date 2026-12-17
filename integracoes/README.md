# Backend de integrações Salvateck — ambiente local

Prioridade revisada: Central de Cobranças primeiro (NFS-e Nacional e Sicoob), Laudos em paralelo na base compartilhada. Esta etapa cria apenas API de saúde e banco de eventos; nenhum pagamento real, autenticação de usuário, importação fiscal, workflow n8n ou rota de negócio está habilitado.

## Windows / PowerShell
A partir da raiz do repositório:
```powershell
cd integracoes
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
```
Preencha POSTGRES_PASSWORD com uma senha local forte e salve. Não use credenciais de produção. Confirme Docker Desktop ativo:
```powershell
docker compose config --quiet
docker compose up -d --build
docker compose ps -a
Invoke-RestMethod http://127.0.0.1:3015/health
Invoke-RestMethod http://127.0.0.1:3015/ready
docker compose logs migrate
```
Esperado: health = ok; ready = ready; migrate encerrado com código 0. API porta 3015 e PostgreSQL porta 5545, somente loopback. Ajuste API_PORT/PG_LOCAL_PORT se houver conflito. Use docker compose down para desligar sem remover dados. Não execute down -v se quiser preservar o banco.

## Testes
```powershell
node --test testes/cobrancas.test.cjs testes/laudos.test.cjs testes/api.test.cjs
```
CI executa também teste com PostgreSQL descartável. As migrations criam os schemas fiscal, cobrancas e integracao; apenas integracao contém tabelas nesta etapa. A migration 002 substitui Asaas por Sicoob sem reescrever o histórico; se houver eventos antigos do Asaas, falha sem apagar dados. O migrador usa checksum, transação e lock; tabela inbox possui chave única por provedor/ambiente/ID. Ela ainda não recebe webhooks. O teste de banco não deve ser executado em produção.

## Limites e próximos passos
- Gerar e versionar package-lock.json após primeira instalação npm confiável; até então versões transitivas não estão travadas. Fixar imagens por versão/digest antes de produção.
- Compose usa usuário inicial do PostgreSQL para facilitar desenvolvimento; separar usuários de migration, aplicação e n8n com menor privilégio antes da VPS. Não expor banco nem painel n8n.
- Criar autenticação Firebase no servidor antes de qualquer rota de negócio. Separar dados e credenciais sandbox/produção. Proteger arquivos e excluir backend da raiz publicada pela Vercel antes de integrar à main.
- Próximo incremento: adaptadores de consulta NFS-e (mTLS A1, sem login automatizado no portal) e Sicoob (ambiente de homologação autorizado); modelagem de notas/parcelas, referências idempotentes, validação dos juros e conciliação. n8n não terá acesso direto a lançamentos financeiros.
- Não guardar certificado, senha ou token de API no Git. Não habilitar cobrança real, deploy ou serviços pagos sem aprovação.
