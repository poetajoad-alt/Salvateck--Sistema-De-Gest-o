-- Fundação da conciliação. Sem importação automática ou confirmação externa.
CREATE TABLE fiscal.os_faturaveis (
 ambiente text NOT NULL CHECK (ambiente IN ('sandbox','producao')),
 os_firebase_id text NOT NULL CHECK (length(btrim(os_firebase_id)) BETWEEN 1 AND 256),
 codigo_os text NOT NULL CHECK (length(btrim(codigo_os)) BETWEEN 1 AND 80),
 prestador_documento text NOT NULL CHECK (prestador_documento ~ '^[0-9]{14}$'),
 tomador_documento text NOT NULL CHECK (tomador_documento ~ '^([0-9]{11}|[0-9]{14})$'),
 valor_centavos bigint NOT NULL CHECK (valor_centavos > 0),
 versao_fluxo integer NOT NULL CHECK (versao_fluxo = 2),
 revisao_origem text NOT NULL CHECK (length(btrim(revisao_origem)) > 0),
 criado_em timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (ambiente, os_firebase_id)
);
CREATE TABLE fiscal.nota_os_alocacoes (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 ambiente text NOT NULL,
 nota_fiscal_id bigint NOT NULL,
 os_firebase_id text NOT NULL,
 valor_centavos bigint NOT NULL CHECK (valor_centavos > 0),
 status text NOT NULL DEFAULT 'sugerida' CHECK (status IN ('sugerida','confirmada','rejeitada','cancelada','substituida')),
 origem text NOT NULL CHECK (origem IN ('manual','referencia_explicita')),
 evidencia jsonb NOT NULL CHECK (jsonb_typeof(evidencia) = 'object'),
 criado_por_uid text NOT NULL CHECK (length(btrim(criado_por_uid)) BETWEEN 1 AND 128),
 criado_em timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY (nota_fiscal_id, ambiente) REFERENCES fiscal.notas_fiscais(id, ambiente),
 FOREIGN KEY (ambiente, os_firebase_id) REFERENCES fiscal.os_faturaveis(ambiente, os_firebase_id)
);
CREATE UNIQUE INDEX nota_os_ativa_idx ON fiscal.nota_os_alocacoes(ambiente,nota_fiscal_id,os_firebase_id) WHERE status IN ('sugerida','confirmada');
CREATE INDEX nota_os_por_os_idx ON fiscal.nota_os_alocacoes(ambiente,os_firebase_id,status);
-- Confirmação futura deve bloquear nota e OS em ordem consistente, validar
-- identidade fiscal, revisão da origem, saldo de ambas e registrar auditoria.
-- Até esse serviço existir, somente sugestões são admitidas.
ALTER TABLE fiscal.nota_os_alocacoes ADD CONSTRAINT conciliacao_fase_inicial CHECK (status IN ('sugerida','rejeitada'));
