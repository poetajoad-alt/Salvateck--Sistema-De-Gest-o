-- Amplia provedores sem alterar migrations anteriores ou registros existentes.
ALTER TABLE integracao.eventos DROP CONSTRAINT eventos_provedor_check;
ALTER TABLE integracao.eventos ADD CONSTRAINT eventos_provedor_check CHECK (provedor IN ('asaas','sicoob','nfse'));
ALTER TABLE cobrancas.boletos DROP CONSTRAINT boletos_provedor_check;
ALTER TABLE cobrancas.boletos ADD CONSTRAINT boletos_provedor_check CHECK (provedor IN ('asaas','sicoob'));
ALTER TABLE cobrancas.pagamentos DROP CONSTRAINT pagamentos_origem_check;
ALTER TABLE cobrancas.pagamentos ADD CONSTRAINT pagamentos_origem_check CHECK (origem IN ('asaas','sicoob','manual'));
-- Registros legados continuam com método não informado; novos serviços devem informar explicitamente.
ALTER TABLE cobrancas.cobrancas ADD COLUMN metodo_pagamento text;
ALTER TABLE cobrancas.cobrancas ADD CONSTRAINT cobranca_metodo_check CHECK (
  metodo_pagamento IS NULL OR
  (metodo_pagamento IN ('pix','boleto_avista') AND quantidade_parcelas=1) OR
  (metodo_pagamento='boleto_parcelado' AND quantidade_parcelas BETWEEN 2 AND 6)
);
CREATE TABLE cobrancas.pix (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parcela_id bigint NOT NULL,
  ambiente text NOT NULL,
  provedor text NOT NULL CHECK (provedor IN ('asaas','sicoob')),
  conta_ref text NOT NULL CHECK (length(btrim(conta_ref))>0),
  referencia_interna uuid NOT NULL UNIQUE,
  identificador_externo text CHECK (length(btrim(identificador_externo))>0),
  pix_copia_cola text,
  expira_em timestamptz,
  status text NOT NULL DEFAULT 'solicitado' CHECK (status IN ('solicitado','registro_incerto','registrado','liquidado','baixado','falha_confirmada')),
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (parcela_id,ambiente) REFERENCES cobrancas.parcelas(id,ambiente),
  UNIQUE (ambiente,provedor,conta_ref,identificador_externo),
  UNIQUE (id,parcela_id,ambiente)
);
CREATE UNIQUE INDEX pix_ativo_por_parcela_idx ON cobrancas.pix(parcela_id)
  WHERE status IN ('solicitado','registro_incerto','registrado','liquidado');
ALTER TABLE cobrancas.pagamentos ADD COLUMN pix_id bigint;
ALTER TABLE cobrancas.pagamentos ADD CONSTRAINT pagamento_pix_fk FOREIGN KEY (pix_id,parcela_id,ambiente) REFERENCES cobrancas.pix(id,parcela_id,ambiente);
ALTER TABLE cobrancas.pagamentos ADD CONSTRAINT pagamento_instrumento_check CHECK (boleto_id IS NULL OR pix_id IS NULL);
-- Emissão permanece desabilitada. Exclusão mútua PIX/boleto e elegibilidade fiscal
-- serão verificadas sob lock da parcela na transação do serviço de emissão.
