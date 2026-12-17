# Autenticação Firebase — fundação

O backend novo aproveita o Firebase Authentication do projeto salvateck-app. A regra de acesso é idêntica a validarAdministrador de functions/index.js: documento usuarios/{uid}, role exatamente admin e ativo booleano true. O Firebase Admin verifica o ID token (incluindo revogação/conta desativada) e consulta o perfil a cada requisição. Não confiar em permissões enviadas pelo navegador.

GET /auth/me é uma rota de diagnóstico local, sem dados fiscais. Respostas: 200 admin ativo, 401 token ausente/inválido/expirado/revogado, 403 perfil sem autorização, 503 autenticação desativada ou indisponível. /health e /ready permanecem públicos e /ready verifica apenas o banco/migrations, não autenticação. Não foram expostas rotas fiscais ou bancárias.

FIREBASE_AUTH_ENABLED=false é o padrão. Nenhuma credencial é necessária para validar esta versão localmente. Não ativar antes de configurar ADC (Application Default Credentials) autorizada no processo do backend. Em ambiente Docker, a credencial deverá ser fornecida por montagem somente leitura ou identidade de workload; não copiar chave privada para imagem, .env, GitHub ou chat. A configuração de credencial e os testes reais são uma etapa separada. O projeto é fixado em salvateck-app, sem emuladores neste modo. Em produção, usar HTTPS, origem autorizada ou proxy de mesma origem, IAM de mínimo privilégio e limitação de requisições. Não alterar rules, funções, contas ou login existentes. O teste automatizado usa adaptadores fictícios, não conecta ao Firebase real.

Após atualizar a branch, em integracoes:
```powershell
docker compose up -d --build api
Invoke-RestMethod http://127.0.0.1:3015/ready
curl.exe -i http://127.0.0.1:3015/auth/me
```
Esperado: ready e HTTP 503 com {"status":"auth_unavailable"}. O erro controlado confirma a rota fechada até credenciais serem configuradas. Não é uma confirmação de conexão real ao Firebase.
