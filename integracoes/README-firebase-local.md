# Habilitação local do Firebase (opcional)

A configuração padrão continua com autenticação desativada. O arquivo docker-compose.firebase.yml é um override explícito para desenvolvimento local, monta somente na API a credencial de uma conta de serviço autorizada para salvateck-app, em modo somente leitura. Não usar credenciais de outros projetos, não reutilizar chave pessoal de outro aplicativo, não criar chaves administrativas amplas por conveniência. Validar IAM mínimo necessário para consultar usuário do Authentication e ler perfil no Firestore. Se possível, preferir identidade de workload/credenciais temporárias no ambiente definitivo. Não copiar a credencial para o repositório, build, .env ou chat.

Com a credencial externa já existente e autorizada, no PowerShell dentro de integracoes:

```powershell
$env:SALVATECK_FIREBASE_CREDENTIALS = 'C:/caminho/externo/credencial-salvateck.json'
Test-Path -LiteralPath $env:SALVATECK_FIREBASE_CREDENTIALS -PathType Leaf
docker compose -f docker-compose.yml -f docker-compose.firebase.yml up -d --build api
Invoke-RestMethod http://127.0.0.1:3015/ready
curl.exe -i http://127.0.0.1:3015/auth/me
```

O resultado sem token deve ser HTTP 401, não 200. Isto comprova que a rota está ativada e recusa requisições anônimas, mas não comprova conectividade real ou autorização da conta de serviço. A validação autenticada será feita separadamente usando um ID token de sessão legítima do administrador, sem publicar o token. Nunca imprimir a credencial ou o token em logs.

Para voltar ao modo local sem Firebase:
```powershell
docker compose -f docker-compose.yml up -d --force-recreate api
```

Manter FIREBASE_AUTH_ENABLED=false no .env padrão. Nenhuma alteração ao banco ou aos usuários existentes é necessária.
