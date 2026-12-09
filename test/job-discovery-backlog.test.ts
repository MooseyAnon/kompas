import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openStorage, type Storage } from '../src/main/core/storage';
import { DiscoveryRunsRepository } from '../src/main/modules/job-discovery/runs.repository';
import { DiscoveryRunsService } from '../src/main/modules/job-discovery/runs.service';
import { SavedSearchesRepository } from '../src/main/modules/job-discovery/saved-searches.repository';
import { SavedSearchesService } from '../src/main/modules/job-discovery/saved-searches.service';
import { OpportunitiesRepository } from '../src/main/modules/job-discovery/opportunities.repository';
import type { CandidateObservation } from '../src/main/modules/job-discovery/collection';
import {
  newJobDiscoveryConfiguration,
  discoveryRunOutput,
  discoveryRunListOutput,
  discoveryRunStatsSchema,
} from '../src/shared/contracts';

const NOW = '2026-12-08T00:00:00.000Z';

let dir: string;
let storage: Storage;
let repo: DiscoveryRunsRepository;
let searches: SavedSearchesService;

function saved(budget = 5) {
  const config = newJobDiscoveryConfiguration();
  config.name = 'Engineers';
  config.intent.targetRoles = ['Engineer'];
  config.query.maxQueries = 1;
  config.run.maxNewCandidates = budget;
  return searches.create({ config });
}

function observation(index: number): CandidateObservation {
  return {
    provider: 'linkedin',
    key: String(1000000 + index),
    discoveredUrl: `https://linkedin.com/jobs/view/${1000000 + index}`,
    collectionUrl: null,
    title: `Engineer ${index}`,
    company: 'Acme',
    location: 'London',
    postingAge: null,
  };
}

function service(indices: number[] = []) {
  const search = vi.fn(async () => ({
    providerId: 'fixture',
    results: indices.map((index, rank) => ({
      title: observation(index).title,
      url: observation(index).discoveredUrl,
      rank: rank + 1,
    })),
  }));
  const readPage = vi.fn(async (): Promise<never> => {
    throw new Error('Unexpected page read');
  });

  return {
    runs: new DiscoveryRunsService(repo, searches, () => new Date(NOW), {
      search,
      readPage,
    }),
    search,
    readPage,
  };
}

function seed(searchId: string, indices: number[]) {
  const { runs } = service();
  const run = runs.start({ savedSearchId: searchId });
  const identities = indices.map(
    (index) => repo.observe(run.id, observation(index), NOW)!,
  );
  repo.finish(run.id, 'completed', NOW);

  return { run, identities };
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-backlog-'));
  storage = openStorage(dir);
  repo = new DiscoveryRunsRepository(storage.db);
  searches = new SavedSearchesService(new SavedSearchesRepository(storage.db));
});

