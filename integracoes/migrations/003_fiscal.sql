-- Modelo interno NFS-e. O adaptador validará o leiaute oficial e a titularidade.
CREATE TABLE fiscal.notas_fiscais (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ambiente text NOT NULL CHECK (ambiente IN ('sandbox', 'producao')),
  chave_acesso text NOT NULL CHECK (length(btrim(chave_acesso)) BETWEEN 1 AND 128),
  numero text NOT NULL CHECK (length(btrim(numero)) BETWEEN 1 AND 80),
  prestador_documento text NOT NULL CHECK (length(btrim(prestador_documento)) BETWEEN 1 AND 32),
  tomador_documento text CHECK (length(btrim(tomador_documento)) BETWEEN 1 AND 32),
  tomador_nome text,
  descricao_servico text,
  emitida_em timestamptz NOT NULL,
  valor_bruto_centavos bigint NOT NULL CHECK (valor_bruto_centavos >= 0),
  valor_liquido_centavos bigint CHECK (valor_liquido_centavos >= 0),
  retencoes_centavos bigint CHECK (retencoes_centavos >= 0),
  status text NOT NULL DEFAULT 'pendente_validacao'
    CHECK (status IN ('pendente_validacao', 'valida', 'cancelada', 'substituida')),
  cliente_firebase_id text,
  condominio_firebase_id text,
  origem text NOT NULL CHECK (origem IN ('adn', 'xml', 'pdf')),
  criada_em timestamptz NOT NULL DEFAULT now(),
  atualizada_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ambiente, chave_acesso),
  UNIQUE (id, ambiente)
);
CREATE INDEX notas_tomador_idx ON fiscal.notas_fiscais (ambiente, tomador_documento);
CREATE INDEX notas_emissao_idx ON fiscal.notas_fiscais (ambiente, emitida_em DESC);

-- Referências privadas a arquivos, nunca URLs públicas ou tokens de acesso.
CREATE TABLE fiscal.documentos_fiscais (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nota_fiscal_id bigint NOT NULL REFERENCES fiscal.notas_fiscais(id),
  formato text NOT NULL CHECK (formato IN ('xml', 'pdf')),
  objeto_privado text NOT NULL CHECK (length(btrim(objeto_privado)) BETWEEN 1 AND 1024),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (nota_fiscal_id, formato, sha256)
);

-- Cursor por ambiente e identidade consultante; atualização só após persistência
-- de todos os documentos da página. O significado do NSU vem da API oficial.
CREATE TABLE fiscal.sincronizacoes (
  ambiente text NOT NULL CHECK (ambiente IN ('sandbox', 'producao')),
  consultante_documento text NOT NULL CHECK (length(btrim(consultante_documento)) BETWEEN 1 AND 32),
  ultimo_nsu bigint NOT NULL DEFAULT 0 CHECK (ultimo_nsu >= 0),
  ultimo_sucesso_em timestamptz,
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ambiente, consultante_documento)
);
