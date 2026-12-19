-- Controle otimista de edição; registros legados começam na versão 1.
ALTER TABLE cobrancas.cobrancas ADD COLUMN versao integer NOT NULL DEFAULT 1 CHECK (versao > 0);

-- Histórico transacional: não contém credenciais nem documentos fiscais.
CREATE TABLE cobrancas.historico (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cobranca_id bigint NOT NULL,
  ambiente text NOT NULL,
  versao_anterior integer NOT NULL CHECK (versao_anterior > 0),
  versao_nova integer NOT NULL CHECK (versao_nova = versao_anterior + 1),
  acao text NOT NULL CHECK (acao IN ('edicao','cancelamento')),
  responsavel_uid text NOT NULL CHECK (length(btrim(responsavel_uid)) BETWEEN 1 AND 128),
  motivo text CHECK (length(btrim(motivo)) BETWEEN 1 AND 500),
  anterior jsonb NOT NULL CHECK (jsonb_typeof(anterior) = 'object'),
  posterior jsonb NOT NULL CHECK (jsonb_typeof(posterior) = 'object'),
  criado_em timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (cobranca_id, ambiente) REFERENCES cobrancas.cobrancas(id, ambiente),
  UNIQUE (cobranca_id, versao_nova),
  CHECK (acao <> 'cancelamento' OR motivo IS NOT NULL)
);
-- O serviço grava a revisão na mesma transação da alteração.
-- Permissões de produção deverão impedir UPDATE/DELETE no histórico.
