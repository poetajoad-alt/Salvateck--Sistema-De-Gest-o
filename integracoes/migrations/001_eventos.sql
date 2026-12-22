-- Inbox inicial. Não autoriza ou contabiliza pagamentos.
CREATE TABLE integracao.eventos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  provedor text NOT NULL CHECK (provedor IN ('asaas', 'nfse')),
  ambiente text NOT NULL CHECK (ambiente IN ('sandbox', 'producao')),
  evento_externo_id text NOT NULL CHECK (length(evento_externo_id) BETWEEN 1 AND 255),
  tipo text NOT NULL CHECK (length(tipo) BETWEEN 1 AND 120),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  recebido_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provedor, ambiente, evento_externo_id)
);
