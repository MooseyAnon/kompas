import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openStorage } from '../src/main/core/storage';
import { buildBaseCv, yearsOfWork } from '../src/main/modules/cvs/base-cv';
import { CvsRepository } from '../src/main/modules/cvs/cvs.repository';
import { CvsService } from '../src/main/modules/cvs/cvs.service';
import {
  cvDocx,
  cvHtml,
  fitBudget,
  pdfPages,
} from '../src/main/modules/cvs/render';
import {
  acceptDraft,
  budgetFor,
  tailorByRules,
  tailorWithModel,
  type RoleBrief,
} from '../src/main/modules/cvs/tailor';
import { DocumentsRepository } from '../src/main/modules/documents/documents.repository';
import { DocumentsService } from '../src/main/modules/documents/documents.service';
import type {
  CvContent,
  CvImport,
  Experience,
  OpportunityDetail,
} from '../src/shared/contracts';

const now = '2026-12-17T10:00:00.000Z';

const candidate = (value: string | null) => ({
  value,
  status: 'detected' as const,
  origin: 'llm' as const,
  evidence: null,
  blockIndex: null,
  reasons: [],
});

function cvImport(): CvImport {
  return {
    id: '00000000-0000-4000-8000-000000000101',
    documentId: null,
    status: 'ready',
    sourceSha256: 'a'.repeat(64),
    appliedStatus: 'not_applied',
    diagnostics: {} as CvImport['diagnostics'],
    createdAt: now,
    updatedAt: now,
    draft: {
      parserVersion: 'cv-extract-four-pass-v4',
      adapterId: 'pdf',
      adapterVersion: '1',
      profile: {
        displayName: candidate('Cil Poon'),
        currentRole: candidate(null),
        location: candidate('London'),
        currentStage: candidate(null),
        summary: candidate('Product designer who ships.'),
      },
      extras: {
        email: candidate('cil@example.com'),
        phone: candidate(null),
        skills: [candidate('Figma'), candidate('Prototyping')],
      },
      experiences: [
        {
          category: 'employment',
          roleTitle: candidate('Lead Product Designer'),
          organisation: candidate('Dojo'),
          startDate: candidate('Mar 2021'),
          endDate: candidate(null),
          description: candidate(
            'Led the payments app redesign, lifting conversion by 12%\n' +
              'Ran research with 40 merchants\n' +
              'Built the design system with engineers\n' +
              'Organised the team social',
          ),
        },
        {
          category: 'education',
          roleTitle: candidate('BSc Product Design'),
          organisation: candidate('Brunel University'),
          startDate: candidate('2015'),
          endDate: candidate('2019'),
          description: candidate(null),
        },
      ],
    },
  };
}

const story = (topic: string, text: string): Experience => ({
  id: topic,
  profileId: 'local',
  category: 'other',
  organisation: null,
  roleTitle: topic,
  startDate: null,
  endDate: null,
  description: text,
  verificationStatus: 'user_confirmed',
  sourceDocumentId: null,
  createdAt: now,
  updatedAt: now,
});

const role: RoleBrief = {
  title: 'Senior Product Designer',
  company: 'Monzo',
  responsibilities: ['Run research with customers', 'Shape the design system'],
  requiredSkills: ['Prototyping', 'Design system'],
  preferredSkills: [],
};

function base(): CvContent {
  return buildBaseCv({
    profile: null,
    cvImport: cvImport(),
    experiences: [story('CAD', 'Modelled a phone stand in Fusion 360')],
    confirmedSkills: ['User research'],
  })!;
}

describe('the base CV', () => {
  it('is rebuilt from the CV import, the profile and the companion’s stories', () => {
    const cv = base();
    expect(cv.name).toBe('Cil Poon');
    expect(cv.headline).toBe('Lead Product Designer');
    expect(cv.email).toBe('cil@example.com');
    expect(cv.entries.map((entry) => entry.kind)).toEqual([
      'work',
      'education',
    ]);
    expect(cv.entries[0].bullets).toHaveLength(4);
    expect(cv.skills).toEqual(['User research', 'Figma', 'Prototyping']);
    expect(cv.stories).toEqual([
      { topic: 'CAD', text: 'Modelled a phone stand in Fusion 360' },
    ]);
    expect(
      buildBaseCv({
        profile: null,
        cvImport: null,
        experiences: [],
        confirmedSkills: [],
      }),
    ).toBeNull();
    expect(yearsOfWork(cv, new Date(now))).toBeGreaterThan(5);
  });
});

