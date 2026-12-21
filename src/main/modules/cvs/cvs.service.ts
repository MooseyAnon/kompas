import type {
  CvContent,
  Document,
  DocumentCategory,
  OpportunityDetail,
  TailoredCv,
} from '../../../shared/contracts';
import { AppError } from '../../ipc/errors';
import { buildBaseCv, type BaseCvSources } from './base-cv';
import { gapsFor } from './gaps';
import type { CvsRepository } from './cvs.repository';
import { rulesDraft, type TailoredDraft } from './draft';
import { kitOutputOf, kitOutputProblems } from './kit-output';
import { cvDocx, cvHtml, fitBudget, pdfPages } from './render';
import { budgetFor, tighter, type CvBudget, type RoleBrief } from './tailor';
import { writeTailoredCv, type TailorInference } from './writer';

export interface CvFiles {
  storeGenerated(input: {
    bytes: Buffer;
    name: string;
    extension: 'pdf' | 'docx';
    category: DocumentCategory;
  }): Document;
  remove(id: string): unknown;
}

export interface CvsServiceDeps {
  repository: CvsRepository;
  /** Everything the base CV is rebuilt from, read fresh each time. */
  sources: () => BaseCvSources & { sourceImportId: string | null };
  opportunity: (opportunityId: string) => OpportunityDetail;
  files: CvFiles;
  renderPdf?: (html: string) => Promise<Buffer>;
  inference?: TailorInference;
  /**
   * Puts the role in the application history (once) with the new CV
   * attached, replacing the previous version's link.
   */
  track?: (input: {
    opportunityId: string;
    pdfDocumentId: string;
    previousPdfDocumentId: string | null;
  }) => void;
  clock?: () => Date;
}

const texts = (items: { text: string }[] | undefined) =>
  (items ?? []).map((item) => item.text).filter(Boolean);

function briefOf(detail: OpportunityDetail): RoleBrief {
  const jd = detail.extraction?.jd ?? null;
  return {
    title: jd?.title?.text ?? detail.title,
    company: jd?.company?.text ?? detail.company,
    responsibilities: texts(jd?.responsibilities),
    requiredSkills: texts(jd?.requiredSkills),
    preferredSkills: texts(jd?.preferredSkills),
    advert: detail.postingText ?? '',
  };
}

const safeName = (text: string) =>
  text
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);

/**
 * Writes CVs tailored to a role, in the background. Each run rebuilds the
 * base CV from the latest CV import and profile (so it picks up anything
 * the person has told Kompas since), reshapes it for the role (with the
 * local model when there is one, otherwise by Kompas's own rules), fits it
 * to one page (two with 8+ years of work), then saves it as PDF and Word
 * documents with the person's other files. Asking again while a CV is
 * being written queues one more pass, so a late answer still lands.
 */
export class CvsService {
  private readonly running = new Map<string, { again: boolean }>();
  private readonly clock: () => Date;

  constructor(private readonly deps: CvsServiceDeps) {
    this.clock = deps.clock ?? (() => new Date());
    deps.repository.reconcile(this.clock().toISOString());
  }

  isActive(): boolean {
    return this.running.size > 0;
  }

  list(): TailoredCv[] {
    return this.withGaps(this.deps.repository.list());
  }

  get(opportunityId: string): TailoredCv | null {
    const item = this.deps.repository.byOpportunity(opportunityId);
    return item ? this.withGaps([item])[0] : null;
  }

  /**
   * Checks each role against the CV as it stands now (so an answer just
   * given counts straight away) and notes what it doesn't show yet.
   */
  private withGaps(items: TailoredCv[]): TailoredCv[] {
    if (!items.length) return items;
    const { sourceImportId: _, ...sources } = this.deps.sources();
    const base = buildBaseCv(sources);
    if (!base) return items;
    return items.map((item) => {
      if (item.status === 'failed') return item;
      try {
        return {
          ...item,
          missing: gapsFor(
            base,
            briefOf(this.deps.opportunity(item.opportunityId)),
          ),
        };
      } catch {
        // The role was removed meanwhile; nothing to ask about.
        return item;
      }
    });
  }

  /** Starts (or queues another pass of) a CV for this role. */
  tailor(opportunityId: string): TailoredCv {
    this.deps.opportunity(opportunityId);

    const running = this.running.get(opportunityId);
    if (running) {
      running.again = true;
      return this.deps.repository.byOpportunity(opportunityId)!;
    }

    const item = this.get(
      this.deps.repository.startWriting(
        opportunityId,
        this.clock().toISOString(),
      ).opportunityId,
    )!;
    const job = { again: false };
    this.running.set(opportunityId, job);
    void this.work(opportunityId, job).finally(() =>
      this.running.delete(opportunityId),
    );
    return item;
  }

