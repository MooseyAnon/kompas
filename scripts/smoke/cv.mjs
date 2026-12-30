import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  call,
  contains,
  openDestination,
  request,
  visible,
} from './harness.mjs';
import { writePdf } from './fixtures.mjs';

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

async function openDocuments(page) {
  await openDestination(page, 'profile');
  await page.getByRole('button', { name: /Create or import a CV/ }).click();
}

function documentRow(page, filename) {
  return page.getByRole('listitem').filter({
    has: page.getByRole('heading', { name: filename, exact: true }),
  });
}

function previewBody(page) {
  return page.frameLocator('iframe[title="CV preview"]').locator('main');
}

async function printBaseline(page, directory, importedName) {
  await call(page, 'inference', 'settings.update', {
    patch: { providerId: null, modelId: null },
  });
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

  const imported = await call(page, 'documents', 'import', { category: 'cv' });
  assert.equal(imported.cancelled, false);
  await openDocuments(page);
  const importedRow = documentRow(page, importedName);
  await importedRow.getByRole('button', { name: 'Open', exact: true }).click();
  assert.equal(
    await importedRow.getByRole('button', { name: 'Edit as copy' }).count(),
    0,
  );
  const baseline = await call(page, 'documents', 'cv.baseline');
  const invalid = await request(page, 'documents', 'cv.save', {
    ...baseline,
    templateId: 'unknown',
  });
  assert.equal(invalid.error?.code, 'INVALID_INPUT');
  assert.deepEqual((await call(page, 'documents', 'list')).items, [
    imported.item,
  ]);

  await createFromEditor(page);

  const [first, originalImport] = (await call(page, 'documents', 'list')).items;
  assert.deepEqual(originalImport, imported.item);
  assert.deepEqual(await call(page, 'documents', 'cv.generatedIds'), [
    first.id,
  ]);
  assert.equal(Object.hasOwn(first, 'relativePath'), false);
  const row = documentRow(page, first.originalName);
  await contains(row, 'Generated CV');
  await row.getByRole('button', { name: 'Open', exact: true }).click();
  const snapshot = await call(page, 'documents', 'cv.load', { id: first.id });
  assert.equal(snapshot.templateId, 'classic');
  assert.equal(snapshot.content.version, 1);
  assert.equal(
    snapshot.content.experience[0].profileExperienceId,
    baseline.content.experience[0].id,
  );
  const hash = await assertPdf(path.join(directory, `${first.id}.pdf`), [
    'CV smoke example',
    'Edited figures & captions.',
    '2024-05',
    'Added budget charts.',
    'Published a local design guide.',
    'Accessibility',
  ]);
  assert.equal(hash, first.sha256);
  assert.equal(
    (await call(page, 'identity', 'profile.get')).profile.summary,
    'Figures & captions.',
  );
  await call(page, 'identity', 'profile.update', {
    patch: { displayName: 'Changed Profile' },
  });

  return { snapshot, first, imported: imported.item };
}

