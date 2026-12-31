import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { call, request, waitFor, waitForAppState } from './harness.mjs';

const CONFIRMATION = 'DELETE ALL APPLICATION DATA';
const RESET_START_TIMEOUT_MS = 30000;

/** @template T @param {Promise<T>} promise @returns {Promise<T>} */
function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
      timer.unref();
    }),
  ]).finally(() => clearTimeout(timer));
}

/** The busy guard lives in main.ts, so only the packaged app exercises its hookup. */
async function checkResetGuards(page, externalDirectory) {
  const invalid = await request(page, 'storage', 'reset.start', {
    confirmation: CONFIRMATION,
    path: externalDirectory,
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.error.code, 'INVALID_INPUT');
  const capture = await call(page, 'audio', 'capture.begin');
  const busy = await request(page, 'storage', 'reset.start', {
    confirmation: CONFIRMATION,
  });
  assert.equal(busy.ok, false);
  assert.equal(busy.error.code, 'CONFLICT');
  await call(page, 'audio', 'capture.cancel', {
    captureId: capture.captureId,
    token: capture.token,
  });
}

function readPort(profile) {
  return Number.parseInt(
    fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8'),
    10,
  );
}

async function waitForReplacement(profile, oldPort) {
  return waitFor(
    async () => {
      try {
        const port = readPort(profile);

        if (!Number.isInteger(port) || port === oldPort) return null;

        const response = await fetch(`http://127.0.0.1:${port}/json`, {
          signal: AbortSignal.timeout(1000),
        });
        const targets = await response.json();

        return targets.some((target) => target.type === 'page') ? port : null;
      } catch {
        return null;
      }
    },
    Boolean,
    'automatic packaged relaunch after reset',
    { timeout: 30000 },
  );
}

async function waitForExit(child) {
  await Promise.race([
    once(child, 'exit'),
    new Promise((_, reject) => {
      const timer = setTimeout(
        () => reject(new Error('Reset did not quit the original app')),
        20000,
      );
      timer.unref();
    }),
  ]);
}

/** Destructive, so it runs last on its own profile. */
export async function resetSmoke(harness) {
  const session = await harness.launch();
  const external = harness.temporaryDirectory('external');
  const sentinel = path.join(external, 'original');
  fs.writeFileSync(sentinel, 'keep external original');
  const managed = path.join(
    session.profile,
    'documents',
    'originals',
    'test-owned',
  );
  fs.writeFileSync(managed, 'owned');
  await call(session.page, 'identity', 'profile.update', {
    patch: { displayName: 'Before reset' },
  });
  await checkResetGuards(session.page, external);
  assert.equal(
    (await call(session.page, 'identity', 'profile.get')).profile.displayName,
    'Before reset',
  );

  const oldPort = readPort(session.profile);
  const exited = waitForExit(session.child);
  assert.deepEqual(
    await withTimeout(
      call(session.page, 'storage', 'reset.start', {
        confirmation: CONFIRMATION,
      }),
      RESET_START_TIMEOUT_MS,
      'storage.reset.start did not return; check for a blocking macOS keychain prompt',
    ),
    { restarting: true },
  );
  await exited;
  const port = await waitForReplacement(session.profile, oldPort);
  const fresh = await harness.attach(session.profile, port);
  await waitForAppState(fresh.page, 'incomplete');
  assert.deepEqual(await call(fresh.page, 'system', 'onboarding.status.get'), {
    completed: false,
  });
  assert.equal(
    (await call(fresh.page, 'identity', 'profile.get')).profile.displayName,
    '',
  );
  assert.equal((await call(fresh.page, 'documents', 'list')).items.length, 0);
  assert.equal(fs.existsSync(managed), false);
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'keep external original');
  const usage = await call(fresh.page, 'storage', 'usage.get');
  assert.equal(usage.partial, false);
  assert.equal(
    usage.categories.find((item) => item.category === 'documents').bytes,
    0,
  );
}