describe('tailoring', () => {
  it('without a model, leads with what the role asks for and keeps facts', () => {
    const tailored = tailorByRules(base(), role, {
      pages: 1,
      maxEntries: 4,
      maxBullets: 2,
      maxSkills: 3,
    });
    expect(tailored.entries[0].bullets).toEqual([
      'Ran research with 40 merchants',
      'Built the design system with engineers',
    ]);
    expect(tailored.entries.at(-1)?.kind).toBe('education');
    expect(tailored.skills[0]).toBe('Prototyping');
  });

  it('checks a model draft: no invented numbers, skills or entries', () => {
    const cv = base();
    const accepted = acceptDraft(
      cv,
      {
        headline: 'Product designer for fintech',
        summary: 'Designs payments products people trust.',
        entries: [
          {
            index: 0,
            bullets: [
              'Grew conversion 12% by redesigning the payments app',
              'Increased revenue by 300%',
              'Modelled a phone stand in Fusion 360',
            ],
          },
          { index: 7, bullets: ['Invented job'] },
        ],
        skills: ['Prototyping', 'Kubernetes'],
      },
      budgetFor(cv),
    )!;
    expect(accepted.headline).toBe('Product designer for fintech');
    expect(accepted.entries[0].bullets).toEqual([
      'Grew conversion 12% by redesigning the payments app',
      'Modelled a phone stand in Fusion 360',
    ]);
    expect(accepted.entries.map((entry) => entry.kind)).toEqual([
      'work',
      'education',
    ]);
    expect(accepted.skills).toEqual(['Prototyping']);
    expect(acceptDraft(cv, { nope: true }, budgetFor(cv))).toBeNull();
  });

  it('only uses a local model, with tools off', async () => {
    const generate = vi.fn().mockResolvedValue({
      status: 'completed',
      output: {
        headline: 'Designer',
        summary: 'Summary.',
        entries: [{ index: 0, bullets: ['Ran research with 40 merchants'] }],
        skills: ['Figma'],
      },
    });
    const inference = {
      getSettingsSnapshot: vi.fn().mockResolvedValue({
        settings: { providerId: 'ollama', modelId: 'qwen' },
        resolvedModel: { id: 'qwen', installed: true, locality: 'local' },
      }),
      generate,
    };
    const cv = base();
    const result = await tailorWithModel(
      inference as never,
      cv,
      role,
      budgetFor(cv),
    );
    expect(result?.skills).toEqual(['Figma']);
    expect(generate.mock.calls[0][0].toolNames).toEqual([]);

    inference.getSettingsSnapshot.mockResolvedValue({
      settings: { providerId: 'openai', modelId: 'gpt' },
      resolvedModel: { id: 'gpt', installed: true, locality: 'remote' },
    });
    expect(
      await tailorWithModel(inference as never, cv, role, budgetFor(cv)),
    ).toBeNull();
  });
});

describe('rendering', () => {
  it('draws one clean template as HTML and Word', async () => {
    const cv = fitBudget(base(), budgetFor(base()));
    const html = cvHtml({ ...cv, name: 'Cil <script>' });
    expect(html).toContain('Cil &lt;script&gt;');
    expect(html).toContain("default-src 'none'");
    expect(html).toContain('<h2>Experience</h2>');

    const docx = await JSZip.loadAsync(await cvDocx(cv));
    const document = await docx.file('word/document.xml')!.async('string');
    expect(document).toContain('Lead Product Designer');
    expect(document).toContain('EXPERIENCE');
    expect(
      pdfPages(Buffer.from('<< /Type /Pages >> /Type /Page /Type /Page')),
    ).toBe(2);
  });
});

