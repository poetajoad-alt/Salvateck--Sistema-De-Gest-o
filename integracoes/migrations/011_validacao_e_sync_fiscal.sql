-- Registra a validação humana de NFS-e e a atualidade das OSs espelhadas.
-- Nenhum dado histórico é promovido ou alterado por esta migration.
ALTER TABLE fiscal.notas_fiscais
  ADD COLUMN validada_por_uid text,
  ADD COLUMN validada_em timestamptz,
  ADD COLUMN motivo_validacao text;

ALTER TABLE fiscal.os_faturaveis
  ADD COLUMN elegivel boolean NOT NULL DEFAULT false,
  ADD COLUMN sincronizado_em timestamptz NOT NULL DEFAULT now();

ALTER TABLE fiscal.nota_os_alocacoes
  ADD COLUMN rejeitada_por_uid text,
  ADD COLUMN rejeitada_em timestamptz,
  ADD COLUMN motivo_rejeicao text;

CREATE INDEX os_faturaveis_elegiveis_idx
  ON fiscal.os_faturaveis (ambiente, tomador_documento, codigo_os)
  WHERE elegivel = true;
