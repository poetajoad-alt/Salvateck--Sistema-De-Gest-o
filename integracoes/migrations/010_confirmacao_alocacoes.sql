-- Confirmação interna, exclusivamente após validação fiscal e revisão humana.
ALTER TABLE fiscal.nota_os_alocacoes ADD COLUMN confirmado_por_uid text;
ALTER TABLE fiscal.nota_os_alocacoes ADD COLUMN confirmado_em timestamptz;
ALTER TABLE fiscal.nota_os_alocacoes ADD COLUMN motivo_confirmacao text;
ALTER TABLE fiscal.nota_os_alocacoes ADD CONSTRAINT confirmacao_auditada CHECK (
 status <> 'confirmada' OR (confirmado_por_uid IS NOT NULL AND length(btrim(confirmado_por_uid)) BETWEEN 1 AND 128 AND confirmado_em IS NOT NULL AND motivo_confirmacao IS NOT NULL AND length(btrim(motivo_confirmacao)) BETWEEN 1 AND 500)
);
ALTER TABLE fiscal.nota_os_alocacoes DROP CONSTRAINT conciliacao_fase_inicial;
ALTER TABLE fiscal.nota_os_alocacoes ADD CONSTRAINT conciliacao_fase_inicial CHECK (status IN ('sugerida','rejeitada','confirmada'));
