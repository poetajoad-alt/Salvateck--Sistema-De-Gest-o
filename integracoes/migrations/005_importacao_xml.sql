-- Identidade do XML originalmente importado. Notas preexistentes podem
-- permanecer sem hash; nunca assumir que são iguais a um novo arquivo.
ALTER TABLE fiscal.notas_fiscais
  ADD COLUMN xml_sha256 text CHECK (xml_sha256 ~ '^[0-9a-f]{64}$'),
  ADD COLUMN versao_xml text CHECK (versao_xml IN ('1.00', '1.01'));

-- Registra divergências sem substituir a nota nem criar outra cobrança.
-- O conteúdo do arquivo divergente não é armazenado nesta etapa.
CREATE TABLE fiscal.conflitos_importacao (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nota_fiscal_id bigint NOT NULL REFERENCES fiscal.notas_fiscais(id),
  sha256_recebido text NOT NULL CHECK (sha256_recebido ~ '^[0-9a-f]{64}$'),
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (nota_fiscal_id, sha256_recebido)
);
