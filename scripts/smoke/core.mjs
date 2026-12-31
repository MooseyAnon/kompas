import assert from 'node:assert/strict';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { call, request, selectModel, waitFor } from './harness.mjs';
import { writeDocx, writePdf } from './fixtures.mjs';
import { cvPrintSmoke } from './cv.mjs';
import { migrationSmoke } from './migration.mjs';
import { audioSmoke } from './media.mjs';
import { resetSmoke } from './reset.mjs';
import { webSmoke } from './web.mjs';

/** Detailed rejection codes live in dispatcher.test.ts; this proves the packaged wiring. */
async function checkRendererBoundary(page) {
  const ping = await call(page, 'system', 'ping');
  assert.equal(ping.storageReady, true);
  const exposed = await page.evaluate(() =>
    ['require', 'process', 'ipcRenderer'].filter((name) => name in window),
  );
  assert.deepEqual(exposed, [], 'Renderer exposed privileged globals');
  const malformed = await request(page, 'identity', 'profile.update', {
    patch: { displayName: 42 },
  });
  assert.equal(malformed.ok, false, 'Malformed request was accepted');
  assert.equal(malformed.error.code, 'INVALID_INPUT');
}

async function checkWorker(page) {
  const status = await waitFor(
    () => call(page, 'inference', 'status.get'),
    (value) => value.worker.state === 'ready',
    'inference worker ready',
    { summarize: (value) => ({ state: value.worker.state }) },
  );
  assert.equal(status.worker.protocolVersion, 1);

  const generated = await call(page, 'inference', '__dev.selfTest');
  assert.equal(generated.status, 'completed');
  assert.equal(generated.output, 'echo:ping');

  const recovery = await call(page, 'inference', '__dev.crashRecover');
  assert.equal(recovery.crashedCode, 'RETRIES_EXHAUSTED');
  assert.equal(recovery.crashedLastCode, 'WORKER_EXITED');
  assert.equal(recovery.recoveredStatus, 'completed');
  assert.equal(recovery.workerStateAfter, 'ready');

  const tools = await call(page, 'inference', '__dev.toolSelfTest');
  assert.equal(tools.status, 'completed');
  assert.equal(tools.output, 'sum=5');
  assert.equal(tools.toolResults, 1);
  assert.equal(tools.deniedOutput, 'tool-denied');
}

async function importDraft(page) {
  const imported = await call(page, 'documents', 'import', { category: 'cv' });
  assert.equal(imported.cancelled, false);
  const document = imported.item;
  assert.ok(document.sizeBytes > 0);
  assert.equal('relativePath' in document || 'path' in document, false);
  await selectModel(page, 'mock-cv');
  const started = await call(page, 'cvImports', 'start', {
    documentId: document.id,
  });
  const { item } = await waitFor(
    () => call(page, 'cvImports', 'get', { importId: started.item.id }),
    (value) => value.item.status !== 'processing',
    'CV extraction completes',
    {
      summarize: (value) => ({
        status: value.item.status,
        errorCode: value.item.diagnostics.errorCode,
      }),
    },
  );
  assert.ok(
    item.status === 'ready' || item.status === 'partial',
    'CV extraction did not produce a reviewable draft',
  );
  assert.ok(item.draft?.modelProvenance, 'Model provenance missing');
  assert.equal(item.draft.profile.displayName.value, 'Smoke Tester');
  assert.equal(item.appliedStatus, 'not_applied');

  return { document, draft: item };
}

export async function coreSmoke(harness) {
  const directory = harness.temporaryDirectory('documents');
  const exportFile = path.join(
    harness.temporaryDirectory('cv-export'),
    'cv.pdf',
  );
  const env = { CAREER_SMOKE_CV_EXPORT: exportFile };
  let session = await harness.launch({
    pickFile: await writePdf(directory),
    env,
  });
  let pdfDraft;

  await harness.step('sandbox boundary and validated IPC', () =>
    checkRendererBoundary(session.page),
  );
  await harness.step(
    'real worker readiness, crash recovery and tool authorization',
    () => checkWorker(session.page),
  );
  await harness.step('packaged PDF parser produces a draft', async () => {
    pdfDraft = (await importDraft(session.page)).draft;
  });
  await harness.step(
    'draft survives relaunch; packaged DOCX parser produces a draft',
    async () => {
      const { profile } = session;
      await harness.stop(session);
      session = await harness.launch({
        profile,
        pickFile: await writeDocx(directory),
        env,
      });
      const { item } = await call(session.page, 'cvImports', 'get', {
        importId: pdfDraft.id,
      });
      assert.ok(
        isDeepStrictEqual(item.draft, pdfDraft.draft),
        'Review draft changed across restart',
      );
      await importDraft(session.page);
    },
  );
  await harness.step('Chromium prints and exports a generated CV', () =>
    cvPrintSmoke(session, exportFile),
  );
  await harness.step(
    'real packaged audio capture, playback and durable transcription',
    async () => {
      session = await audioSmoke(harness, session);
    },
  );
  await harness.step(
    'installed browser reads static and JS-rendered fixtures through IPC',
    () => webSmoke(harness),
  );
  await harness.step(
    'populated older database upgrades without data loss',
    () => migrationSmoke(harness),
  );
  await harness.step(
    'reset refuses while busy, then relaunches into an empty workspace',
    () => resetSmoke(harness),
  );
}
