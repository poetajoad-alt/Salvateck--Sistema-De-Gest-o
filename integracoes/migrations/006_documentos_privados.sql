-- A tabela foi criada vazia na migration 003. Não preencher referências
-- antigas com valores fictícios: se houver registros, a migration falha.
ALTER TABLE fiscal.documentos_fiscais
  ADD COLUMN bucket text NOT NULL CHECK (bucket ~ '^salvateck-fiscal-[a-z0-9-]+$'),
  ADD COLUMN geracao text NOT NULL CHECK (geracao ~ '^[1-9][0-9]{0,29}$'),
  ADD COLUMN tamanho_bytes bigint NOT NULL CHECK (
    tamanho_bytes > 0 AND
    ((formato = 'xml' AND tamanho_bytes <= 2097152) OR
     (formato = 'pdf' AND tamanho_bytes <= 10485760))
  ),
  ADD CONSTRAINT documentos_um_por_formato UNIQUE (nota_fiscal_id, formato),
  ADD CONSTRAINT documentos_objeto_unico UNIQUE (bucket, objeto_privado);
