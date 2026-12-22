# Novo ciclo operacional — fundação 04.4-A

Decisão: preservar registros operacionais anteriores como histórico somente leitura, sem migração em massa. Cadastros e contadores continuam compartilhados. Ausência de versaoFluxo ou valor numérico 1 = histórico; 2 = novo ciclo; demais valores = inválido, bloqueado para operação. Não promover registros existentes por edição.

## Ativação
Este commit é apenas a fundação do contrato, sem alterar comportamento de produção ou desenvolvimento. Antes do corte, implementar em conjunto:
- Identificação em todas as criações (incluindo Cloud Functions, OS rápida, conversões, financeiro, recibos).
- Regras Firestore e verificações Admin SDK: bloquear mutações e transformações do legado, proteger versão imutável, manter permissões de leitura existentes. Não confiar no filtro visual.
- Filtrar listas, agenda e bloqueios, notificações, dashboard, seletores e consultas de documentos vinculados. Histórico inclui todos os status antigos.
- Revisar regras de Storage, subcoleções, links diretos e service worker; preservar downloads autorizados.
- Desativar geração financeira direta de OSs novas somente quando o fluxo substituto estiver pronto; pagamentos antecipados exigem tratamento explícito.
- Testar com dados sintéticos e emuladores; confirmar pendências financeiras e garantias com cliente antes de ativar.
- Coordenar implantação front/backend/regras e impedir clientes antigos em cache de escrever sem versão. Sem deploy automático neste pacote.

A classificação é independente de status e data. O módulo puro não é uma barreira de segurança; a validação deve ser aplicada no servidor e nas regras. Não usar identificarNovoRegistro para atualizar documentos existentes.
