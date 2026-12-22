-- Base persistente dos laudos. Esta migration não faz upload nem emite PDF.
CREATE SCHEMA IF NOT EXISTS laudos;

CREATE TABLE laudos.documentos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  origem text NOT NULL CHECK (origem IN ('os', 'avulso')),
  os_referencia text,
  os_firebase_id text,
  status text NOT NULL DEFAULT 'rascunho'
    CHECK (status IN ('rascunho', 'em_processamento', 'aguardando_revisao',
      'aprovado', 'emitido', 'falha', 'cancelado')),
  sistema_avaliado text NOT NULL DEFAULT ''
    CHECK (length(sistema_avaliado) <= 160),
  relato_inicial text NOT NULL DEFAULT ''
    CHECK (length(relato_inicial) <= 12000),
  dados_os_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(dados_os_snapshot) = 'object'),
  sugestao_ia jsonb,
  conteudo_atual jsonb,
  informacoes_pendentes jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(informacoes_pendentes) = 'array'),
  codigo_falha text,
  versao integer NOT NULL DEFAULT 1 CHECK (versao >= 1),
  criado_por_uid text NOT NULL
    CHECK (length(btrim(criado_por_uid)) BETWEEN 1 AND 128),
  revisado_por_uid text
    CHECK (revisado_por_uid IS NULL OR length(btrim(revisado_por_uid)) BETWEEN 1 AND 128),
  aprovado_por_uid text
    CHECK (aprovado_por_uid IS NULL OR length(btrim(aprovado_por_uid)) BETWEEN 1 AND 128),
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  revisado_em timestamptz,
  aprovado_em timestamptz,
  emitido_em timestamptz,
  CONSTRAINT laudos_origem_referencia_check CHECK (
    (origem = 'os' AND os_referencia IS NOT NULL AND
      length(btrim(os_referencia)) BETWEEN 1 AND 128) OR
    (origem = 'avulso' AND os_referencia IS NULL)
  ),
  CONSTRAINT laudos_os_firebase_id_check CHECK (
    os_firebase_id IS NULL OR os_firebase_id ~ '^[A-Za-z0-9_-]{1,128}$'
  ),
  CONSTRAINT laudos_json_conteudo_check CHECK (
    (sugestao_ia IS NULL OR jsonb_typeof(sugestao_ia) = 'object') AND
    (conteudo_atual IS NULL OR jsonb_typeof(conteudo_atual) = 'object')
  ),
  CONSTRAINT laudos_revisao_humana_check CHECK (
    status NOT IN ('aprovado', 'emitido') OR
    (conteudo_atual IS NOT NULL AND aprovado_por_uid IS NOT NULL AND aprovado_em IS NOT NULL)
  ),
  CONSTRAINT laudos_emissao_check CHECK (
    status <> 'emitido' OR emitido_em IS NOT NULL
  )
);

CREATE INDEX laudos_documentos_status_idx
  ON laudos.documentos (status, atualizado_em DESC, id DESC);
CREATE INDEX laudos_documentos_origem_idx
  ON laudos.documentos (origem, atualizado_em DESC, id DESC);
CREATE INDEX laudos_documentos_os_idx
  ON laudos.documentos (os_firebase_id, atualizado_em DESC)
  WHERE os_firebase_id IS NOT NULL;

CREATE TABLE laudos.anexos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  laudo_id bigint NOT NULL
    REFERENCES laudos.documentos (id) ON DELETE CASCADE,
  tipo text NOT NULL CHECK (tipo IN ('audio', 'foto')),
  nome_original text NOT NULL
    CHECK (length(btrim(nome_original)) BETWEEN 1 AND 255),
  mime_type text NOT NULL
    CHECK ((tipo = 'audio' AND mime_type LIKE 'audio/%') OR
      (tipo = 'foto' AND mime_type LIKE 'image/%')),
  bucket text NOT NULL
    CHECK (bucket ~ '^salvateck-[a-z0-9-]+$'),
  objeto_privado text NOT NULL
    CHECK (length(btrim(objeto_privado)) BETWEEN 1 AND 1024),
  geracao text NOT NULL CHECK (geracao ~ '^[1-9][0-9]{0,29}$'),
  tamanho_bytes bigint NOT NULL CHECK (tamanho_bytes > 0),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bucket, objeto_privado, geracao)
);
CREATE INDEX laudos_anexos_laudo_idx ON laudos.anexos (laudo_id, criado_em, id);

CREATE TABLE laudos.versoes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  laudo_id bigint NOT NULL
    REFERENCES laudos.documentos (id) ON DELETE CASCADE,
  numero integer NOT NULL CHECK (numero >= 1),
  tipo text NOT NULL CHECK (tipo IN ('entrada', 'sugestao_ia', 'revisao_humana')),
  conteudo jsonb NOT NULL CHECK (jsonb_typeof(conteudo) = 'object'),
  responsavel_uid text
    CHECK (responsavel_uid IS NULL OR length(btrim(responsavel_uid)) BETWEEN 1 AND 128),
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (laudo_id, numero)
);
CREATE INDEX laudos_versoes_consulta_idx ON laudos.versoes (laudo_id, numero DESC);

CREATE TABLE laudos.eventos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  laudo_id bigint NOT NULL
    REFERENCES laudos.documentos (id) ON DELETE CASCADE,
  acao text NOT NULL CHECK (acao IN (
    'rascunho_criado', 'entrada_atualizada', 'processamento_iniciado',
    'sugestao_gerada', 'processamento_falhou', 'revisao_salva',
    'aprovado', 'emitido', 'cancelado'
  )),
  responsavel_uid text
    CHECK (responsavel_uid IS NULL OR length(btrim(responsavel_uid)) BETWEEN 1 AND 128),
  detalhes jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(detalhes) = 'object'),
  criado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX laudos_eventos_consulta_idx ON laudos.eventos (laudo_id, criado_em DESC, id DESC);