  /** Resolves when no CV is being written (for tests). */
  async idle(): Promise<void> {
    while (this.running.size) await new Promise((done) => setTimeout(done, 5));
  }

  private async work(opportunityId: string, job: { again: boolean }) {
    do {
      job.again = false;
      try {
        await this.writeOnce(opportunityId);
      } catch (error) {
        this.deps.repository.fail(
          opportunityId,
          error instanceof AppError && error.code === 'NOT_FOUND'
            ? 'no_base_cv'
            : 'render_failed',
          this.clock().toISOString(),
        );
      }
    } while (job.again);
  }

  private async writeOnce(opportunityId: string): Promise<void> {
    const { sourceImportId, ...sources } = this.deps.sources();
    const base = buildBaseCv(sources);
    if (!base) throw new AppError('NOT_FOUND', 'There is no CV to work from.');
    const now = this.clock();
    this.deps.repository.saveBaseCv(base, sourceImportId, now.toISOString());

    const detail = this.deps.opportunity(opportunityId);
    const role = briefOf(detail);
    const budget = budgetFor(base, now);

    let draft = await writeTailoredCv(this.deps.inference, base, role, budget);
    let fitted = await this.fit(draft, budget);

    // Last check on what will be printed: every line exact and grounded.
    // The rules draft is grounded by construction, so it stands in.
    if (draft.usedModel && this.ungrounded(draft, fitted.content)) {
      draft = rulesDraft(base, role, budget);
      fitted = await this.fit(draft, budget);
    }
    const { content, pdf } = fitted;
    const docx = await cvDocx(content);

    // Named for the company and the role, e.g. "Dojo - Lead Designer".
    const name = safeName(
      role.company ? `${role.company} - ${role.title}` : `${role.title} CV`,
    );
    const pdfDoc = this.deps.files.storeGenerated({
      bytes: pdf,
      name: `${name}.pdf`,
      extension: 'pdf',
      category: 'cv',
    });
    const docxDoc = this.deps.files.storeGenerated({
      bytes: docx,
      name: `${name}.docx`,
      extension: 'docx',
      category: 'cv',
    });

    const previous = this.deps.repository.byOpportunity(opportunityId);
    this.deps.repository.finish(
      opportunityId,
      {
        content,
        pdfDocumentId: pdfDoc.id,
        docxDocumentId: docxDoc.id,
        usedModel: draft.usedModel,
      },
      this.clock().toISOString(),
    );
    this.trackRole(opportunityId, pdfDoc.id, previous?.pdfDocumentId ?? null);
    // The new files replace the last version for this role.
    for (const old of [previous?.pdfDocumentId, previous?.docxDocumentId])
      if (old && old !== pdfDoc.id && old !== docxDoc.id) {
        try {
          this.deps.files.remove(old);
        } catch {
          // Already removed by the person; nothing to tidy.
        }
      }
  }

  private trackRole(
    opportunityId: string,
    pdfDocumentId: string,
    previousPdfDocumentId: string | null,
  ) {
    try {
      this.deps.track?.({
        opportunityId,
        pdfDocumentId,
        previousPdfDocumentId,
      });
    } catch {
      // The CV is still written; the role can be tracked by hand (e.g. a
      // dismissed role is refused until it's restored).
    }
  }

  /** Fits the pages: trims a bullet (then an entry) at a time until it fits. */
  private async fit(
    draft: TailoredDraft,
    start: CvBudget,
  ): Promise<{ content: CvContent; pdf: Buffer }> {
    let budget = start;
    let content = fitBudget(draft.content, budget);
    let pdf = await this.pdf(content);

    while (pdfPages(pdf) > budget.pages) {
      const next = tighter(budget);
      if (!next) break;
      budget = next;
      content = fitBudget(draft.content, budget);
      pdf = await this.pdf(content);
    }
    return { content, pdf };
  }

  private ungrounded(draft: TailoredDraft, content: CvContent): boolean {
    const output = kitOutputOf(
      content,
      draft.register,
      draft.citations,
      draft.review,
    );
    const problems = kitOutputProblems(output, {
      cvText: draft.register.cvText,
      answers: draft.register.answers,
    });
    return problems.length > 0;
  }

  private async pdf(content: CvContent): Promise<Buffer> {
    if (!this.deps.renderPdf)
      throw new AppError('IO_ERROR', 'PDF rendering is unavailable.');
    return this.deps.renderPdf(cvHtml(content));
  }
}
