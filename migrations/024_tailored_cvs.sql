-- CV generation: the person's CV as editable data (rebuilt from their
-- latest CV import and profile), and a CV tailored to each role they
-- generate one for, with the PDF and Word files it was written to.

CREATE TABLE cv_bases (
  profile_id TEXT PRIMARY KEY NOT NULL
    REFERENCES profiles(id) ON DELETE CASCADE,
  content_json TEXT NOT NULL CHECK (json_valid(content_json)),
  source_import_id TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE tailored_cvs (
  id TEXT PRIMARY KEY NOT NULL,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  opportunity_id TEXT NOT NULL
    REFERENCES job_opportunities(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('writing', 'ready', 'failed')),
  error_code TEXT,
  content_json TEXT CHECK (content_json IS NULL OR json_valid(content_json)),
  pdf_document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  docx_document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  used_model INTEGER NOT NULL DEFAULT 0 CHECK (used_model IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (profile_id, opportunity_id)
);

CREATE INDEX idx_tailored_cvs_profile ON tailored_cvs(profile_id, updated_at);