async function createFromEditor(page) {
  await page.getByRole('button', { name: 'Create CV', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Create CV' });
  const template = editor.getByRole('combobox', { name: 'Template' });
  await template.selectOption('classic');
  assert.deepEqual(await template.locator('option').allTextContents(), [
    'Classic',
  ]);
  await contains(previewBody(page), 'Figures & captions.');
  await contains(previewBody(page), 'Published a local design guide.');
  assert.equal(
    await previewBody(page).getByRole('heading', { name: 'Projects' }).count(),
    0,
  );
  assert.equal(
    await page.locator('iframe[title="CV preview"]').getAttribute('sandbox'),
    '',
  );
  const appStyles = await previewBody(page).evaluate((main) => ({
    font: getComputedStyle(main).fontSize,
    bridge: typeof main.ownerDocument.defaultView.career,
  }));
  assert.deepEqual(appStyles, { font: '14px', bridge: 'undefined' });

  const name = editor.getByRole('textbox', {
    name: 'Document name (required)',
    exact: true,
  });
  const save = editor.getByRole('button', { name: 'Save CV', exact: true });
  await name.fill(' ');
  assert.equal(await save.isDisabled(), true);
  await name.fill('First synthetic CV');
  await editor
    .getByRole('textbox', { name: 'Summary', exact: true })
    .fill('Edited figures & captions.');
  await editor.getByRole('button', { name: 'Add bullet' }).click();
  await editor
    .getByRole('textbox', { name: 'Bullet 2' })
    .fill('Added budget charts.');
  await editor.getByRole('button', { name: 'Move bullet 2 up' }).click();
  await editor.getByRole('button', { name: 'Add project' }).click();
  assert.equal(await save.isDisabled(), true);
  await editor.getByRole('button', { name: 'Remove project 1' }).click();
  await page.keyboard.press('Escape');
  await visible(editor.getByText('Discard unsaved changes to this CV?'));
  await editor.getByRole('button', { name: 'Keep editing' }).click();
  await contains(previewBody(page), 'Edited figures & captions.');
  assert.deepEqual(await previewBody(page).locator('li').allTextContents(), [
    'Added budget charts.',
    'Published a local design guide.',
  ]);
  await save.click();
  await editor.waitFor({ state: 'hidden' });
}

async function checkSavedArtifacts(
  page,
  directory,
  exportFile,
  { snapshot, first, imported },
) {
  const original = await call(page, 'documents', 'cv.load', {
    id: first.id,
  });
  assert.deepEqual(original, snapshot);

  await openDocuments(page);
  const row = documentRow(page, first.originalName);
  await row.getByRole('button', { name: 'Edit as copy' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit CV as a copy' });
  await contains(previewBody(page), 'CV smoke example');
  assert.equal(
    await editor.getByRole('combobox', { name: 'Template' }).inputValue(),
    'classic',
  );
  await editor
    .getByRole('textbox', { name: 'Document name (required)', exact: true })
    .fill('Second synthetic CV');
  await editor
    .getByRole('textbox', { name: 'Summary', exact: true })
    .fill('A newly edited working copy.');
  await editor.getByRole('button', { name: 'Save as new CV' }).click();
  await editor.waitFor({ state: 'hidden' });

  const [second] = (await call(page, 'documents', 'list')).items;
  assert.notEqual(second.id, first.id);
  assert.notEqual(second.sha256, first.sha256);
  assert.equal(
    await assertPdf(path.join(directory, `${second.id}.pdf`), [
      'A newly edited working copy.',
    ]),
    second.sha256,
  );
  assert.equal(
    await assertPdf(path.join(directory, `${first.id}.pdf`), [
      'Edited figures & captions.',
    ]),
    first.sha256,
  );
  assert.deepEqual(
    await call(page, 'documents', 'cv.load', { id: first.id }),
    snapshot,
  );

  await documentRow(page, second.originalName)
    .getByRole('button', { name: 'Export PDF' })
    .click();
  await visible(page.getByText('PDF exported.', { exact: true }));
  assert.equal(
    await assertPdf(exportFile, [
      'CV smoke example',
      'A newly edited working copy.',
    ]),
    second.sha256,
  );
  await fs.writeFile(exportFile, 'Edited local copy');

  await fs.unlink(path.join(directory, `${first.id}.json`));
  const missing = await request(page, 'documents', 'cv.load', {
    id: first.id,
  });
  assert.equal(missing.error?.code, 'IO_ERROR');
  await row.getByRole('button', { name: 'Edit as copy' }).click();
  await visible(page.getByText(missing.error.message, { exact: true }));
  assert.equal(await editor.count(), 0);
  await row.getByRole('button', { name: 'Open', exact: true }).click();
  assert.equal(await page.getByRole('alert').count(), 0);
  await call(page, 'documents', 'remove', { id: first.id });
  assert.deepEqual((await call(page, 'documents', 'list')).items, [
    second,
    imported,
  ]);
  await call(page, 'documents', 'remove', { id: second.id });
  assert.deepEqual(await fs.readdir(directory), []);
  assert.equal(await fs.readFile(exportFile, 'utf8'), 'Edited local copy');
}

export async function cvSmoke(harness) {
  const exportFile = path.join(
    harness.temporaryDirectory('cv-export'),
    'cv.pdf',
  );
  const pickFile = await writePdf(harness.temporaryDirectory('cv-import'));
  const env = { CAREER_SMOKE_CV_EXPORT: exportFile };
  const session = await harness.launch({ env, pickFile });
  const directory = path.join(session.profile, 'documents', 'generated');
  const saved = await harness.step(
    'print and register a baseline from confirmed Profile',
    () => printBaseline(session.page, directory, path.basename(pickFile)),
  );

  await harness.stop(session);
  const reopened = await harness.launch({ profile: session.profile, env });
  await harness.step(
    'reload, export and remove immutable artifacts by document ID',
    () => checkSavedArtifacts(reopened.page, directory, exportFile, saved),
  );

  const unavailable = await request(
    reopened.page,
    'documents',
    '__dev.cv.baseline',
  );
  assert.equal(unavailable.ok, false);
}
