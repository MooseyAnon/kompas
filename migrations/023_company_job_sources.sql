CREATE TABLE companies (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(normalized_name(name)) > 0),
  name_key TEXT NOT NULL UNIQUE
    CHECK (name_key = normalized_name(name)),
  website_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE company_job_sources (
  id TEXT PRIMARY KEY NOT NULL,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('careers_site', 'ats_board')),
  url TEXT NOT NULL CHECK (length(normalized_name(url)) > 0),
  provider TEXT,
  board_identifier TEXT,
  last_verified_at TEXT NOT NULL,
  CHECK (
    (type = 'careers_site' AND provider IS NULL
      AND board_identifier IS NULL)
    OR
    (type = 'ats_board' AND provider IS NOT NULL
      AND length(normalized_name(provider)) > 0
      AND board_identifier IS NOT NULL
      AND length(normalized_name(board_identifier)) > 0)
  )
);

CREATE UNIQUE INDEX company_careers_source_identity
  ON company_job_sources(company_id, type, url)
  WHERE type = 'careers_site';

CREATE UNIQUE INDEX company_ats_source_identity
  ON company_job_sources(company_id, type, provider, board_identifier)
  WHERE type = 'ats_board';

CREATE INDEX company_job_sources_url ON company_job_sources(url);
