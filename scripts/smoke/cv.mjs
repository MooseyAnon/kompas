import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { call, request } from './harness.mjs';

async function assertPdf(filename, expected) {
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

async function printBaseline(page, directory) {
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

  const { snapshot, html } = await call(page, 'documents', '__dev.cv.baseline');
  assert.ok(html.includes('Figures &amp; captions.'));
  assert.equal(snapshot.templateId, 'classic');
  assert.equal(snapshot.content.version, 1);

  const invalid = await request(page, 'documents', '__dev.cv.save', {
    ...snapshot,
    templateId: 'unknown',
  });
  assert.equal(invalid.error?.code, 'INVALID_INPUT');
  assert.deepEqual((await call(page, 'documents', 'list')).items, []);

  const first = await call(page, 'documents', '__dev.cv.save', snapshot);
  assert.deepEqual((await call(page, 'documents', 'list')).items, [first]);
  assert.equal(Object.hasOwn(first, 'relativePath'), false);
  assert.deepEqual(await call(page, 'documents', 'open', { id: first.id }), {
    opened: true,
  });
  const hash = await assertPdf(path.join(directory, `${first.id}.pdf`), [
    'CV smoke example',
    'Figures & captions.',
    '2024-05',
    'Published a local design guide.',
    'Accessibility',
  ]);
  assert.equal(hash, first.sha256);
  await call(page, 'identity', 'profile.update', {
    patch: { displayName: 'Changed Profile' },
  });

  return { snapshot, first };
}

async function checkSavedArtifacts(
  page,
  directory,
  exportFile,
  { snapshot, first },
) {
  const original = await call(page, 'documents', '__dev.cv.load', {
    id: first.id,
  });
  assert.deepEqual(original, snapshot);

  const exported = await call(page, 'documents', '__dev.cv.export', {
    id: first.id,
  });
  assert.deepEqual(exported, { cancelled: false });
  assert.equal(await assertPdf(exportFile, ['CV smoke example']), first.sha256);
  await fs.writeFile(exportFile, 'Edited local copy');

  original.content.summary = 'A newly edited working copy.';
  const second = await call(page, 'documents', '__dev.cv.save', original);
  assert.notEqual(second.id, first.id);
  assert.equal(
    await assertPdf(path.join(directory, `${second.id}.pdf`), [
      'A newly edited working copy.',
    ]),
    second.sha256,
  );
  assert.equal(
    await assertPdf(path.join(directory, `${first.id}.pdf`), [
      'Figures & captions.',
    ]),
    first.sha256,
  );
  assert.deepEqual(
    await call(page, 'documents', '__dev.cv.load', { id: first.id }),
    snapshot,
  );

  await fs.unlink(path.join(directory, `${first.id}.json`));
  const missing = await request(page, 'documents', '__dev.cv.load', {
    id: first.id,
  });
  assert.equal(missing.error?.code, 'IO_ERROR');
  await call(page, 'documents', 'remove', { id: first.id });
  assert.deepEqual((await call(page, 'documents', 'list')).items, [second]);
  await call(page, 'documents', 'remove', { id: second.id });
  assert.deepEqual(await fs.readdir(directory), []);
  assert.equal(await fs.readFile(exportFile, 'utf8'), 'Edited local copy');
}

export async function cvSmoke(harness) {
  const exportFile = path.join(
    harness.temporaryDirectory('cv-export'),
    'cv.pdf',
  );
  const env = { CAREER_SMOKE_CV: '1', CAREER_SMOKE_CV_EXPORT: exportFile };
  const session = await harness.launch({ env });
  const directory = path.join(session.profile, 'documents', 'generated');
  const saved = await harness.step(
    'print and register a baseline from confirmed Profile',
    () => printBaseline(session.page, directory),
  );

  await harness.stop(session);
  const reopened = await harness.launch({ profile: session.profile, env });
  await harness.step(
    'reload, export and remove immutable artifacts by document ID',
    () => checkSavedArtifacts(reopened.page, directory, exportFile, saved),
  );

  await harness.stop(reopened);
  const ordinary = await harness.launch({ profile: session.profile });
  const unavailable = await request(
    ordinary.page,
    'documents',
    '__dev.cv.baseline',
  );
  assert.equal(unavailable.ok, false);
}
