import type { SqliteDatabase } from '../../core/db/connection';
import type { CvContent, TailoredCv } from '../../../shared/contracts';
import { cvContentSchema, tailoredCvSchema } from '../../../shared/contracts';

const PROFILE_ID = 'local';

type Row = {
  id: string;
  opportunity_id: string;
  status: TailoredCv['status'];
  error_code: string | null;
  pdf_document_id: string | null;
  docx_document_id: string | null;
  used_model: number;
  created_at: string;
  updated_at: string;
  title: string;
  company: string | null;
};

const SELECT = `SELECT t.id,t.opportunity_id,t.status,t.error_code,
  t.pdf_document_id,t.docx_document_id,t.used_model,t.created_at,t.updated_at,
  o.title,o.company
  FROM tailored_cvs t JOIN job_opportunities o ON o.id=t.opportunity_id
  WHERE t.profile_id='${PROFILE_ID}'`;

function toItem(row: Row): TailoredCv {
  return tailoredCvSchema.parse({
    id: row.id,
    opportunityId: row.opportunity_id,
    roleTitle: row.title,
    company: row.company,
    status: row.status,
    errorCode: row.error_code,
    pdfDocumentId: row.pdf_document_id,
    docxDocumentId: row.docx_document_id,
    usedModel: row.used_model === 1,
    missing: [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

/** Tailored CVs and the base CV they're cut from, in the one SQLite DB. */
export class CvsRepository {
  constructor(private readonly db: SqliteDatabase) {}

  baseCv(): CvContent | null {
    const row = this.db
      .prepare('SELECT content_json FROM cv_bases WHERE profile_id=?')
      .get(PROFILE_ID) as { content_json: string } | undefined;
    if (!row) return null;
    const parsed = cvContentSchema.safeParse(JSON.parse(row.content_json));
    return parsed.success ? parsed.data : null;
  }

  saveBaseCv(content: CvContent, sourceImportId: string | null, at: string) {
    this.db
      .prepare(
        `INSERT INTO cv_bases (profile_id,content_json,source_import_id,updated_at)
        VALUES (?,?,?,?)
        ON CONFLICT(profile_id) DO UPDATE SET content_json=excluded.content_json,
          source_import_id=excluded.source_import_id,updated_at=excluded.updated_at`,
      )
      .run(
        PROFILE_ID,
        JSON.stringify(cvContentSchema.parse(content)),
        sourceImportId,
        at,
      );
  }

  list(): TailoredCv[] {
    return (
      this.db.prepare(`${SELECT} ORDER BY t.updated_at DESC`).all() as Row[]
    ).map(toItem);
  }

  byOpportunity(opportunityId: string): TailoredCv | null {
    const row = this.db
      .prepare(`${SELECT} AND t.opportunity_id=?`)
      .get(opportunityId) as Row | undefined;
    return row ? toItem(row) : null;
  }

  /** Marks a role's CV as being (re)written, creating it if needed. */
  startWriting(opportunityId: string, at: string): TailoredCv {
    this.db
      .prepare(
        `INSERT INTO tailored_cvs
          (id,profile_id,opportunity_id,status,created_at,updated_at)
        VALUES (?,?,?,'writing',?,?)
        ON CONFLICT(profile_id,opportunity_id) DO UPDATE SET
          status='writing',error_code=NULL,updated_at=excluded.updated_at`,
      )
      .run(globalThis.crypto.randomUUID(), PROFILE_ID, opportunityId, at, at);
    return this.byOpportunity(opportunityId)!;
  }

  finish(
    opportunityId: string,
    result: {
      content: CvContent;
      pdfDocumentId: string;
      docxDocumentId: string;
      usedModel: boolean;
    },
    at: string,
  ): void {
    this.db
      .prepare(
        `UPDATE tailored_cvs SET status='ready',error_code=NULL,content_json=?,
          pdf_document_id=?,docx_document_id=?,used_model=?,updated_at=?
        WHERE profile_id=? AND opportunity_id=?`,
      )
      .run(
        JSON.stringify(cvContentSchema.parse(result.content)),
        result.pdfDocumentId,
        result.docxDocumentId,
        result.usedModel ? 1 : 0,
        at,
        PROFILE_ID,
        opportunityId,
      );
  }

  fail(opportunityId: string, errorCode: string, at: string): void {
    this.db
      .prepare(
        `UPDATE tailored_cvs SET status='failed',error_code=?,updated_at=?
        WHERE profile_id=? AND opportunity_id=?`,
      )
      .run(errorCode, at, PROFILE_ID, opportunityId);
  }

  /** Anything left "writing" by a previous session can't finish now. */
  reconcile(at: string): void {
    this.db
      .prepare(
        `UPDATE tailored_cvs SET status='failed',error_code='interrupted',
          updated_at=? WHERE status='writing'`,
      )
      .run(at);
  }
}
