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
  printedDate,
} from '../src/main/modules/cvs/render';
import {
  budgetFor,
  repeatsWork,
  tailorByRules,
  tighter,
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
  it('uses the name and place on the CV over the profile’s', () => {
    const cv = buildBaseCv({
      profile: {
        id: 'profile-1',
        displayName: 'Cil',
        currentStage: null,
        currentRole: null,
        location: 'Remote',
        summary: null,
        createdAt: now,
        updatedAt: now,
      },
      cvImport: cvImport(),
      experiences: [],
      confirmedSkills: [],
    })!;
    expect(cv.name).toBe('Cil Poon');
    expect(cv.location).toBe('London');
  });

  it('falls back to the profile’s name when the CV has none', () => {
    const imported = cvImport();
    imported.draft!.profile.displayName = candidate(null);
    imported.draft!.profile.location = candidate(null);
    const cv = buildBaseCv({
      profile: {
        id: 'profile-1',
        displayName: 'Cil',
        currentStage: null,
        currentRole: null,
        location: 'Remote',
        summary: null,
        createdAt: now,
        updatedAt: now,
      },
      cvImport: imported,
      experiences: [],
      confirmedSkills: [],
    })!;
    expect(cv.name).toBe('Cil');
    expect(cv.location).toBe('Remote');
  });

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

// A made-up designer: five jobs over about six years, two education
// entries and two projects, with long job descriptions.
const DESIGNER_JOBS = [
  ['Senior Product Designer', 'Alderlane Payments', 'Jan 2024', null],
  ['Product Designer', 'Wharf Finch', 'Mar 2022', 'Dec 2023'],
  ['Product Designer', 'Cedar Finch Studio', 'Jun 2021', 'Feb 2022'],
  ['UX Designer', 'Moor Elm', 'Jan 2020', 'May 2021'],
  ['Junior Designer', 'Lattice Orchard', 'Jan 2019', 'Dec 2019'],
] as const;

/** Six lines per job, the last of them past the draft's 1,000-char clip. */
const jobLines = (company: string) => [
  ...Array.from(
    { length: 5 },
    (_, line) =>
      `Designed ${company} flow ${line + 1} with research and prototypes, ` +
      'working closely with product and engineering partners to ship it ' +
      'across web and mobile, and measured the change after release.',
  ),
  `Mentored two designers at ${company} on design system work`,
];

function designerImport(): CvImport {
  const jobs = DESIGNER_JOBS.map(([title, company, start, end]) => ({
    category: 'employment' as const,
    roleTitle: candidate(title),
    organisation: candidate(company),
    startDate: candidate(start),
    endDate: candidate(end),
    description: candidate(jobLines(company).join('\n').slice(0, 1000)),
  }));
  const education = ['BA Graphic Design', 'Foundation Diploma'].map(
    (title) => ({
      category: 'education' as const,
      roleTitle: candidate(title),
      organisation: candidate('Fernwick University'),
      startDate: candidate('2015'),
      endDate: candidate('2018'),
      description: candidate(null),
    }),
  );
  const projects = [
    ['Checkout prototype', 'Prototyped a checkout flow for a design system'],
    ['Plant journal app', 'Built a plant care journal for friends'],
  ].map(([name, text]) => ({
    category: 'project' as const,
    roleTitle: candidate(name),
    organisation: candidate(null),
    startDate: candidate(null),
    endDate: candidate(null),
    description: candidate(text),
  }));

  const imported = cvImport();
  return {
    ...imported,
    draft: {
      ...imported.draft!,
      profile: {
        ...imported.draft!.profile,
        displayName: candidate('Rowan Vale'),
      },
      experiences: [...jobs, ...education, ...projects],
      details: {
        work: DESIGNER_JOBS.map(([, company]) => jobLines(company)),
        education: [[], []],
        projects: [
          {
            description: ['Prototyped a checkout flow for a design system'],
            technologies: [],
          },
          {
            description: ['Built a plant care journal for friends'],
            technologies: [],
          },
        ],
        skills: [],
        inferences: [],
      },
    },
  };
}

const profileJob = (
  title: string,
  organisation: string,
  description: string,
) => ({
  ...story(title, description),
  category: 'employment' as const,
  organisation,
});

function designerCv(experiences: Experience[] = []): CvContent {
  return buildBaseCv({
    profile: null,
    cvImport: designerImport(),
    experiences,
    confirmedSkills: [],
  })!;
}

describe('a fuller base CV', () => {
  it('uses every line of a job, not the 1,000-character draft text', () => {
    const cv = designerCv();
    expect(cv.entries[0].bullets).toHaveLength(6);
    expect(cv.entries[0].bullets.at(-1)).toBe(
      'Mentored two designers at Alderlane Payments on design system work',
    );
  });

  it('falls back to the draft text when the full lines do not line up', () => {
    const imported = designerImport();
    imported.draft!.details!.work.pop();
    const cv = buildBaseCv({
      profile: null,
      cvImport: imported,
      experiences: [],
      confirmedSkills: [],
    })!;
    expect(cv.entries[0].bullets.join('\n').length).toBeLessThanOrEqual(1000);
    expect(cv.entries[0].bullets.at(-1)).not.toBe(
      'Mentored two designers at Alderlane Payments on design system work',
    );
  });

  it('uses a job as rewritten in the profile, but not the import’s own copy', () => {
    const copied = jobLines('Wharf Finch').join('\n').slice(0, 1000);
    const cv = designerCv([
      profileJob(
        'Senior Product Designer',
        'Alderlane Payments',
        'Led checkout design\nGrew card sign-ups from 40% to 46%',
      ),
      profileJob('Product Designer', 'Wharf Finch', copied),
    ]);
    expect(cv.entries[0].bullets).toEqual([
      'Led checkout design',
      'Grew card sign-ups from 40% to 46%',
    ]);
    expect(cv.entries[1].bullets).toHaveLength(6);
    expect(cv.entries).toHaveLength(9);
  });
});

describe('fitting a CV to its pages', () => {
  const designerRole: RoleBrief = {
    title: 'Product Designer',
    company: 'Brookstage',
    responsibilities: ['Shape the checkout experience'],
    requiredSkills: ['Design system', 'Prototyping'],
    preferredSkills: [],
  };

  it('starts generous on one page, education on top of the jobs', () => {
    const cv = designerCv();
    const budget = budgetFor(cv, new Date(now));
    expect(budget.pages).toBe(1);

    const fitted = fitBudget(tailorByRules(cv, designerRole, budget), budget);
    const kinds = fitted.entries.map((entry) => entry.kind);
    expect(
      kinds.filter((kind) => kind === 'work').length,
    ).toBeGreaterThanOrEqual(3);
    expect(kinds.filter((kind) => kind === 'education')).toHaveLength(2);
  });

  it('gives the most recent job the most bullets', () => {
    const cv = designerCv();
    const budget = budgetFor(cv, new Date(now));
    const fitted = fitBudget(cv, budget);
    const work = fitted.entries.filter((entry) => entry.kind === 'work');
    expect(work.map((entry) => entry.bullets.length)).toEqual([5, 4, 3, 2, 2]);
  });

  it('keeps room for a project that speaks to the role', () => {
    const cv = designerCv();
    const tailored = tailorByRules(
      cv,
      designerRole,
      budgetFor(cv, new Date(now)),
    );
    const titles = tailored.entries.map((entry) => entry.title);
    expect(titles).toContain('Checkout prototype');
    expect(
      titles.filter((title) => title.includes('Designer')).length,
    ).toBeGreaterThanOrEqual(3);
  });

  it('trims a step at a time and stops at two jobs of two bullets', () => {
    let budget: ReturnType<typeof tighter> = budgetFor(
      designerCv(),
      new Date(now),
    );
    const steps: string[] = [];
    while (budget) {
      steps.push(`${budget.maxEntries}x${budget.maxBullets}`);
      budget = tighter(budget);
    }
    expect(steps[0]).toBe('6x5');
    expect(steps.at(-1)).toBe('2x2');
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
});

describe('projects that retell a job', () => {
  const job = {
    kind: 'work' as const,
    title: 'Lead Product Designer',
    organisation: 'Northwind Pay',
    start: '2026-03',
    end: null,
    bullets: [
      'Led design for repricing ~26,600 existing merchants onto the new ' +
        'tiered plans from brief to first email in 20 days.',
      'Reduced churn by 46% compared with the previous reprice.',
    ],
  };
  const project = (bullets: string[]) => ({
    kind: 'project' as const,
    title: 'Repricing case study',
    organisation: null,
    start: null,
    end: null,
    bullets,
  });

  it('spots a project whose lines are already under a job', () => {
    expect(
      repeatsWork(
        project([
          'Lead design for repricing ~26,600 existing merchants onto new ' +
            'tiered plans.',
          'Reduced churn by 46% compared to the previous method.',
        ]),
        [job],
      ),
    ).toBe(true);
  });

  it('keeps a project that says something new', () => {
    expect(
      repeatsWork(
        project([
          'Built a budgeting app for students with React Native.',
          'Reduced churn by 46% compared with the previous reprice.',
          'Ran five interviews with first-year students about money.',
        ]),
        [job],
      ),
    ).toBe(false);
  });

  it('leaves it out of a CV written without a model', () => {
    const cv = base();
    const retold = project([cv.entries[0].bullets[0]]);
    const tailored = tailorByRules(
      { ...cv, entries: [...cv.entries, retold] },
      role,
      budgetFor(cv),
    );
    expect(tailored.entries).not.toContainEqual(
      expect.objectContaining({ title: 'Repricing case study' }),
    );
  });
});

describe('rendering', () => {
  it.each([
    ['2026-03', 'Mar 2026'],
    ['2021-10-01', 'Oct 2021'],
    ['2015', '2015'],
    ['Mar 2021', 'Mar 2021'],
    ['Present', 'Present'],
    ['2026-13', '2026-13'],
  ])('prints the date %s as %s', (stored, printed) => {
    expect(printedDate(stored)).toBe(printed);
  });

  it('prints an entry’s dates as months, in HTML and Word', async () => {
    const cv = base();
    const dated = {
      ...cv,
      entries: [{ ...cv.entries[0], start: '2025-03', end: null }],
    };
    expect(cvHtml(dated)).toContain('Mar 2025 – Present');
    const docx = await JSZip.loadAsync(await cvDocx(dated));
    const document = await docx.file('word/document.xml')!.async('string');
    expect(document).toContain('Mar 2025 – Present');
  });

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
