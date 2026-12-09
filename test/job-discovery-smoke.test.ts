import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { createAppDispatcher } from '../src/main/core/registry';
import { openStorage, type Storage } from '../src/main/core/storage';
import { createDiscoveryDependencies } from '../src/main/discovery-dependencies';
import type { Dispatcher } from '../src/main/ipc/dispatcher';
import { DiscoveryRunsRepository } from '../src/main/modules/job-discovery/runs.repository';
import { DiscoveryRunsService } from '../src/main/modules/job-discovery/runs.service';
import { SavedSearchesRepository } from '../src/main/modules/job-discovery/saved-searches.repository';
import { SavedSearchesService } from '../src/main/modules/job-discovery/saved-searches.service';
import { AdapterRegistry } from '../src/main/modules/web/adapter-registry';
import { WebService } from '../src/main/modules/web/web.service';
import { newJobDiscoveryConfiguration } from '../src/shared/contracts';

let directory: string;
let storage: Storage;
let dispatcher: Dispatcher;
let runId: string;

function send(action: string) {
  return dispatcher.dispatch({
    requestId: crypto.randomUUID(),
    module: 'jobDiscovery',
    version: 1,
    action,
    payload: { id: runId },
  });
}

afterEach(async () => {
  if (dispatcher && runId) {
    await send('runs.cancel');

    await vi.waitFor(async () => {
      expect(await send('runs.workflow.state.get')).toMatchObject({
        ok: true,
        data: { state: { workActive: false } },
      });
    });
  }

  vi.unstubAllGlobals();
  storage?.close();

  if (directory) fs.rmSync(directory, { recursive: true, force: true });
});

it('keeps smoke discovery offline and cancellable after a model failure', async () => {
  const fetch = vi.fn().mockRejectedValue(new Error('Unexpected live request'));
  vi.stubGlobal('fetch', fetch);

  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-discovery-smoke-'));
  storage = openStorage(directory);

  const searches = new SavedSearchesService(
    new SavedSearchesRepository(storage.db),
  );
  const config = newJobDiscoveryConfiguration();
  config.name = 'Packaged discovery regression';
  config.intent.targetRoles = ['Software Intern', 'Data Analyst'];
  config.query.maxQueries = 2;
  config.sources.collectionProviders = ['linkedin'];
  config.run.maxNewCandidates = 2;
  config.run.maxCollectionPages = 1;
  config.run.maxTargetedSearchesPerCandidate = 1;
  config.run.maxPagesPerTargetedSearch = 1;
  config.run.maxConcurrentWebOperations = 2;

  const saved = searches.create({ config });
  const runs = new DiscoveryRunsService(
    new DiscoveryRunsRepository(storage.db),
    searches,
  );
  runId = runs.start({ savedSearchId: saved.id }).id;

  dispatcher = createAppDispatcher({
    getAppVersion: () => 'test',
    isStorageReady: () => true,
    storage,
    jobDiscovery: createDiscoveryDependencies(
      new WebService({ registry: new AdapterRegistry([]) }),
      { CAREER_SMOKE: '1', CW_DISCOVERY_FIXTURE: '1' },
    ),
  });

  expect(await send('runs.workflow.execute')).toMatchObject({
    ok: true,
    data: { accepted: true },
  });

  await vi.waitFor(async () => {
    expect(await send('runs.workflow.state.get')).toMatchObject({
      ok: true,
      data: {
        state: {
          status: 'running',
          workActive: true,
          counts: { verified: 1 },
          candidates: [
            {
              resolution: { status: 'succeeded' },
              extraction: { status: 'failed', reason: 'MODEL_UNAVAILABLE' },
            },
          ],
        },
      },
    });
  });

  expect(await send('runs.candidates')).toMatchObject({
    ok: true,
    data: {
      items: [
        { canonicalUrl: 'https://boards.greenhouse.io/acme/jobs/3456789' },
      ],
    },
  });

  expect(fetch).not.toHaveBeenCalled();

  expect(await send('runs.cancel')).toMatchObject({
    ok: true,
    data: { item: { status: 'cancelled' } },
  });
});
