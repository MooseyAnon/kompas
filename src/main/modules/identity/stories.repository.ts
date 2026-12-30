import type {
  ExperienceStory,
  StoriesList,
  StoryExtraction,
  StoryFields,
  StoryProvenance,
  StorySource,
} from '../../../shared/contracts';
import type { SqliteDatabase } from '../../core/db/connection';
import { LOCAL_PROFILE_ID } from '../../core/db/database';
import { AppError } from '../../ipc/errors';
import { newId, now } from './identity.helpers';

type StoredStatus = Exclude<
  StoryExtraction['status'],
  'extracting' | 'interrupted'
>;
type Failure = Exclude<StoredStatus, 'completed' | 'pending'>;
type StoryRow = Omit<ExperienceStory, 'evidence' | 'provenance'> & {
  evidenceJson: string;
  provenanceJson: string | null;
};
export type Proposal = StoryFields & { evidence: string[] };
export interface StoryInput {
  roleTitle: string;
  organisation: string | null;
  description: string;
  revision: string;
}

const STORIES = `SELECT s.id, s.experience_id AS experienceId,
  s.source_document_id AS sourceDocumentId, d.original_name AS sourceName,
  s.title, s.situation, s.task, s.action, s.result,
  s.verification_status AS verificationStatus, s.evidence_json AS evidenceJson,
  s.provenance_json AS provenanceJson, s.created_at AS createdAt,
  s.updated_at AS updatedAt
  FROM experience_stories s JOIN experiences e ON e.id = s.experience_id
  LEFT JOIN documents d ON d.id = s.source_document_id`;
const OWNED_STORY = `e.profile_id = @profile
  AND (s.source_document_id IS NULL OR d.profile_id = e.profile_id)`;
const EXTRACTIONS = `FROM experience_story_extractions x
  JOIN experiences e ON e.id = x.experience_id
  JOIN documents d ON d.id = x.source_document_id
  WHERE e.profile_id = @profile AND d.profile_id = e.profile_id`;

function mapStory(row: StoryRow): ExperienceStory {
  const { evidenceJson, provenanceJson, ...story } = row;
  return {
    ...story,
    evidence: JSON.parse(evidenceJson) as string[],
    provenance: provenanceJson
      ? (JSON.parse(provenanceJson) as StoryProvenance)
      : null,
  };
}

/** Identity owns both story content and the small per-source completion record. */
export class StoriesRepository {
  constructor(private readonly db: SqliteDatabase) {}

  list(sourceDocumentId?: string): StoriesList {
    const params = { profile: LOCAL_PROFILE_ID, sourceDocumentId };
    const filter = sourceDocumentId
      ? ' AND %s.source_document_id = @sourceDocumentId'
      : '';
    const rows = this.db
      .prepare(`${STORIES} WHERE ${OWNED_STORY}
      ${filter.replace('%s', 's')} ORDER BY s.created_at, s.rowid`)
      .all(params) as StoryRow[];
    const extractions = this.db
      .prepare(`SELECT x.experience_id AS experienceId,
      x.source_document_id AS sourceDocumentId, d.original_name AS sourceName,
      x.status, x.story_count AS storyCount ${EXTRACTIONS}
      ${filter.replace('%s', 'x')} ORDER BY d.created_at, x.rowid`)
      .all(params) as StoryExtraction[];

    return { items: rows.map(mapStory), extractions };
  }

  create(experienceId: string, fields: StoryFields): ExperienceStory {
    const owned = this.db
      .prepare('SELECT 1 FROM experiences WHERE id = ? AND profile_id = ?')
      .get(experienceId, LOCAL_PROFILE_ID);
    if (!owned) throw new AppError('NOT_FOUND', 'Experience not found.');

    return this.requireStory(this.insert(experienceId, fields));
  }

  update(id: string, fields: StoryFields): ExperienceStory {
    this.requireStory(id);
    this.db
      .prepare(`UPDATE experience_stories SET title = @title,
      situation = @situation, task = @task, action = @action, result = @result,
      updated_at = @at WHERE id = @id`)
      .run({ id, ...fields, at: now() });

    return this.requireStory(id);
  }

  confirm(id: string): ExperienceStory {
    const story = this.requireStory(id);
    if (story.verificationStatus === 'user_confirmed') return story;

    this.db
      .prepare(`UPDATE experience_stories SET verification_status = 'user_confirmed',
      updated_at = ? WHERE id = ?`)
      .run(now(), id);

    return this.requireStory(id);
  }

