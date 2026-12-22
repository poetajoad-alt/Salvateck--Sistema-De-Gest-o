-- A emissão exige aprovação e verificação de nota/cliente pelo backend.
-- Estado documental separado do estado de liquidação de cada parcela.
CREATE TABLE cobrancas.cobrancas (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ambiente text NOT NULL CHECK (ambiente IN ('sandbox', 'producao')),
  nota_fiscal_id bigint,
  cliente_firebase_id text,
  condominio_firebase_id text,
  os_firebase_id text,
  pagador_documento text NOT NULL CHECK (length(btrim(pagador_documento)) BETWEEN 1 AND 32),
  pagador_nome text NOT NULL CHECK (length(btrim(pagador_nome)) > 0),
  descricao text NOT NULL CHECK (length(btrim(descricao)) > 0),
  valor_total_centavos bigint NOT NULL CHECK (valor_total_centavos > 0),
  quantidade_parcelas smallint NOT NULL CHECK (quantidade_parcelas BETWEEN 1 AND 6),
  -- Pontos-base: 200 = 2% ao mês. Nenhum encargo ativado automaticamente.
  juros_mensais_bps integer NOT NULL DEFAULT 0 CHECK (juros_mensais_bps BETWEEN 0 AND 10000),
  multa_bps integer NOT NULL DEFAULT 0 CHECK (multa_bps BETWEEN 0 AND 10000),
  status text NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho', 'aprovada', 'cancelada')),
  criado_por_uid text NOT NULL CHECK (length(btrim(criado_por_uid)) > 0),
  criada_em timestamptz NOT NULL DEFAULT now(),
  atualizada_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, ambiente),
  FOREIGN KEY (nota_fiscal_id, ambiente) REFERENCES fiscal.notas_fiscais(id, ambiente)
);
CREATE INDEX cobrancas_nota_idx ON cobrancas.cobrancas(nota_fiscal_id);
CREATE UNIQUE INDEX cobranca_ativa_por_nota_idx ON cobrancas.cobrancas(nota_fiscal_id)
  WHERE nota_fiscal_id IS NOT NULL AND status <> 'cancelada';

CREATE TABLE cobrancas.parcelas (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cobranca_id bigint NOT NULL,
  ambiente text NOT NULL,
  numero smallint NOT NULL CHECK (numero BETWEEN 1 AND 6),
  valor_centavos bigint NOT NULL CHECK (valor_centavos > 0),
  vencimento date NOT NULL,
  status text NOT NULL DEFAULT 'planejada'
    CHECK (status IN ('planejada', 'aguardando_pagamento', 'em_compensacao', 'recebida', 'cancelada', 'em_revisao')),
  financeiro_firebase_id text,
  criada_em timestamptz NOT NULL DEFAULT now(),
  atualizada_em timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (cobranca_id, ambiente) REFERENCES cobrancas.cobrancas(id, ambiente),
  UNIQUE (cobranca_id, numero),
  UNIQUE (cobranca_id, vencimento),
  UNIQUE (ambiente, financeiro_firebase_id),
  UNIQUE (id, ambiente)
);
CREATE INDEX parcelas_vencimento_idx ON cobrancas.parcelas(ambiente, status, vencimento);

-- Uma tentativa registrada antes da chamada externa, com referência estável.
-- Não pressupõe que o Sicoob aceite uma chave de idempotência HTTP.
CREATE TABLE cobrancas.boletos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parcela_id bigint NOT NULL,
  ambiente text NOT NULL,
  provedor text NOT NULL DEFAULT 'sicoob' CHECK (provedor = 'sicoob'),
  conta_ref text NOT NULL CHECK (length(btrim(conta_ref)) > 0),
  referencia_interna uuid NOT NULL UNIQUE,
  identificador_externo text CHECK (length(btrim(identificador_externo)) > 0),
  nosso_numero text,
  linha_digitavel text,
  codigo_barras text,
  pix_copia_cola text,
  pdf_objeto_privado text,
  status text NOT NULL DEFAULT 'solicitado'
    CHECK (status IN ('solicitado', 'registro_incerto', 'registrado', 'liquidado', 'baixado', 'falha_confirmada')),
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (parcela_id, ambiente) REFERENCES cobrancas.parcelas(id, ambiente),
  UNIQUE (ambiente, provedor, conta_ref, identificador_externo),
  UNIQUE (id, parcela_id, ambiente)
);
CREATE UNIQUE INDEX boleto_ativo_por_parcela_idx ON cobrancas.boletos(parcela_id)
  WHERE status IN ('solicitado', 'registro_incerto', 'registrado', 'liquidado');

-- Pagamentos e estornos são registros distintos, nunca uma soma de boletos.
-- Valores de tarifa/liquido desconhecidos permanecem nulos até confirmação.
CREATE TABLE cobrancas.pagamentos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parcela_id bigint NOT NULL,
  boleto_id bigint,
  ambiente text NOT NULL,
  origem text NOT NULL CHECK (origem IN ('sicoob', 'manual')),
  conta_ref text NOT NULL CHECK (length(btrim(conta_ref)) > 0),
  referencia_externa text NOT NULL CHECK (length(btrim(referencia_externa)) > 0),
  natureza text NOT NULL CHECK (natureza IN ('recebimento', 'estorno')),
  valor_bruto_centavos bigint NOT NULL CHECK (valor_bruto_centavos > 0),
  juros_centavos bigint CHECK (juros_centavos >= 0),
  multa_centavos bigint CHECK (multa_centavos >= 0),
  desconto_centavos bigint CHECK (desconto_centavos >= 0),
  tarifa_centavos bigint CHECK (tarifa_centavos >= 0),
  valor_liquido_centavos bigint,
  ocorrido_em timestamptz NOT NULL,
  disponivel_em timestamptz,
  criado_em timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (parcela_id, ambiente) REFERENCES cobrancas.parcelas(id, ambiente),
  FOREIGN KEY (boleto_id, parcela_id, ambiente) REFERENCES cobrancas.boletos(id, parcela_id, ambiente),
  UNIQUE (ambiente, origem, conta_ref, referencia_externa, natureza)
);
CREATE INDEX pagamentos_parcela_idx ON cobrancas.pagamentos(parcela_id, ocorrido_em);
-- A soma e a quantidade exatas das parcelas, aprovação, elegibilidade de
-- nota fiscal, transições de status e compensação/estornos serão validadas
-- em transações do serviço antes de habilitar qualquer rota de negócio.
