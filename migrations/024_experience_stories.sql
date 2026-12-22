CREATE TABLE experience_stories (
  id TEXT NOT NULL PRIMARY KEY,
  experience_id TEXT NOT NULL REFERENCES experiences(id) ON DELETE CASCADE,
  source_document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  title TEXT NOT NULL CHECK (length(trim(title, char(9,10,13,32))) > 0),
  situation TEXT,
  task TEXT,
  action TEXT,
  result TEXT,
  verification_status TEXT NOT NULL
    CHECK (verification_status IN ('user_confirmed','unconfirmed')),
  evidence_json TEXT NOT NULL CHECK (json_valid(evidence_json)),
  provenance_json TEXT CHECK (provenance_json IS NULL OR json_valid(provenance_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (length(trim(coalesce(situation,''), char(9,10,13,32))) > 0 OR
         length(trim(coalesce(task,''), char(9,10,13,32))) > 0 OR
         length(trim(coalesce(action,''), char(9,10,13,32))) > 0 OR
         length(trim(coalesce(result,''), char(9,10,13,32))) > 0)
);
CREATE INDEX idx_experience_stories_experience ON experience_stories(experience_id);
CREATE INDEX idx_experience_stories_document ON experience_stories(source_document_id);

-- A completed pair is durable even for an empty result or user-deleted stories.
CREATE TABLE experience_story_extractions (
  experience_id TEXT NOT NULL REFERENCES experiences(id) ON DELETE CASCADE,
  source_document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN (
    'pending','completed','model_unavailable','failed','stale'
  )),
  story_count INTEGER CHECK (story_count BETWEEN 0 AND 3),
  PRIMARY KEY (experience_id, source_document_id),
  CHECK ((status = 'completed') = (story_count IS NOT NULL))
);
CREATE INDEX idx_story_extractions_document ON experience_story_extractions(source_document_id);
