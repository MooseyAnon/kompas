import { createServer } from 'node:http';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { expect, it } from 'vitest';
import { cvSnapshotSchema, type CvSnapshot } from '../src/shared/contracts/cv';
import type { Experience, Profile } from '../src/shared/contracts/identity';
import { buildBaselineCv } from '../src/main/modules/documents/cv/baseline';
import { renderCvPdf } from '../src/main/modules/documents/cv/pdf';
import {
  listCvTemplates,
  renderCvPreview,
} from '../src/main/modules/documents/cv/templates';
import { extractPdf } from '../src/main/modules/documents/extractors/pdf';

const PROFILE: Profile = {
  id: 'local',
  displayName: 'Zoë Example',
  currentStage: null,
  currentRole: null,
  location: 'Montréal, Canada',
  summary: 'Builds accessible software & documents for public libraries.',
  createdAt: '2025-01-01',
  updatedAt: '2025-01-01',
};

function experience(overrides: Partial<Experience>): Experience {
  return {
    id: 'role',
    profileId: PROFILE.id,
    category: 'employment',
    organisation: 'North & Finch',
    roleTitle: 'Software Engineer',
    startDate: '2020',
    endDate: '2024-03',
    description: '• Rebuilt the catalogue.\n- Wrote migration guides.',
    verificationStatus: 'user_confirmed',
    sourceDocumentId: null,
    createdAt: '2025-01-01',
    updatedAt: '2025-01-01',
    ...overrides,
  };
}

function baseline(): CvSnapshot {
  return buildBaselineCv({
    profile: PROFILE,
    skills: ['TypeScript', 'C++', 'Accessibility'],
    experiences: [
      experience({}),
      experience({
        id: 'study',
        category: 'education',
        roleTitle: 'BSc Computing',
        organisation: null,
        startDate: null,
        endDate: '2019-06-14',
        description: '',
      }),
      experience({
        id: 'project',
        category: 'project',
        roleTitle: 'Library Maps',
        organisation: null,
        startDate: null,
        endDate: null,
        description: 'Published the “Find & borrow” interface.',
      }),
      experience({ id: 'draft', verificationStatus: 'unconfirmed' }),
      experience({ id: 'foreign', profileId: 'another-profile' }),
    ],
  });
}

it('builds a repeatable, editable snapshot of only confirmed Profile fields', (): void => {
  const cv = baseline();

  expect(cv).toEqual(baseline());
  expect(cvSnapshotSchema.parse(JSON.parse(JSON.stringify(cv)))).toEqual(cv);
  expect(cv.content.personal).toEqual({
    name: 'Zoë Example',
    location: 'Montréal, Canada',
  });
  expect(cv.content.experience).toEqual([
    {
      id: 'role',
      profileExperienceId: 'role',
      title: 'Software Engineer',
      organisation: 'North & Finch',
      startDate: '2020',
      endDate: '2024-03',
      bullets: ['Rebuilt the catalogue.', 'Wrote migration guides.'],
    },
  ]);
  expect(cv.content.education?.[0]).toEqual({
    id: 'study',
    profileExperienceId: 'study',
    title: 'BSc Computing',
    endDate: '2019-06-14',
  });
  expect(cv.content.projects?.[0].title).toBe('Library Maps');
});

it('rejects unknown schema versions, template IDs, extra fields and duplicate entry IDs', (): void => {
  const cv = baseline();

  expect(
    cvSnapshotSchema.safeParse({ ...cv, templateId: 'custom' }).success,
  ).toBe(false);
  expect(
    cvSnapshotSchema.safeParse({ ...cv, content: { version: 2 } }).success,
  ).toBe(false);
  expect(
    cvSnapshotSchema.safeParse({ ...cv, pdfPath: 'arbitrary' }).success,
  ).toBe(false);
  expect(
    cvSnapshotSchema.safeParse({
      ...cv,
      content: {
        ...cv.content,
        projects: cv.content.experience,
      },
    }).success,
  ).toBe(false);
});

