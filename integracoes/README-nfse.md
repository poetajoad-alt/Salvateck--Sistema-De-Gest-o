# NFS-e Nacional — etapa de extração de XML

Leitor inicial em src/fiscal/nfse-xml.cjs. Recebe XML UTF-8 e contexto confiável do servidor (ambiente e documento do prestador); extrai chave, número, data de processamento dhProc, emitente, tomador, serviço, valores em centavos e hash SHA-256. Campos de valores ausentes não são estimados. Aceita documentos com estrutura NFSe/infNFSe/DPS/infDPS e versões declaradas 1.00/1.01; ainda requer homologação com XML real e XSD oficial. Documentos com CNPJ alfanumérico ou layout diferente não são aceitos nesta versão. CPF/CNPJ têm verificação estrutural, não de dígito verificador. Nota de ajuste identificada por finNFSe diferente de 0 é rejeitada; outras modalidades devem ser analisadas na homologação.

Limites de segurança: XML máximo 2 MiB, parser estrito com namespaces, DTD proibido, profundidade limitada, duplicidade de campos/grupos relevantes rejeitada. Não resolve entidades externas. Não valida assinatura, autenticidade, autorização fiscal, nem eventos de cancelamento. Não consulta portal, não usa certificado, não grava dados e não expõe rota HTTP. Retorna sempre pendente_validacao. Não encaminhar saída diretamente à emissão bancária. Usar somente dados fictícios nos testes versionados.

Fontes para mapeamento inicial:
- https://www.gov.br/nfse/pt-br/perguntas-frequentes
- https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica
- https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/rtc

A partir de integracoes:
```powershell
docker compose up -d --build api
docker compose exec -T api node -e "require('./src/fiscal/nfse-xml.cjs'); console.log('Leitor XML carregado')"
Invoke-RestMethod http://127.0.0.1:3015/ready
```

Para executar testes na máquina com Node e npm:
```powershell
npm install
npm test
```

Dependência saxes fixada em 6.0.0. Ainda falta gerar e versionar package-lock.json para travar dependências transitivas. Próximas etapas: testar amostra anonimizada sem versionar documento real; implementar autenticação, armazenamento privado e persistência transacional por ambiente/chave, preservar conflitos para revisão, verificar XSD e situação/autenticidade fiscal, e depois integrar a API ADN via mTLS. Nenhuma migration nova nesta etapa.