  delete(id: string): void {
    this.requireStory(id);
    this.db.prepare('DELETE FROM experience_stories WHERE id = ?').run(id);
  }

  register(source: StorySource): boolean {
    if (!this.input(source)) return false;

    return (
      this.db
        .prepare(`INSERT INTO experience_story_extractions
      (experience_id, source_document_id, status)
      VALUES (@experienceId, @sourceDocumentId, 'pending')
      ON CONFLICT (experience_id, source_document_id) DO NOTHING`)
        .run(source).changes > 0
    );
  }

  status(source: StorySource): StoredStatus | undefined {
    const row = this.db
      .prepare(`SELECT x.status ${EXTRACTIONS}
      AND x.experience_id = @experienceId AND x.source_document_id = @sourceDocumentId`)
      .get({ ...source, profile: LOCAL_PROFILE_ID }) as
      | { status: StoredStatus }
      | undefined;

    return row?.status;
  }

  markPending(source: StorySource): void {
    this.setStatus(source, 'pending');
  }

  fail(source: StorySource, reason: Failure): void {
    if (this.status(source) === 'pending') this.setStatus(source, reason);
  }

  input(source: StorySource): StoryInput | undefined {
    // Audit IDs detect even edits with identical values or UTC timestamps.
    return this.db
      .prepare(`SELECT e.role_title AS roleTitle, e.organisation, e.description,
      coalesce((SELECT c.id FROM profile_changes c WHERE c.profile_id = e.profile_id
        AND c.entity_type = 'experience' AND c.entity_id = e.id
        ORDER BY c.rowid DESC LIMIT 1), e.created_at) AS revision
      FROM experiences e JOIN documents d ON d.id = @sourceDocumentId
      WHERE e.id = @experienceId AND e.profile_id = @profile
        AND e.verification_status = 'user_confirmed'
        AND e.category IN ('employment', 'project')
        AND d.profile_id = e.profile_id AND d.category = 'cv'`)
      .get({ ...source, profile: LOCAL_PROFILE_ID }) as StoryInput | undefined;
  }

  complete(
    source: StorySource,
    revision: string,
    proposals: Proposal[],
    provenance: StoryProvenance,
  ): void {
    this.db.transaction((): void => {
      if (this.status(source) !== 'pending') return;
      if (this.input(source)?.revision !== revision) {
        this.fail(source, 'stale');
        return;
      }

      for (const { evidence, ...fields } of proposals) {
        this.insert(source.experienceId, fields, {
          source,
          evidence,
          provenance,
        });
      }
      this.setStatus(source, 'completed', proposals.length);
    })();
  }

  private setStatus(
    source: StorySource,
    status: StoredStatus,
    count: number | null = null,
  ): void {
    this.db
      .prepare(`UPDATE experience_story_extractions SET status = @status,
      story_count = @count WHERE experience_id = @experienceId
      AND source_document_id = @sourceDocumentId`)
      .run({ ...source, status, count });
  }

  private requireStory(id: string): ExperienceStory {
    const row = this.db
      .prepare(`${STORIES} WHERE ${OWNED_STORY} AND s.id = @id`)
      .get({ id, profile: LOCAL_PROFILE_ID }) as StoryRow | undefined;
    if (!row) throw new AppError('NOT_FOUND', 'Story not found.');

    return mapStory(row);
  }

  private insert(
    experienceId: string,
    fields: StoryFields,
    extraction?: {
      source: StorySource;
      evidence: string[];
      provenance: StoryProvenance;
    },
  ): string {
    const id = newId();
    this.db
      .prepare(`INSERT INTO experience_stories
      (id, experience_id, source_document_id, title, situation, task, action,
       result, verification_status, evidence_json, provenance_json, created_at, updated_at)
      VALUES (@id, @experienceId, @sourceDocumentId, @title, @situation, @task,
       @action, @result, @verification, @evidence, @provenance, @at, @at)`)
      .run({
        id,
        experienceId,
        ...fields,
        sourceDocumentId: extraction?.source.sourceDocumentId ?? null,
        verification: extraction ? 'unconfirmed' : 'user_confirmed',
        evidence: JSON.stringify(extraction?.evidence ?? []),
        provenance: extraction ? JSON.stringify(extraction.provenance) : null,
        at: now(),
      });

    return id;
  }
}
