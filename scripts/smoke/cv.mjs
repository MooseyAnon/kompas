import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { call } from './harness.mjs';

/** @returns {Promise<string>} */
export async function assertPdf(filename, expected) {
  const bytes = await fs.readFile(filename);
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: Uint8Array.from(bytes), verbosity: 0 });
  try {
    const document = await task.promise;
    assert.equal(document.numPages, 1);
    const page = await document.getPage(1);
    const { items } = await page.getTextContent();
    const text = items.map((item) => item.str ?? '').join(' ');
    for (const substring of expected) {
      assert.ok(
        text.includes(substring),
        'Expected selectable CV fixture text',
      );
    }
    return createHash('sha256').update(bytes).digest('hex');
  } finally {
    await task.destroy();
  }
}

/**
 * Print a baseline CV through the packaged Chromium renderer and export it via
 * the CAREER_SMOKE_CV_EXPORT seam the session was launched with.
 */
export async function cvPrintSmoke(session, exportFile) {
  const { page, profile } = session;
  await call(page, 'identity', 'profile.update', {
    patch: { displayName: 'CV smoke example', summary: 'Figures & captions.' },
  });
  await call(page, 'identity', 'experiences.create', {
    category: 'employment',
    roleTitle: 'Designer',
    startDate: '2024-05',
    description: '• Published a local design guide.',
  });
  await call(page, 'identity', 'skills.replace', { names: ['Accessibility'] });

  const baseline = await call(page, 'documents', 'cv.baseline');
  const document = await call(page, 'documents', 'cv.save', baseline);
  const expected = [
    'CV smoke example',
    'Figures & captions.',
    '2024-05',
    'Published a local design guide.',
    'Accessibility',
  ];
  const generated = path.join(profile, 'documents', 'generated');
  assert.equal(
    await assertPdf(path.join(generated, `${document.id}.pdf`), expected),
    document.sha256,
  );

  assert.deepEqual(
    await call(page, 'documents', 'cv.export', { id: document.id }),
    { cancelled: false },
  );
  assert.equal(await assertPdf(exportFile, expected), document.sha256);
}