afterEach(() => {
  storage.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

it('collects for insufficient backlog and admits older candidates before current observations', async () => {
  const search = saved();
  const prior = seed(search.id, [0, 1, 2]);
  const history = storage.db
    .prepare('SELECT * FROM job_discovery_run_items WHERE run_id=? ORDER BY id')
    .all(prior.run.id);
  const { runs, search: broad } = service([10, 11, 12, 13, 14, 15]);
  const run = runs.start({ savedSearchId: search.id });
  const done = await runs.execute({ id: run.id });

  expect(broad).toHaveBeenCalledTimes(1);
  expect(done.stats).toMatchObject({
    eligibleBacklogAtStart: 3,
    collectedCandidates: 6,
    inspectedCandidates: 6,
    newCandidates: 5,
    admittedFromPreviousBacklog: 3,
    admittedFromNewBacklog: 2,
    broadCollectionExecuted: true,
  });
  const admitted = runs.candidates({ id: run.id });
  expect(new Set(admitted.map((candidate) => candidate.sourceKey))).toEqual(
    new Set([0, 1, 2, 10, 11].map((index) => observation(index).key)),
  );
  expect(
    storage.db
      .prepare(
        'SELECT * FROM job_discovery_run_items WHERE run_id=? ORDER BY id',
      )
      .all(prior.run.id),
  ).toEqual(history);
  expect(
    new OpportunitiesRepository(storage.db).list('all', 100).items,
  ).toHaveLength(5);
});

it('isolates saved-search membership while sharing profile-wide opportunity identity', async () => {
  const first = saved();
  const second = saved();
  const prior = seed(first.id, [0, 1, 2, 3, 4]);
  const { runs, search } = service([0, 10]);
  const run = runs.start({ savedSearchId: second.id });
  expect(repo.eligibleBacklog(run)).toEqual([]);
  expect(repo.admit(run.id, prior.identities[0].sourceId, NOW)).toBeNull();
  const done = await runs.execute({ id: run.id });

  expect(search).toHaveBeenCalledTimes(1);
  expect(done.stats).toMatchObject({
    eligibleBacklogAtStart: 0,
    admittedFromPreviousBacklog: 0,
    admittedFromNewBacklog: 2,
  });
  expect(
    runs
      .candidates({ id: run.id })
      .map((candidate) => candidate.sourceKey)
      .sort(),
  ).toEqual([observation(0).key, observation(10).key]);
  expect(
    runs
      .candidates({ id: run.id })
      .find((candidate) => candidate.sourceKey === observation(0).key)?.id,
  ).toBe(prior.identities[0].opportunityId);
  expect(
    storage.db.prepare('SELECT id FROM job_opportunities').all(),
  ).toHaveLength(6);
});

it('does not retroactively filter existing backlog titles', async () => {
  const search = saved(1);
  const prior = seed(search.id, [0]);
  storage.db
    .prepare('UPDATE job_opportunities SET title=? WHERE id=?')
    .run('Retail Assistant', prior.identities[0].opportunityId);

  const { runs, search: broad } = service();
  const run = runs.start({ savedSearchId: search.id });
  const done = await runs.execute({ id: run.id });

  expect(broad).not.toHaveBeenCalled();
  expect(done.stats.admittedFromPreviousBacklog).toBe(1);
  expect(runs.candidates({ id: run.id })[0].title).toBe('Retail Assistant');
});

it('ranks the full eligible backlog before spending the admission budget', async () => {
  const search = saved(2);
  const config = structuredClone(search.config);
  config.intent.targetRoles = ['Software Engineer'];
  config.intent.keywords = ['Python'];
  searches.update({ id: search.id, config });

  const prior = seed(search.id, [0, 1, 2, 3, 4, 5]);
  const titles = [
    'Retail Assistant',
    'Engineering Technician',
    'Python Developer',
    'Software Engineer Intern',
    'SOFTWARE ENGINEER',
    'Software Engineer',
  ];

  titles.forEach((title, index) => {
    storage.db
      .prepare('UPDATE job_opportunities SET title=? WHERE id=?')
      .run(title, prior.identities[index].opportunityId);
  });

  const { runs, search: broad } = service();
  const run = runs.start({ savedSearchId: search.id });
  const ranked = repo.eligibleBacklog(run);

  expect(ranked.map((candidate) => candidate.sourceId)).toEqual(
    [4, 5, 3, 2, 1, 0].map((index) => prior.identities[index].sourceId),
  );

  const admit = vi.spyOn(repo, 'admit');
  const done = await runs.execute({ id: run.id });

  expect(broad).not.toHaveBeenCalled();
  expect(admit.mock.calls.map(([, sourceId]) => sourceId)).toEqual(
    prior.identities.slice(4).map((identity) => identity.sourceId),
  );
  expect(done.stats).toMatchObject({
    eligibleBacklogAtStart: 6,
    newCandidates: 2,
    admittedFromPreviousBacklog: 2,
    inspectedCandidates: 0,
  });
});

it('preserves tied backlog order and admits zero scores with missing metadata', async () => {
  const search = saved(3);
  const prior = seed(search.id, [0, 1]);

  storage.db
    .prepare(`UPDATE job_opportunities
      SET title=?, company=NULL, location=NULL WHERE id=?`)
    .run('Product Designer', prior.identities[0].opportunityId);
  storage.db
    .prepare('UPDATE job_opportunities SET title=? WHERE id=?')
    .run('Retail Assistant', prior.identities[1].opportunityId);

  const { runs, search: broad } = service();
  const run = runs.start({ savedSearchId: search.id });
  const current = repo.observe(
    run.id,
    { ...observation(2), title: 'Office Assistant' },
    NOW,
  )!;
  const expected = [...prior.identities, current].map(
    (identity) => identity.sourceId,
  );

  expect(
    repo.eligibleBacklog(run).map((candidate) => candidate.sourceId),
  ).toEqual(expected);

  const admit = vi.spyOn(repo, 'admit');
  const done = await runs.execute({ id: run.id });

  expect(broad).not.toHaveBeenCalled();
  expect(admit.mock.calls.map(([, sourceId]) => sourceId)).toEqual(expected);
  expect(done.stats).toMatchObject({
    newCandidates: 3,
    admittedFromPreviousBacklog: 2,
    admittedFromNewBacklog: 1,
  });
});

it('admits a more relevant new observation before older backlog', async () => {
  const search = saved(2);
  const prior = seed(search.id, [0]);
  const broad = vi.fn(async () => ({
    providerId: 'fixture',
    results: [
      {
        title: 'Retail Assistant',
        url: observation(10).discoveredUrl,
        rank: 1,
      },
      { title: 'Engineer', url: observation(11).discoveredUrl, rank: 2 },
    ],
  }));
  const { readPage } = service();
  const runs = new DiscoveryRunsService(repo, searches, () => new Date(NOW), {
    search: broad,
    readPage,
  });
  const admit = vi.spyOn(repo, 'admit');
  const run = runs.start({ savedSearchId: search.id });
  const done = await runs.execute({ id: run.id });
  const exact = runs
    .candidates({ id: run.id })
    .find((candidate) => candidate.title === 'Engineer')!;

  expect(broad).toHaveBeenCalledOnce();
  expect(admit.mock.calls.map(([, sourceId]) => sourceId)).toEqual([
    exact.sourceId,
    prior.identities[0].sourceId,
  ]);
  expect(done.stats).toMatchObject({
    eligibleBacklogAtStart: 1,
    collectedCandidates: 2,
    newCandidates: 2,
    admittedFromPreviousBacklog: 1,
    admittedFromNewBacklog: 1,
    broadCollectionExecuted: true,
  });
});

it('recalculates backlog ranking from each run snapshot after search edits', () => {
  const search = saved(1);
  const prior = seed(search.id, [0, 1]);

  storage.db
    .prepare('UPDATE job_opportunities SET title=? WHERE id=?')
    .run('Python Developer', prior.identities[1].opportunityId);

  const { runs } = service();
  const first = runs.start({ savedSearchId: search.id });
  expect(
    repo.eligibleBacklog(first).map((candidate) => candidate.sourceId),
  ).toEqual(prior.identities.map((identity) => identity.sourceId));

  const config = structuredClone(search.config);
  config.intent.targetRoles = ['Analyst'];
  config.intent.keywords = ['Python'];
  searches.update({ id: search.id, config });

  expect(
    repo.eligibleBacklog(first).map((candidate) => candidate.sourceId),
  ).toEqual(prior.identities.map((identity) => identity.sourceId));
  repo.finish(first.id, 'completed', NOW);

  const second = runs.start({ savedSearchId: search.id });
  expect(
    repo.eligibleBacklog(second).map((candidate) => candidate.sourceId),
  ).toEqual(
    [...prior.identities].reverse().map((identity) => identity.sourceId),
  );
});

it('uses current eligibility, deduplicates aliases, and rechecks before consuming capacity', () => {
  const search = saved(2);
  const prior = seed(search.id, [0, 1, 2, 3, 4]);
  storage.db
    .prepare(`UPDATE job_discovery_run_items SET outcome='duplicate'
    WHERE run_id=?`)
    .run(prior.run.id);
  storage.db
    .prepare(`UPDATE job_opportunities SET review_decision='dismissed'
    WHERE id=?`)
    .run(prior.identities[3].opportunityId);
  storage.db
    .prepare('UPDATE job_opportunities SET resolution_attempts=2 WHERE id=?')
    .run(prior.identities[4].opportunityId);

  const { runs } = service();
  const run = runs.start({ savedSearchId: search.id });
  const alias = repo.observe(
    run.id,
    {
      ...observation(0),
      key: 'alias',
      discoveredUrl: `${observation(0).discoveredUrl}?trk=alias`,
    },
    NOW,
  )!;
  expect(alias.opportunityId).toBe(prior.identities[0].opportunityId);
  const secondAlias = repo.observe(
    run.id,
    {
      ...observation(1),
      key: 'second-alias',
      discoveredUrl: `${observation(1).discoveredUrl}?trk=alias`,
    },
    NOW,
  )!;
  const backlog = repo.eligibleBacklog(run);
  expect(backlog.map((candidate) => candidate.opportunityId)).toEqual(
    prior.identities.slice(0, 3).map((identity) => identity.opportunityId),
  );

  storage.db
    .prepare(`UPDATE job_opportunities SET review_decision='dismissed'
    WHERE id=?`)
    .run(backlog[0].opportunityId);
  expect(repo.admit(run.id, backlog[0].sourceId, NOW)).toBeNull();
  expect(repo.get(run.id)!.stats.newCandidates).toBe(0);

  expect(repo.admit(run.id, backlog[1].sourceId, NOW)).not.toBeNull();
  expect(repo.admit(run.id, backlog[1].sourceId, NOW)).toBeNull();
  expect(repo.admit(run.id, secondAlias.sourceId, NOW)).toBeNull();
  expect(repo.admit(run.id, backlog[2].sourceId, NOW)).not.toBeNull();
  expect(repo.get(run.id)!.stats.newCandidates).toBe(2);
  expect(repo.get(run.id)!.stats.inspectedCandidates).toBe(2);
});

it('retains cancelled and interrupted observations and respects remaining attempt ceilings', async () => {
  const search = saved(2);
  const { runs } = service();
  const first = runs.start({ savedSearchId: search.id });
  const identities = [0, 1, 2].map(
    (index) => repo.observe(first.id, observation(index), NOW)!,
  );
  expect(repo.admit(first.id, identities[0].sourceId, NOW)).not.toBeNull();
  expect(repo.claimResolution(first.id, identities[0].sourceId)).not.toBeNull();
  runs.cancel({ id: first.id });
  expect(repo.get(first.id)!.stats.remainingEligibleBacklog).toBe(3);

  const second = runs.start({ savedSearchId: search.id });
  expect(repo.admit(second.id, identities[0].sourceId, NOW)).not.toBeNull();
  expect(
    repo.claimResolution(second.id, identities[0].sourceId),
  ).not.toBeNull();
  storage.close();
  storage = openStorage(dir);
  repo = new DiscoveryRunsRepository(storage.db);
  searches = new SavedSearchesService(new SavedSearchesRepository(storage.db));
  expect(repo.get(second.id)).toMatchObject({
    status: 'interrupted',
    stats: { remainingEligibleBacklog: 2 },
  });

  const resumed = service();
  const third = resumed.runs.start({ savedSearchId: search.id });
  await resumed.runs.execute({ id: third.id });
  expect(resumed.search).not.toHaveBeenCalled();
  expect(
    resumed.runs.candidates({ id: third.id }).map((candidate) => candidate.id),
  ).toEqual(
    expect.arrayContaining(
      identities.slice(1).map((identity) => identity.opportunityId),
    ),
  );
});

it('continues admission after a retrieved candidate becomes ineligible', async () => {
  const search = saved(2);
  const prior = seed(search.id, [0, 1, 2]);
  const { runs, search: broad } = service();
  const admit = repo.admit.bind(repo);
  vi.spyOn(repo, 'admit').mockImplementation((runId, sourceId, at) => {
    if (sourceId === prior.identities[0].sourceId) {
      storage.db
        .prepare(`UPDATE job_opportunities SET review_decision='dismissed'
        WHERE id=?`)
        .run(prior.identities[0].opportunityId);
    }

    return admit(runId, sourceId, at);
  });

  const run = runs.start({ savedSearchId: search.id });
  const done = await runs.execute({ id: run.id });
  expect(broad).not.toHaveBeenCalled();
  expect(done.stats.newCandidates).toBe(2);
  expect(
    runs
      .candidates({ id: run.id })
      .map((candidate) => candidate.id)
      .sort(),
  ).toEqual(
    prior.identities
      .slice(1)
      .map((identity) => identity.opportunityId)
      .sort(),
  );
});

it('retains membership on saved-search edits and detaches it on deletion', async () => {
  const search = saved(2);
  const prior = seed(search.id, [0, 1]);
  const config = structuredClone(search.config);
  config.intent.targetRoles = ['Manager'];
  searches.update({ id: search.id, config });

  const edited = service();
  const run = edited.runs.start({ savedSearchId: search.id });
  await edited.runs.execute({ id: run.id });
  expect(edited.search).not.toHaveBeenCalled();
  expect(edited.runs.candidates({ id: run.id })).toHaveLength(2);

  storage.db
    .prepare('DELETE FROM job_saved_searches WHERE id=?')
    .run(search.id);
  expect(repo.get(prior.run.id)!.savedSearchId).toBeNull();
  expect(repo.get(run.id)!.savedSearchId).toBeNull();
  const replacement = saved(2);
  const fresh = service();
  const freshRun = fresh.runs.start({ savedSearchId: replacement.id });
  await fresh.runs.execute({ id: freshRun.id });
  expect(fresh.search).toHaveBeenCalledTimes(1);
  expect(fresh.runs.candidates({ id: freshRun.id })).toEqual([]);
  expect(
    storage.db.prepare('SELECT id FROM job_opportunities').all(),
  ).toHaveLength(2);
});

it('fences expired admissions and keeps historical statistics readable', () => {
  const search = saved();
  seed(search.id, [0]);
  const { runs } = service();
  const run = runs.start({ savedSearchId: search.id });
  const candidate = repo.eligibleBacklog(run)[0];
  const deadline = new Date(
    Date.parse(NOW) + run.configSnapshot.run.deadlineMs,
  ).toISOString();
  expect(repo.admit(run.id, candidate.sourceId, deadline)).toBeNull();
  expect(repo.get(run.id)!.stats.newCandidates).toBe(0);

  const oldStats = {
    queriesPlanned: 1,
    collectionPagesRead: 0,
    inspectedCandidates: 0,
    newCandidates: 0,
    targetedSearches: 0,
    targetedPagesRead: 0,
    extractions: 0,
    transientRetries: 0,
  };
  expect(discoveryRunStatsSchema.parse(oldStats)).toMatchObject({
    ...oldStats,
    eligibleBacklogAtStart: 0,
    broadCollectionExecuted: false,
    remainingEligibleBacklog: 0,
  });
});

it('preserves historical measurement availability through detail and list contracts', () => {
  const { runs } = service();
  const run = runs.start({ savedSearchId: saved().id });

  expect(run.backlogStatsAvailable).toBe(true);
  expect(run.stats.eligibleBacklogAtStart).toBe(0);

  const historicalStats = {
    queriesPlanned: 1,
    collectionPagesRead: 2,
    inspectedCandidates: 8,
    newCandidates: 3,
    targetedSearches: 0,
    targetedPagesRead: 0,
    extractions: 1,
    transientRetries: 0,
  };
  const storedStats = JSON.stringify(historicalStats);

  storage.db
    .prepare(`UPDATE job_discovery_runs
      SET stats_json=?, status='completed', finished_at=? WHERE id=?`)
    .run(storedStats, NOW, run.id);

  const detail = discoveryRunOutput.parse({ item: repo.get(run.id) }).item;
  const summary = discoveryRunListOutput.parse(repo.list(50)).items[0];

  for (const result of [detail, summary]) {
    expect(result.backlogStatsAvailable).toBe(false);
    expect(result.stats).toMatchObject(historicalStats);
    expect(result.stats.eligibleBacklogAtStart).toBe(0);
  }

  expect(
    storage.db
      .prepare('SELECT stats_json FROM job_discovery_runs WHERE id=?')
      .get(run.id),
  ).toEqual({ stats_json: storedStats });
});
