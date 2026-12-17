-- Preserva o checksum da migration 001 e não elimina eventos existentes.
-- Se houver registros Asaas, a nova restrição falha e a transação reverte.
ALTER TABLE integracao.eventos DROP CONSTRAINT eventos_provedor_check;
ALTER TABLE integracao.eventos ADD CONSTRAINT eventos_provedor_check
  CHECK (provedor IN ('sicoob', 'nfse'));

-- Namespaces reservados; tabelas de negócio serão modeladas separadamente.
CREATE SCHEMA IF NOT EXISTS fiscal;
CREATE SCHEMA IF NOT EXISTS cobrancas;
