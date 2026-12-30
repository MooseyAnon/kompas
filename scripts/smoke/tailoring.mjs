import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { call, contains, selectModel, visible } from './harness.mjs';
import {
  checkCandidateResults,
  JOBS_FIXTURE_ENV,
  reviewAndSave,
  saveSearch,
} from './jobs.mjs';

const RETAIL_ACTION =
  'Wrote TypeScript tests for a small internal stock-count tool.';
const RETAIL_RESULT = 'Found two counting errors before the tool was deployed.';
const ORIGINAL_BULLET = 'Supported buying and merchandising.';
const TAILORED_BULLET =
  'Wrote TypeScript tests that caught two stock-count errors.';
const UNRELATED_TEXT = 'Welcomed visitors at the reception desk.';

/** @returns {Promise<{ profile: unknown, experiences: unknown, stories: unknown }>} */
async function identityState(page) {
  return {
    profile: await call(page, 'identity', 'profile.get'),
    experiences: await call(page, 'identity', 'experiences.list'),
    stories: await call(page, 'identity', 'stories.list'),
  };
}

/** @returns {Promise<void>} */
async function seedCareerChange(page) {
  await call(page, 'identity', 'profile.update', {
    patch: { displayName: 'Synthetic Career Change' },
  });
  const { item } = await call(page, 'identity', 'experiences.create', {
    category: 'employment',
    roleTitle: 'Retail Merchandiser',
    organisation: 'Maple and Thread',
    startDate: '2022-05',
    description: ORIGINAL_BULLET,
  });
  await call(page, 'identity', 'stories.create', {
    experienceId: item.id,
    fields: {
      title: 'Stock-count tests',
      situation: null,
      task: null,
      action: RETAIL_ACTION,
      result: RETAIL_RESULT,
    },
  });
  await call(page, 'identity', 'experiences.create', {
    category: 'employment',
    roleTitle: 'Receptionist',
    description: UNRELATED_TEXT,
  });
  await call(page, 'identity', 'skills.replace', {
    names: ['TypeScript', 'Python (introductory course)'],
  });
}

/** @returns {Promise<void>} */
async function checkPreview(page, bullet) {
  const preview = page
    .frameLocator('iframe[title="CV preview"]')
    .locator('main');
  await contains(preview, bullet);
  await contains(preview, UNRELATED_TEXT);
}

/** @returns {Promise<void>} */
async function verifyTailoredSave(page, generated, before, original) {
  const editor = page.getByRole('dialog', { name: 'Create CV' });
  await checkPreview(page, TAILORED_BULLET);
  assert.deepEqual((await call(page, 'documents', 'list')).items, [original]);

  await editor
    .getByRole('textbox', { name: 'Document name (required)', exact: true })
    .fill('Tailored Career Change');
  await editor.getByRole('button', { name: 'Save CV', exact: true }).click();
  await editor.waitFor({ state: 'hidden' });

  const [document, prior] = (await call(page, 'documents', 'list')).items;
  assert.notEqual(document.id, original.id);
  assert.deepEqual(prior, original);
  const { content } = await call(page, 'documents', 'cv.load', {
    id: document.id,
  });
  const baseline = await call(page, 'documents', 'cv.load', {
    id: original.id,
  });
  assert.deepEqual(content, {
    ...baseline.content,
    experience: baseline.content.experience.map((entry) =>
      entry.title === 'Retail Merchandiser'
        ? { ...entry, bullets: [TAILORED_BULLET] }
        : entry,
    ),
  });

  for (const [ext, bytes] of Object.entries(before)) {
    assert.deepEqual(
      await readFile(path.join(generated, `${original.id}.${ext}`)),
      bytes,
    );
  }
}

/** @returns {Promise<void>} */
async function checkOriginalFallback(page, launch, original) {
  await call(page, 'inference', 'settings.update', {
    patch: { providerId: null, modelId: null },
  });
  await launch.click();
  await visible(page.getByText('Select an installed model', { exact: false }));
  await page
    .getByRole('button', {
      name: 'Continue with original bullets for failures',
    })
    .click();
  await checkPreview(page, ORIGINAL_BULLET);
  await page.getByRole('button', { name: 'Back to opportunity' }).click();
  assert.deepEqual((await call(page, 'documents', 'list')).items, [original]);
}

/** @returns {Promise<void>} */
async function reviewGeneratedDraft(page) {
  const panel = page.locator('.jobs-tailoring');
  await contains(
    panel.getByRole('status'),
    '1 rewritten · 1 unchanged · 0 failed',
  );
  await panel
    .getByRole('button', { name: 'Review CV draft', exact: true })
    .click();
}

/** @returns {Promise<void>} */
export async function tailoringSmoke(harness) {
  const { page, profile } = await harness.launch({ env: JOBS_FIXTURE_ENV });
  const generated = path.join(profile, 'documents', 'generated');

  await selectModel(page);
  const opportunityId = await checkCandidateResults(
    page,
    await saveSearch(page),
  );
  await reviewAndSave(page, opportunityId);
  await seedCareerChange(page);
  const identity = await identityState(page);

  const baseline = await call(page, 'documents', 'cv.baseline');
  const original = await call(page, 'documents', 'cv.save', baseline);
  const before = {
    pdf: await readFile(path.join(generated, `${original.id}.pdf`)),
    json: await readFile(path.join(generated, `${original.id}.json`)),
  };
  const launch = page.getByRole('button', { name: 'Tailor CV', exact: true });
  await harness.step(
    'disabled model reports failures and allows original fallback',
    () => checkOriginalFallback(page, launch, original),
  );

  await harness.step(
    'review and save a draft generated by mock inference',
    async () => {
      await selectModel(page, 'mock-cv');
      await launch.click();
      await reviewGeneratedDraft(page);
      await verifyTailoredSave(page, generated, before, original);
    },
  );

  assert.deepEqual(await identityState(page), identity);
  const { item } = await call(page, 'jobDiscovery', 'opportunities.get', {
    opportunityId,
  });
  assert.equal(item.decision, 'saved');
  assert.equal(item.applicationId, null);
}
