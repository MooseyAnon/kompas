import assert from 'node:assert/strict';
import path from 'node:path';
import {
  call,
  checkViewports,
  contains,
  openDestination,
  selectModel,
  visible,
  waitFor,
} from './harness.mjs';
import { writePdf } from './fixtures.mjs';

async function editProfile(page, name) {
  await page.getByRole('button', { name: 'Edit details', exact: true }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill(name);
  await page.getByRole('button', { name: 'Save details', exact: true }).click();
  await page
    .getByRole('heading', { name: 'Edit professional details' })
    .waitFor({ state: 'hidden' });
  assert.equal(
    (await call(page, 'identity', 'profile.get')).profile.displayName,
    name,
  );
}

async function addTargets(page, roles) {
  for (const role of roles) {
    await page.getByRole('button', { name: 'Add target', exact: true }).click();
    await page
      .getByRole('textbox', { name: 'Target role', exact: true })
      .fill(role);
    await page
      .getByRole('button', { name: 'Save target', exact: true })
      .click();
    await page
      .getByRole('heading', { name: 'Add target role', exact: true })
      .waitFor({ state: 'hidden' });
    const { items } = await call(page, 'identity', 'targets.list');
    assert.ok(
      items.some((item) => item.roleTitle === role),
      'User-entered target was not saved',
    );
  }
}

async function assertIdentity(page, name, roles) {
  const { profile } = await call(page, 'identity', 'profile.get');
  const { items } = await call(page, 'identity', 'targets.list');
  assert.equal(profile.displayName, name);
  assert.deepEqual(
    items.map((item) => item.roleTitle).sort(),
    [...roles].sort(),
  );
}

export async function profileSmoke(harness) {
  let session = await harness.launch();
  const roles = ['Researcher', 'Designer'];

  await harness.step(
    'edit profile and career targets through the UI',
    async () => {
      const { page } = session;
      await openDestination(page, 'profile');
      await editProfile(page, 'Profile smoke');
      await page.getByRole('tab', { name: 'Targets', exact: true }).click();
      await addTargets(page, roles);
      await checkViewports(
        page,
        page.getByRole('button', { name: 'Add target', exact: true }),
      );
    },
  );

  await harness.step(
    'keyboard navigation and saved identity survive relaunch',
    async () => {
      await session.page
        .getByRole('tab', { name: 'Education', exact: true })
        .click();
      await session.page.keyboard.press('ArrowRight');
      assert.equal(
        await session.page
          .getByRole('tab', { name: 'Skills', exact: true })
          .getAttribute('aria-selected'),
        'true',
      );
      const { profile } = session;
      await harness.stop(session);
      session = await harness.launch({ profile });
      await assertIdentity(session.page, 'Profile smoke', roles);
      await openDestination(session.page, 'profile');
      await contains(
        session.page.getByTestId('profile-view-overview'),
        'Profile smoke',
      );
    },
  );

  await harness.step(
    'review and explicitly confirm an imported CV through Documents',
    async () => {
      const { profile } = session;
      await harness.stop(session);
      const pickFile = await writePdf(
        harness.temporaryDirectory('profile-cv'),
        ['Automated daily report checks.'],
      );
      session = await harness.launch({ profile, pickFile });
      await reviewCv(session.page);
      await assertIdentity(session.page, 'UI-reviewed CV Tester', roles);
    },
  );

  await harness.step(
    'retry, review and manage STAR stories through Profile',
    async () => {
      await reviewStories(session.page);
    },
  );

  await harness.step(
    'confirmed and manual stories survive relaunch',
    async () => {
      const { profile } = session;
      await harness.stop(session);
      session = await harness.launch({ profile });
      await checkStoriesAfterRelaunch(session.page);
    },
  );
}

async function checkStoriesAfterRelaunch(page) {
  await openDestination(page, 'profile');
  await page.getByRole('tab', { name: 'STAR stories' }).click();
  await visible(page.getByText('Reviewed report checks', { exact: true }));
  const manualStory = page.getByText('Manual example', { exact: true });
  await manualStory.click();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Delete story', exact: true }).click();
  await manualStory.waitFor({ state: 'hidden' });
}

async function reviewCv(page) {
  await selectModel(page, 'mock-cv');
  await openDestination(page, 'profile');
  await page.getByRole('tab', { name: 'Documents', exact: true }).click();
  await confirmCv(page, 'Profile smoke', async () => {
    const decision = page.getByRole('combobox', {
      name: 'CV entry 1 decision',
    });
    await decision.selectOption('add');
    await page
      .getByRole('textbox', { name: /^description/ })
      .fill(
        'Automated daily report checks. Built a script that flagged missing entries. Reduced review time by 20%.',
      );
    // The reviewed draft is ready; applying must work without a model.
    await call(page, 'inference', 'settings.update', {
      patch: { providerId: null, modelId: null },
    });
  });
}

async function confirmCv(page, originalName, beforeApply = async () => {}) {
  await page.getByRole('button', { name: 'Choose file', exact: true }).click();
  const proposal = page.getByRole('textbox', {
    name: 'Proposed displayName',
    exact: true,
  });
  await visible(proposal);
  assert.equal(
    (await call(page, 'identity', 'profile.get')).profile.displayName,
    originalName,
  );
  await proposal.fill('UI-reviewed CV Tester');
  await page.getByRole('checkbox', { name: /^Confirm displayName/ }).check();
  await beforeApply();
  await page
    .getByRole('button', {
      name: 'Confirm selected profile, experience and skills',
      exact: true,
    })
    .click();
  await waitFor(
    () => call(page, 'identity', 'profile.get'),
    (value) => value.profile.displayName === 'UI-reviewed CV Tester',
    'reviewed CV fields saved',
  );
}

async function reviewStories(page) {
  await page.getByRole('button', { name: 'View extracted stories' }).click();
  const panel = page.getByTestId('profile-view-stories');
  await contains(panel, 'Filtered by CV:');
  await contains(
    panel,
    'Select an installed model in Local AI settings, then retry',
  );
  const liveModel = process.env.CW_STORY_MODEL;
  if (liveModel) {
    await call(page, 'inference', 'settings.update', {
      patch: {
        providerId: 'ollama',
        modelId: liveModel,
        generationTimeoutMs: 120000,
      },
    });
  } else {
    await selectModel(page, 'mock-cv');
  }
  await page.getByRole('button', { name: 'Retry extraction' }).click();
  const extracted = await waitFor(
    () => call(page, 'identity', 'stories.list'),
    ({ extractions }) =>
      extractions.length === 1 &&
      !['pending', 'extracting'].includes(extractions[0].status),
    'story retry settled',
    { timeout: liveModel ? 130000 : 20000 },
  );
  assert.equal(extracted.extractions[0].status, 'completed');
  assert.equal(extracted.items.length, 1);
  const [proposal] = extracted.items;
  assert.equal(proposal.verificationStatus, 'unconfirmed');
  await page.getByText('Unconfirmed proposal', { exact: true }).click();
  await contains(panel, 'Excerpts from the saved experience');
  if (liveModel && process.env.CW_SMOKE_ARTIFACT_DIR) {
    await panel.screenshot({
      path: path.join(process.env.CW_SMOKE_ARTIFACT_DIR, 'live-story.png'),
    });
  }
  if (liveModel) checkLiveStory(proposal);
  await page.getByRole('button', { name: 'Edit story', exact: true }).click();
  await page
    .getByRole('textbox', { name: 'Title', exact: true })
    .fill('Reviewed report checks');
  await page.getByRole('button', { name: 'Save story', exact: true }).click();
  await visible(page.getByText('Reviewed report checks', { exact: true }));
  await visible(page.getByText('Unconfirmed proposal', { exact: true }));
  await page
    .getByRole('button', { name: 'Confirm story', exact: true })
    .click();
  await visible(page.getByText('Confirmed', { exact: true }));

  await addManualStoryAndCheckFilter(page, proposal.experienceId);
}

function checkLiveStory(proposal) {
  assert.equal(proposal.provenance.providerId, 'ollama');
  assert.ok(
    proposal.situation === null && proposal.task === null,
    'Expected unreported STAR fields to be null',
  );
  assert.ok(
    /automat|script/i.test(proposal.action ?? ''),
    'Expected the stated automation action',
  );
  assert.ok(/20%/.test(proposal.result ?? ''), 'Expected the stated outcome');
}

async function addManualStoryAndCheckFilter(page, experienceId) {
  await page.getByRole('button', { name: 'Clear source filter' }).click();
  await page.getByRole('button', { name: 'Add story', exact: true }).click();
  await page
    .getByRole('combobox', { name: 'Experience', exact: true })
    .selectOption(experienceId);
  await page
    .getByRole('textbox', { name: 'Title', exact: true })
    .fill('Manual example');
  await page
    .getByRole('textbox', { name: 'Task', exact: true })
    .fill('Review reports');
  await page.getByRole('button', { name: 'Save story', exact: true }).click();
  await visible(page.getByText('Manual example', { exact: true }));
  await page.getByRole('tab', { name: 'Documents', exact: true }).click();
  await page.getByRole('button', { name: 'View extracted stories' }).click();
  await visible(page.getByText('Reviewed report checks', { exact: true }));
  assert.equal(
    await page.getByText('Manual example', { exact: true }).count(),
    0,
  );
}

async function beginOnboarding(page, route) {
  await visible(page.getByTestId('onboarding'));
  assert.equal(
    (await call(page, 'system', 'onboarding.status.get')).completed,
    false,
  );
  await page.getByRole('button', { name: 'Get started', exact: true }).click();
  await visible(
    page.getByRole('heading', { name: 'Workspace readiness', exact: true }),
  );
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', { name: route, exact: true }).click();
}

async function checkInitialReadiness(page) {
  await visible(
    page.getByRole('heading', {
      name: 'Your next chapter starts here',
      exact: true,
    }),
  );
  await checkViewports(
    page,
    page.getByRole('button', { name: 'Get started', exact: true }),
  );
  await page.getByRole('button', { name: 'Get started', exact: true }).click();
  await visible(
    page.getByRole('heading', { name: 'Workspace readiness', exact: true }),
  );
  await checkViewports(
    page,
    page.getByRole('button', { name: 'Configure local AI', exact: true }),
  );
  await page
    .getByRole('button', { name: 'Configure local AI', exact: true })
    .click();
  await visible(page.getByTestId('settings-view-local-ai'));
  await page
    .getByRole('button', { name: 'Back to setup', exact: true })
    .click();
  await visible(
    page.getByRole('heading', { name: 'Workspace readiness', exact: true }),
  );
}

async function enterWithoutModel(page) {
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await contains(page.getByRole('status'), 'CV parsing requires');
  assert.equal(
    await page
      .getByRole('button', { name: 'Import a CV', exact: true })
      .isEnabled(),
    false,
  );
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await beginOnboarding(page, 'Enter manually');
  await editProfile(page, 'Onboarding fixture');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await addTargets(page, ['Analyst', 'Writer']);
}

async function configureCvFixture(page) {
  await page.getByRole('button', { name: 'Get started', exact: true }).click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page
    .getByRole('button', { name: 'Configure local AI', exact: true })
    .click();
  await visible(page.getByTestId('settings-view-local-ai'));
  // Use the IPC fixture so this smoke never needs installed Ollama models.
  await selectModel(page, 'mock-cv');
  await page
    .getByRole('button', { name: 'Back to setup', exact: true })
    .click();
  await contains(page.getByRole('status'), 'ready for CV parsing');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  const modelCard = page
    .getByRole('heading', { name: 'Local model', exact: true })
    .locator('..');
  await contains(modelCard, 'Ready');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
}

export async function onboardingSmoke(harness) {
  let session = await harness.launch({ onboarding: true });

  await harness.step(
    'welcome precedes model setup and Settings returns to readiness',
    () => checkInitialReadiness(session.page),
  );

  await harness.step(
    'missing model blocks CV but permits manual identity entry',
    () => enterWithoutModel(session.page),
  );

  await harness.step(
    'unfinished setup retains edits and explicit skip persists',
    async () => {
      const { profile } = session;
      await harness.stop(session);
      session = await harness.launch({ profile, onboarding: true });
      await visible(session.page.getByTestId('onboarding'));
      await assertIdentity(session.page, 'Onboarding fixture', [
        'Analyst',
        'Writer',
      ]);
      assert.equal(
        (await call(session.page, 'system', 'onboarding.status.get')).completed,
        false,
      );
      await session.page
        .getByRole('button', { name: 'Skip onboarding', exact: true })
        .click();
      await visible(session.page.getByTestId('page-home'));
      await harness.stop(session);
      session = await harness.launch({ profile, onboarding: true });
      await visible(session.page.getByTestId('page-home'));
      assert.equal(
        (await call(session.page, 'system', 'onboarding.status.get')).completed,
        true,
      );
    },
  );

  await harness.step(
    'configured model parses a CV and only confirmed facts reach the workspace',
    async () => {
      const pickFile = await writePdf(
        harness.temporaryDirectory('onboarding-cv'),
      );
      session = await harness.launch({ onboarding: true, pickFile });
      const { page } = session;
      await configureCvFixture(page);
      await beginOnboarding(page, 'Import a CV');
      await visible(page.getByTestId('profile-view-documents'));
      await confirmCv(page, '');
      await page.getByRole('button', { name: 'Continue', exact: true }).click();
      await visible(page.getByTestId('profile-view-targets'));
      await page
        .getByRole('button', { name: 'Skip for now', exact: true })
        .click();
      await visible(
        page.getByRole('heading', {
          name: 'Enter your workspace',
          exact: true,
        }),
      );
      await page
        .getByRole('button', { name: 'Open my workspace', exact: true })
        .click();
      await visible(page.getByTestId('page-home'));
      assert.equal(
        (await call(page, 'system', 'onboarding.status.get')).completed,
        true,
      );
      await assertIdentity(page, 'UI-reviewed CV Tester', []);
    },
  );
}