describe('CvsService', () => {
  let dir: string | null = null;
  afterEach(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  it('writes a tailored PDF and Word file, and replaces them on a rewrite', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kompas-cvs-'));
    const storage = openStorage(dir);
    const opportunityId = '00000000-0000-4000-8000-000000000201';
    storage.db
      .prepare(
        `INSERT INTO job_opportunities (id,profile_id,title,company,created_at,updated_at)
        VALUES (?,'local','Senior Product Designer','Monzo',?,?)`,
      )
      .run(opportunityId, now, now);
    const documents = new DocumentsService({
      repository: new DocumentsRepository(storage.db),
      fileStore: storage.fileStore,
      pickFile: async () => null,
      openPath: async () => '',
    });
    let sources = {
      profile: null,
      cvImport: cvImport(),
      sourceImportId: 'x',
      experiences: [] as Experience[],
      confirmedSkills: [] as string[],
    };
    const renderPdf = vi.fn(async (html: string) =>
      Buffer.from(`%PDF-1.4 /Type /Page ${html.length}`),
    );
    const track = vi.fn();
    const service = new CvsService({
      repository: new CvsRepository(storage.db),
      sources: () => sources,
      opportunity: () =>
        ({
          title: 'Senior Product Designer',
          company: 'Monzo',
          extraction: {
            jd: {
              requiredSkills: [{ text: 'Figma' }, { text: 'Kubernetes' }],
              preferredSkills: [{ text: 'Mandarin' }],
            },
          },
        }) as unknown as OpportunityDetail,
      files: documents,
      renderPdf,
      track,
    });

    // While it's written, it says what the role asks for that the CV
    // doesn't show, for Kopi to ask about.
    const writing = service.tailor(opportunityId);
    expect(writing.status).toBe('writing');
    expect(writing.missing).toEqual(['Kubernetes', 'Mandarin']);
    await service.idle();
    const first = service.get(opportunityId)!;
    expect(first).toMatchObject({
      status: 'ready',
      roleTitle: 'Senior Product Designer',
      company: 'Monzo',
      usedModel: false,
    });
    const names = documents.list().map((doc) => doc.originalName);
    expect(names).toEqual(
      expect.arrayContaining([
        'Monzo - Senior Product Designer.pdf',
        'Monzo - Senior Product Designer.docx',
      ]),
    );

    expect(track).toHaveBeenCalledWith({
      opportunityId,
      pdfDocumentId: first.pdfDocumentId,
      previousPdfDocumentId: null,
    });

    // An answer about Kubernetes counts at once, and the rewrite swaps the
    // CV attached to the application.
    sources = { ...sources, confirmedSkills: ['Kubernetes'] };
    expect(service.get(opportunityId)!.missing).toEqual(['Mandarin']);
    service.tailor(opportunityId);
    await service.idle();
    const second = service.get(opportunityId)!;
    expect(second.pdfDocumentId).not.toBe(first.pdfDocumentId);
    expect(track).toHaveBeenLastCalledWith({
      opportunityId,
      pdfDocumentId: second.pdfDocumentId,
      previousPdfDocumentId: first.pdfDocumentId,
    });
    expect(documents.list()).toHaveLength(2);

    sources = { ...sources, cvImport: null as never };
    service.tailor(opportunityId);
    await service.idle();
    expect(service.get(opportunityId)).toMatchObject({
      status: 'failed',
      errorCode: 'no_base_cv',
    });
    expect(service.list()).toHaveLength(1);
    storage.close();
  });
});

describe('a tailored CV in the application history', () => {
  it('tracks the role once and swaps the attached CV on a rewrite', async () => {
    const { trackWithCv } = await import('../src/main/core/registry');
    const links: {
      id: string;
      documentId: string;
      unlinkedAt: string | null;
    }[] = [];
    let applicationId: string | null = null;
    const runs = {
      applyPreview: vi.fn(() => ({
        applicationId,
        manualMatchId: null,
        snapshot: 'no_verified_jd',
      })),
      apply: vi.fn(() => (applicationId = 'app-1')),
    };
    const applications = {
      get: () => ({ documents: links }),
      link: vi.fn(({ documentId }: { documentId: string }) =>
        links.push({ id: `link-${documentId}`, documentId, unlinkedAt: null }),
      ),
      unlink: vi.fn(({ id }: { id: string }) => {
        links.find((link) => link.id === id)!.unlinkedAt = 'now';
      }),
    };
    const track = trackWithCv(runs as never, applications as never);

    track({
      opportunityId: 'opp',
      pdfDocumentId: 'pdf-1',
      previousPdfDocumentId: null,
    });
    track({
      opportunityId: 'opp',
      pdfDocumentId: 'pdf-2',
      previousPdfDocumentId: 'pdf-1',
    });

    expect(runs.apply).toHaveBeenCalledTimes(1);
    expect(runs.apply).toHaveBeenCalledWith({
      opportunityId: 'opp',
      confirmUnverified: true,
      withoutSnapshot: true,
      allowDuplicate: false,
    });
    expect(links.filter((link) => !link.unlinkedAt)).toEqual([
      { id: 'link-pdf-2', documentId: 'pdf-2', unlinkedAt: null },
    ]);
  });
});