it('lists Classic and renders deterministic HTML with escaped values and no empty sections', (): void => {
  expect(listCvTemplates()).toEqual([
    expect.objectContaining({ id: 'classic', displayName: 'Classic' }),
  ]);
  const cv = cvSnapshotSchema.parse({
    displayName: '</title><script>unsafe</script>',
    templateId: 'classic',
    content: { version: 1, personal: { name: '<Name> & "Co"' } },
  });

  const html = renderCvPreview(cv);
  expect(html).toBe(renderCvPreview(cv));
  expect(html).toContain('<h1>&lt;Name&gt; &amp; &quot;Co&quot;</h1>');
  expect(html).not.toMatch(/<script>|<section>/);

  // Simulate a non-TypeScript caller bypassing the boundary schema.
  const invalid = Object.assign(cv, { templateId: 'unknown' });
  expect((): string => renderCvPreview(invalid)).toThrow('Unknown CV template');
});

async function checkPdf(
  cv: CvSnapshot,
  fixture: string,
  pages: number,
): Promise<string[]> {
  const pdf = await renderCvPdf(cv);
  const document = await PDFDocument.load(pdf);
  expect(document.getPageCount()).toBe(pages);

  for (const page of document.getPages()) {
    expect(page.getWidth()).toBeCloseTo(595, 0);
    expect(page.getHeight()).toBeCloseTo(842, 0);
  }

  const outputDir = process.env.CW_CV_PDF_ARTIFACT_DIR;
  if (outputDir) await writeFile(join(outputDir, `${fixture}.pdf`), pdf);

  const extracted = await extractPdf(pdf);
  return Array.from({ length: pages }, (_, index): string =>
    extracted.blocks
      .filter(({ page }): boolean => page === index + 1)
      .map(({ text }): string => text)
      .join('\n'),
  );
}

it.skipIf(process.env.CW_CV_PDF_SMOKE !== '1')(
  'prints sparse, standard and multipage CVs with selectable text, no lost bullets or requests',
  async (): Promise<void> => {
    const sparse = buildBaselineCv({
      profile: { ...PROFILE, location: null, summary: null },
      skills: [],
      experiences: [],
    });
    expect(await checkPdf(sparse, 'sparse', 1)).toEqual(['Zoë Example']);

    const server = createServer((_request, response): void => {
      requests++;
      response.end();
    });
    let requests = 0;
    await new Promise<void>((resolve): void => {
      server.listen(0, '127.0.0.1', resolve);
    });

    try {
      const address = server.address();
      if (!address || typeof address === 'string')
        throw new Error('No fixture port');

      const cv = baseline();
      const markup = `<img src="http://127.0.0.1:${address.port}/asset">`;
      cv.content.summary += ` Literal markup: ${markup}.`;
      const [page] = await checkPdf(cv, 'standard', 1);

      expect(page).toContain(markup);
      expect(page).toMatch(
        /Zoë Example[\s\S]*Montréal, Canada[\s\S]*Summary[\s\S]*Experience[\s\S]*Software Engineer · North & Finch[\s\S]*2020 – 2024-03[\s\S]*Skills[\s\S]*Education[\s\S]*2019-06-14[\s\S]*Projects[\s\S]*“Find & borrow”/,
      );
      expect(requests).toBe(0);
    } finally {
      server.close();
    }

    const long = baseline();
    const role = long.content.experience![0];
    role.bullets = Array.from(
      { length: 55 },
      (_, index): string =>
        `Entry ${String(index + 1).padStart(2, '0')}: Documented the catalogue workflow for regional libraries and tested access with community groups.`,
    );
    const pages = await checkPdf(long, 'multipage', 3);
    const text = pages.join('\n');

    expect(pages.every((page): boolean => !!page.trim())).toBe(true);
    expect(text.match(/Entry \d{2}:/g)).toEqual(
      role.bullets.map((bullet): string => bullet.slice(0, 9)),
    );
    expect(text).toContain('“Find & borrow”');
  },
  60_000,
);

it.skipIf(process.env.CW_CV_PDF_SMOKE !== '1')(
  'cancels an in-flight browser render and can print again afterwards',
  async (): Promise<void> => {
    const controller = new AbortController();
    const snapshot = baseline();
    const rendering = renderCvPdf(snapshot, controller.signal);
    controller.abort();

    await expect(rendering).rejects.toThrow('generation was cancelled');
    expect((await renderCvPdf(snapshot)).subarray(0, 5).toString()).toBe(
      '%PDF-',
    );
  },
  30_000,
);
