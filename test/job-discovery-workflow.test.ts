import fs from 'node:fs';
import { observeAndAdmit } from './discovery-fixtures';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { openStorage, type Storage } from '../src/main/core/storage';
import { DiscoveryRunsRepository } from '../src/main/modules/job-discovery/runs.repository';
import { DiscoveryRunsService } from '../src/main/modules/job-discovery/runs.service';
import { SavedSearchesService } from '../src/main/modules/job-discovery/saved-searches.service';
import { SavedSearchesRepository } from '../src/main/modules/job-discovery/saved-searches.repository';
import { createJobDiscoveryModule } from '../src/main/modules/job-discovery/job-discovery.module';
import { createAppDispatcher } from '../src/main/core/registry';
import type { WebService } from '../src/main/modules/web/web.service';
import { WebError } from '../src/main/modules/web/web.error';
import {
  JD_EXTRACTION_PASS_COUNT,
  type JdInference,
} from '../src/main/modules/job-discovery/jd-extraction';
import {
  newJobDiscoveryConfiguration,
  type GenerationResult,
  type PageReadResult,
  type WebSearchOutput,
} from '../src/shared/contracts';

// These browser-path regressions never contact public ATS endpoints.
vi.mock(
  '../src/main/modules/job-discovery/ats-transport',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../src/main/modules/job-discovery/ats-transport')
      >();
    return {
      ...actual,
      createAtsTransport: () => async () => {
        throw new actual.AtsRetrievalError('ATS_OFFLINE_FIXTURE_MISS');
      },
    };
  },
);

const listing = 'https://uk.linkedin.com/jobs/view/software-intern-1234567';
const collection = 'https://uk.linkedin.com/jobs/search/';
const canonical = 'https://boards.greenhouse.io/acme/jobs/3456789';
const description =
  'Acme seeks a Software Intern in London. Responsibilities include developing software, testing TypeScript applications and collaborating with colleagues. Requirements include TypeScript and clear communication with the engineering team.';
const jobPage: PageReadResult = {
  requestedUrl: canonical,
  url: canonical,
  title: 'Software Intern - Acme',
  status: 200,
  html: `<main><h1>Software Intern - Acme</h1><p>${description}</p></main>`,
  text: description,
  providerId: 'fake',
  browserId: 'fake',
  truncated: { html: false, text: false },
};
const collectionPage: PageReadResult = {
  ...jobPage,
  requestedUrl: collection,
  url: collection,
  title: 'Jobs',
  text: '',
  html: '',
  structured: {
    schemaVersion: 1,
    url: collection,
    title: 'Jobs',
    scripts: [],
    stylesheets: [],
    truncated: false,
    content: {
      blocks: [
        {
          type: 'list',
          ordered: false,
          items: [
            {
              text: 'Software Intern Acme London 1 day ago',
              links: [
                { text: 'Software Intern', href: listing },
                { text: 'Acme', href: 'https://www.linkedin.com/company/acme' },
              ],
            },
          ],
        },
      ],
    },
  },
};
const hit = (url: string) => ({ title: 'Software Intern', url, rank: 1 });
const result = (url?: string): WebSearchOutput => ({
  providerId: 'fake',
  results: url ? [hit(url)] : [],
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

let storage: Storage;
let dir: string;
afterEach(() => {
  vi.useRealTimers();
  storage?.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

function setup(
  web: {
    search: (
      query: string,
      options?: { signal?: AbortSignal },
    ) => Promise<WebSearchOutput>;
    readPage: (
      url: string,
      options?: { signal?: AbortSignal },
    ) => Promise<PageReadResult>;
  },
  inference?: JdInference,
  configure: (
    config: ReturnType<typeof newJobDiscoveryConfiguration>,
  ) => void = () => {},
  clock?: () => Date,
) {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-workflow-'));
  storage = openStorage(dir);
  const repo = new DiscoveryRunsRepository(storage.db);
  const searches = new SavedSearchesService(
    new SavedSearchesRepository(storage.db),
  );
  const config = newJobDiscoveryConfiguration();
  config.name = 'Internships';
  config.intent.targetRoles = [
    'Software Intern',
    'Developer Intern',
    'Data Intern',
  ];
  configure(config);
  const saved = searches.create({ config });
  const service = new DiscoveryRunsService(
    repo,
    searches,
    clock,
    web,
    undefined,
    inference,
    {
      listConfirmedSkills: () => [],
      getProfile: () => ({ location: 'London' }),
    },
  );
  const run = service.start({ savedSearchId: saved.id });
  return { service, repo, saved, run };
}

function model() {
  const generate = vi.fn(
    async () =>
      ({
        requestId: crypto.randomUUID(),
        providerId: 'ollama',
        modelId: 'local',
        status: 'completed',
        toolCalls: [],
        usage: null,
        output: {
          schemaVersion: 1,
          classification: 'job_description',
          title: null,
          company: null,
          location: null,
          responsibilities: [],
          requiredSkills: [{ text: 'TypeScript' }],
          skills: [
            {
              text: 'TypeScript',
              type: 'requiredSkill',
              evidence: 'TypeScript',
            },
          ],
          preferredSkills: [],
          educationRequirements: [],
          minimumYearsExperience: null,
          seniority: null,
          estimatedExperienceBand: null,
          employmentType: null,
          workArrangement: null,
          salaryText: null,
          inferences: [],
        },
      }) as GenerationResult,
  );
  const inference: JdInference = {
    getModelDetails: async () => ({
      maxContextTokens: 32_000,
      configuredContextTokens: null,
      supportsContextOverride: true,
    }),
    getSettingsSnapshot: async () => ({
      settings: {
        mode: 'local_only',
        providerId: 'ollama',
        modelId: 'local',
        generationTimeoutMs: null,
        updatedAt: new Date().toISOString(),
      },
      resolvedModel: {
        providerId: 'ollama',
        id: 'local',
        displayName: 'Local',
        installed: true,
        locality: 'local',
        contextLength: 32_000,
      },
      warnings: [],
    }),
    generate,
  };
  return { inference, generate };
}

it.each(['resolution', 'extraction'] as const)(
  'continues a successful %s retry through a saved match on a finished run',
  async (failedStep) => {
    let resolutionAvailable = failedStep !== 'resolution';
    const { inference, generate } = model();

    if (failedStep === 'extraction')
      generate.mockRejectedValueOnce(new Error('Local model unavailable'));

    const web = {
      search: vi.fn(async (query: string) =>
        query.includes('Acme')
          ? result(resolutionAvailable ? canonical : undefined)
          : result(collection),
      ),
      readPage: vi.fn(async (url: string) =>
        url === collection ? collectionPage : jobPage,
      ),
    };
    const { service, run } = setup(web, inference, (config) => {
      config.intent.targetRoles = ['Software Intern'];
      config.query.maxQueries = 1;
    });

    service.executeWorkflow({ id: run.id });
    await vi.waitFor(() => expect(service.isActive()).toBe(false));

    expect(service.get({ id: run.id }).status).not.toBe('running');
    expect(service.matches({ id: run.id })).toEqual([]);

    const candidate = service.candidates({ id: run.id })[0];
    const input = { id: run.id, sourceId: candidate.sourceId };
    const searchesBeforeRetry = web.search.mock.calls.length;
    const readsBeforeRetry = web.readPage.mock.calls.length;
    resolutionAvailable = true;

    if (failedStep === 'resolution') await service.retryResolution(input);
    else await service.retryExtraction(input);

    const extraction = service.extractions(input)[0];
    expect(extraction.status).toBe('extracted');
    expect(service.matches({ id: run.id })).toMatchObject([
      {
        extractionId: extraction.id,
        scorerVersion: 'required-skills-v2',
        reason: 'NO_CONFIRMED_SKILLS',
        requiredCount: 1,
      },
    ]);
    expect(
      service.workflowState({ id: run.id }).candidates[0].match,
    ).toMatchObject({
      status: 'succeeded',
      freshness: 'current',
    });

    if (failedStep === 'extraction') {
      expect(web.search).toHaveBeenCalledTimes(searchesBeforeRetry);
      expect(web.readPage).toHaveBeenCalledTimes(readsBeforeRetry);
    }
  },
);

/** Two independently verifiable candidates, in collection/admission order. */
function candidatePipeline(
  inference: JdInference,
  configure: (
    config: ReturnType<typeof newJobDiscoveryConfiguration>,
  ) => void = () => {},
) {
  const siblingCanonical = 'https://boards.greenhouse.io/beta/jobs/4567890';
  const page = structuredClone(collectionPage);
  const block = page.structured!.content.blocks[0];
  if (block.type !== 'list') throw new Error('bad fixture');

  block.items.push({
    text: 'Software Intern Beta London 1 day ago',
    links: [
      {
        text: 'Software Intern',
        href: 'https://uk.linkedin.com/jobs/view/software-intern-2345678',
      },
      { text: 'Beta', href: 'https://www.linkedin.com/company/beta' },
    ],
  });

  const siblingPage: PageReadResult = {
    ...jobPage,
    requestedUrl: siblingCanonical,
    url: siblingCanonical,
    title: jobPage.title.replaceAll('Acme', 'Beta'),
    html: jobPage.html.replaceAll('Acme', 'Beta'),
    text: jobPage.text.replaceAll('Acme', 'Beta'),
  };
  const search = vi.fn(async (query: string) => {
    if (query.includes('Acme')) return result(canonical);
    if (query.includes('Beta')) return result(siblingCanonical);

    return result(collection);
  });
  const readPage = vi.fn(async (url: string) => {
    if (url === collection) return page;

    return url === siblingCanonical ? siblingPage : jobPage;
  });
  const fixture = setup({ search, readPage }, inference, (config) => {
    config.query.maxQueries = 1;
    config.run.maxNewCandidates = 2;
    configure(config);
  });

  return { ...fixture, search, readPage, siblingCanonical, siblingPage };
}

function pipelineCandidates(service: DiscoveryRunsService, runId: string) {
  const candidates = service.candidates({ id: runId });

  return {
    first: candidates.find((candidate) => candidate.company === 'Acme')!,
    second: candidates.find((candidate) => candidate.company === 'Beta')!,
  };
}

it('overlaps serial resolution with ordered extraction and matches only persisted extractions', async () => {
  const firstExtraction = deferred<void>();
  const secondExtraction = deferred<void>();
  const siblingRead = deferred<void>();
  const { inference, generate } = model();
  const generatePass = generate.getMockImplementation()!;
  generate.mockImplementation(async () => {
    if (generate.mock.calls.length === 1) await firstExtraction.promise;
    if (generate.mock.calls.length === JD_EXTRACTION_PASS_COUNT + 1) {
      await secondExtraction.promise;
    }

    return generatePass();
  });
  const { service, repo, run, readPage, siblingCanonical, siblingPage } =
    candidatePipeline(inference, (config) => {
      config.run.maxConcurrentWebOperations = 1;
    });
  const read = readPage.getMockImplementation()!;
  readPage.mockImplementation(async (url) => {
    if (url !== siblingCanonical) return read(url);

    await siblingRead.promise;
    return siblingPage;
  });

  service.executeWorkflow({ id: run.id });
  await vi.waitFor(() => {
    expect(generate).toHaveBeenCalledOnce();
    expect(readPage).toHaveBeenCalledWith(siblingCanonical, expect.anything());
  });

  const { first, second } = pipelineCandidates(service, run.id);
  expect(service.workflowState({ id: run.id }).activeSteps).toEqual(
    expect.arrayContaining([
      { sourceId: first.sourceId, step: 'extraction' },
      { sourceId: second.sourceId, step: 'resolution' },
    ]),
  );
  expect(repo.currentExtraction(run.id, first.sourceId)).toBeNull();
  expect(service.matches({ id: run.id })).toEqual([]);

  siblingRead.resolve();
  await vi.waitFor(() =>
    expect(service.workflowState({ id: run.id })).toMatchObject({
      counts: { verified: 2 },
      activeSteps: [{ sourceId: first.sourceId, step: 'extraction' }],
    }),
  );
  expect(
    service.extractions({ id: run.id, sourceId: second.sourceId }),
  ).toEqual([]);
  expect(generate).toHaveBeenCalledOnce();
  expect(service.get({ id: run.id }).status).toBe('running');

  firstExtraction.resolve();
  await vi.waitFor(() =>
    expect(generate).toHaveBeenCalledTimes(JD_EXTRACTION_PASS_COUNT + 1),
  );

  const firstResult = repo.currentExtraction(run.id, first.sourceId)!;
  expect(firstResult.status).toBe('extracted');
  expect(service.matches({ id: run.id })).toMatchObject([
    { opportunityId: first.id, extractionId: firstResult.id },
  ]);
  expect(repo.currentExtraction(run.id, second.sourceId)).toBeNull();
  expect(service.workflowState({ id: run.id })).toMatchObject({
    status: 'running',
    workActive: true,
    counts: { verified: 2, jdReady: 1, matched: 1 },
    activeSteps: [{ sourceId: second.sourceId, step: 'extraction' }],
  });

  secondExtraction.resolve();
  await vi.waitFor(() => expect(service.isActive()).toBe(false));

  expect(service.get({ id: run.id })).toMatchObject({
    status: 'completed',
    stats: { newCandidates: 2, extractions: 2 },
  });
  expect(generate).toHaveBeenCalledTimes(2 * JD_EXTRACTION_PASS_COUNT);
  expect(service.matches({ id: run.id })).toHaveLength(2);

  for (const match of service.matches({ id: run.id })) {
    const candidate = service
      .candidates({ id: run.id })
      .find((item) => item.id === match.opportunityId)!;

    expect(match.extractionId).toBe(
      repo.currentExtraction(run.id, candidate.sourceId)!.id,
    );
  }
});

it('continues queued extraction after a failed sibling without matching the failure', async () => {
  const firstExtraction = deferred<void>();
  const { inference, generate } = model();
  generate.mockImplementationOnce(async () => {
    await firstExtraction.promise;
    throw new Error('Fixture model outage');
  });
  const { service, run } = candidatePipeline(inference);

  service.executeWorkflow({ id: run.id });
  await vi.waitFor(() =>
    expect(service.workflowState({ id: run.id })).toMatchObject({
      counts: { verified: 2 },
      activeSteps: [{ step: 'extraction' }],
    }),
  );
  expect(generate).toHaveBeenCalledOnce();

  firstExtraction.resolve();
  await vi.waitFor(() => expect(service.isActive()).toBe(false));

  const { first, second } = pipelineCandidates(service, run.id);
  expect(service.get({ id: run.id })).toMatchObject({
    status: 'partial',
    stats: { newCandidates: 2, extractions: 2 },
  });
  expect(
    service.extractions({ id: run.id, sourceId: first.sourceId }),
  ).toMatchObject([{ status: 'failed', errorCode: 'MODEL_FAILED' }]);
  expect(service.matches({ id: run.id })).toMatchObject([
    { opportunityId: second.id },
  ]);
  expect(generate).toHaveBeenCalledTimes(JD_EXTRACTION_PASS_COUNT + 1);
});

it('cancels active extraction and skips queued extraction without spending its attempt', async () => {
  const firstExtraction = deferred<void>();
  const { inference, generate } = model();
  const generatePass = generate.getMockImplementation()!;
  generate.mockImplementationOnce(async () => {
    await firstExtraction.promise;
    return generatePass();
  });
  const { service, run } = candidatePipeline(inference);

  service.executeWorkflow({ id: run.id });
  await vi.waitFor(() =>
    expect(service.workflowState({ id: run.id })).toMatchObject({
      counts: { verified: 2 },
      activeSteps: [{ step: 'extraction' }],
    }),
  );
  expect(generate).toHaveBeenCalledOnce();

  service.cancel({ id: run.id });
  expect(service.isActive()).toBe(true);
  firstExtraction.resolve();
  await vi.waitFor(() => expect(service.isActive()).toBe(false));

  const { first, second } = pipelineCandidates(service, run.id);
  expect(service.get({ id: run.id })).toMatchObject({
    status: 'cancelled',
    stats: { extractions: 0, remainingEligibleBacklog: 2 },
  });
  expect(
    service.extractions({ id: run.id, sourceId: first.sourceId }),
  ).toMatchObject([{ status: 'failed', errorCode: 'CANCELLED' }]);
  expect(
    service.extractions({ id: run.id, sourceId: second.sourceId }),
  ).toEqual([]);
  expect(service.workflowState({ id: run.id }).counts.verified).toBe(2);
  expect(service.matches({ id: run.id })).toEqual([]);
  expect(generate).toHaveBeenCalledOnce();
});

it('keeps the original deadline while draining extraction and skips expired queued work', async () => {
  vi.useFakeTimers();

  const firstExtraction = deferred<void>();
  const { inference, generate } = model();
  const generatePass = generate.getMockImplementation()!;
  generate.mockImplementationOnce(async () => {
    await firstExtraction.promise;
    return generatePass();
  });
  const { service, run } = candidatePipeline(inference);

  service.executeWorkflow({ id: run.id });
  await vi.waitFor(() =>
    expect(service.workflowState({ id: run.id })).toMatchObject({
      counts: { verified: 2 },
      activeSteps: [{ step: 'extraction' }],
    }),
  );
  expect(generate).toHaveBeenCalledOnce();

  await vi.advanceTimersByTimeAsync(run.configSnapshot.run.deadlineMs);
  firstExtraction.resolve();
  await vi.waitFor(() => expect(service.isActive()).toBe(false));

  const { first, second } = pipelineCandidates(service, run.id);
  expect(service.get({ id: run.id })).toMatchObject({
    status: 'partial',
    stats: { extractions: 1, remainingEligibleBacklog: 2 },
    diagnostics: expect.arrayContaining([
      { code: 'DEADLINE_REACHED', at: expect.any(String) },
    ]),
  });
  expect(
    service.extractions({ id: run.id, sourceId: first.sourceId }),
  ).toMatchObject([{ status: 'failed', errorCode: 'CANCELLED' }]);
  expect(
    service.extractions({ id: run.id, sourceId: second.sourceId }),
  ).toEqual([]);
  expect(service.matches({ id: run.id })).toEqual([]);
  expect(generate).toHaveBeenCalledOnce();
});

it('acknowledges once, completes collection, then verifies, extracts and matches backlog', async () => {
  const later = deferred<WebSearchOutput>();
  const searchCalls: string[] = [];
  const reads: string[] = [];
  let active = 0;
  let peak = 0;
  let laterWaiting = false;
  let readDuringWait = false;
  const { inference, generate } = model();
  const { service, run } = setup(
    {
      search: async (query) => {
        searchCalls.push(query);
        active++;
        peak = Math.max(peak, active);
        try {
          if (query.includes('Acme')) return result(canonical);
          if (query.includes('Developer Intern')) {
            laterWaiting = true;
            const output = await later.promise;
            laterWaiting = false;
            return output;
          }
          return result(collection);
        } finally {
          active--;
        }
      },
      readPage: async (url) => {
        reads.push(url);
        active++;
        peak = Math.max(peak, active);
        readDuringWait ||= laterWaiting;
        try {
          return url === collection ? collectionPage : jobPage;
        } finally {
          active--;
        }
      },
    },
    inference,
  );
  const command = createJobDiscoveryModule(
    new SavedSearchesService(new SavedSearchesRepository(storage.db)),
    service,
  ).commands['runs.workflow.execute'];
  expect(command).toBeDefined();
  expect(command!.input.safeParse({ id: run.id }).success).toBe(true);
  expect(command!.input.safeParse({ id: run.id, url: canonical }).success).toBe(
    false,
  );
  expect(service.executeWorkflow({ id: run.id })).toEqual({ accepted: true });
  expect(service.executeWorkflow({ id: run.id })).toEqual({ accepted: true });
  await vi.waitFor(() =>
    expect(searchCalls.some((q) => q.includes('Developer Intern'))).toBe(true),
  );
  expect(service.candidates({ id: run.id })).toEqual([]);
  expect(service.matches({ id: run.id })).toEqual([]);
  expect(generate).not.toHaveBeenCalled();
  later.resolve(result());

  await vi.waitFor(() =>
    expect(service.matches({ id: run.id })[0]).toMatchObject({
      status: 'unscored',
      reason: 'NO_CONFIRMED_SKILLS',
      coverage: null,
    }),
  );
  const candidate = service.candidates({ id: run.id })[0];
  expect(candidate.canonicalUrl).toBe(canonical);
  expect(
    service.extractions({ id: run.id, sourceId: candidate.sourceId })[0].status,
  ).toBe('extracted');
  expect(reads).toContain(canonical);
  expect(readDuringWait).toBe(false);
  expect(peak).toBeLessThanOrEqual(
    run.configSnapshot.run.maxConcurrentWebOperations,
  );
  expect(
    searchCalls.indexOf(searchCalls.find((q) => q.includes('Acme'))!),
  ).toBeGreaterThan(
    searchCalls.indexOf(
      searchCalls.find((q) => q.includes('Developer Intern'))!,
    ),
  );
  expect(generate).toHaveBeenCalledTimes(JD_EXTRACTION_PASS_COUNT);
  await vi.waitFor(() =>
    expect(service.get({ id: run.id }).status).toBe('completed'),
  );
  expect(service.get({ id: run.id }).stats).toMatchObject({
    targetedSearches: 2,
    targetedPagesRead: 1,
    extractions: 1,
  });
});

it('processes the highest-ranked candidate and retains lower-ranked observations', async () => {
  const many = structuredClone(collectionPage);
  many.structured!.content.blocks = [
    {
      type: 'list',
      ordered: false,
      items: Array.from({ length: 30 }, (_, index) => {
        const title = index === 29 ? 'Software Intern' : 'Retail Assistant';

        return {
          text: `${title} Acme London 1 day ago`,
          links: [
            {
              text: title,
              href: `https://uk.linkedin.com/jobs/view/${1234567 + index}`,
            },
            { text: 'Acme', href: 'https://www.linkedin.com/company/acme' },
          ],
        };
      }),
    },
  ];
  const { inference, generate } = model();
  const { service, run } = setup(
    {
      search: async (query) =>
        result(query.includes('Acme') ? canonical : collection),
      readPage: async (url) => (url === collection ? many : jobPage),
    },
    inference,
    (config) => {
      config.query.maxQueries = 1;
      config.run.maxNewCandidates = 1;
    },
  );

  service.executeWorkflow({ id: run.id });
  await vi.waitFor(() =>
    expect(service.get({ id: run.id }).status).toBe('completed'),
  );

  expect(service.get({ id: run.id }).stats).toMatchObject({
    inspectedCandidates: 30,
    newCandidates: 1,
    targetedSearches: 2,
    targetedPagesRead: 1,
    extractions: 1,
  });
  expect(generate).toHaveBeenCalledTimes(JD_EXTRACTION_PASS_COUNT);
  expect(service.candidates({ id: run.id })).toMatchObject([
    { title: 'Software Intern', sourceKey: String(1234567 + 29) },
  ]);
  expect(service.matches({ id: run.id })).toMatchObject([
    { status: 'unscored' },
  ]);
  expect(service.workflowState({ id: run.id }).candidates).toHaveLength(1);
  expect(
    storage.db
      .prepare(`SELECT o.id FROM job_opportunities o
    JOIN job_opportunity_sources s ON s.opportunity_id=o.id
    JOIN job_discovery_run_items i ON i.source_id=s.id
    WHERE i.run_id=? AND i.admitted=0 AND i.outcome='skipped'
      AND o.resolution_status='discovered' AND o.resolution_attempts=0`)
      .all(run.id),
  ).toHaveLength(29);
  expect(
    storage.db.prepare('SELECT id FROM job_jd_extractions').all(),
  ).toHaveLength(1);
});

it('drains thirty persisted candidates over three runs before collecting again', async () => {
  const many = structuredClone(collectionPage);
  many.structured!.content.blocks = [
    {
      type: 'list',
      ordered: false,
      items: Array.from({ length: 30 }, (_, index) => ({
        text: `Software Intern ${index} Acme London 1 day ago`,
        links: [
          {
            text: `Software Intern ${index}`,
            href: `https://uk.linkedin.com/jobs/view/${1234567 + index}`,
          },
          { text: 'Acme', href: 'https://www.linkedin.com/company/acme' },
        ],
      })),
    },
  ];

  let broadSearches = 0;
  const { inference, generate } = model();
  const { service, repo, saved, run } = setup(
    {
      search: async (query) => {
        if (!query.includes('Acme')) {
          broadSearches++;
          return broadSearches === 1 ? result(collection) : result();
        }

        const index = query.match(/Software Intern (\d+)/)![1];
        return result(
          `https://boards.greenhouse.io/acme/jobs/${3456789 + Number(index)}`,
        );
      },
      readPage: async (url) => {
        if (url === collection) return many;

        const index = Number(url.split('/').at(-1)) - 3456789;
        const title = `Software Intern ${index}`;
        return {
          ...jobPage,
          requestedUrl: url,
          url,
          title: `${title} - Acme`,
          html: jobPage.html.replaceAll('Software Intern', title),
          text: jobPage.text.replaceAll('Software Intern', title),
        };
      },
    },
    inference,
    (config) => {
      config.query.maxQueries = 1;
      config.run.maxNewCandidates = 10;
    },
  );

  const processed = new Set<string>();
  let historical: unknown[] = [];

  for (let index = 0; index < 4; index++) {
    const current =
      index === 0 ? run : service.start({ savedSearchId: saved.id });
    service.executeWorkflow({ id: current.id });
    await vi.waitFor(() => expect(service.isActive()).toBe(false));

    const expectedAdmissions = index < 3 ? 10 : 0;
    expect(repo.get(current.id)).toMatchObject({
      status: 'completed',
      stats: {
        eligibleBacklogAtStart: [0, 20, 10, 0][index],
        broadCollectionExecuted: index === 0 || index === 3,
        inspectedCandidates: index === 0 ? 30 : 0,
        collectedCandidates: index === 0 ? 30 : 0,
        newCandidates: expectedAdmissions,
        admittedFromPreviousBacklog: index === 1 || index === 2 ? 10 : 0,
        admittedFromNewBacklog: index === 0 ? 10 : 0,
        remainingEligibleBacklog: [20, 10, 0, 0][index],
        extractions: expectedAdmissions,
      },
    });
    expect(broadSearches).toBe(index < 3 ? 1 : 2);

    const candidates = service.candidates({ id: current.id });
    expect(candidates).toHaveLength(expectedAdmissions);
    expect(service.matches({ id: current.id })).toHaveLength(
      expectedAdmissions,
    );
    for (const candidate of candidates) {
      expect(processed.has(candidate.id)).toBe(false);
      expect(
        repo.currentExtraction(current.id, candidate.sourceId)?.status,
      ).toBe('extracted');
      processed.add(candidate.id);
    }

    const originalItems = storage.db
      .prepare(
        'SELECT * FROM job_discovery_run_items WHERE run_id=? ORDER BY id',
      )
      .all(run.id);
    if (index === 0) historical = originalItems;
    else expect(originalItems).toEqual(historical);
  }

  expect(processed.size).toBe(30);
  expect(generate).toHaveBeenCalledTimes(30 * JD_EXTRACTION_PASS_COUNT);
  expect(storage.db.pragma('foreign_key_check')).toEqual([]);
});

it('spends slots on failed processing and never automatically retries exhausted backlog', async () => {
  const many = structuredClone(collectionPage);
  many.structured!.content.blocks = [
    {
      type: 'list',
      ordered: false,
      items: [0, 1, 2].map((index) => ({
        text: 'Software Intern Acme London 1 day ago',
        links: [
          {
            text: 'Software Intern',
            href: `https://uk.linkedin.com/jobs/view/${1234567 + index}`,
          },
          { text: 'Acme', href: 'https://www.linkedin.com/company/acme' },
        ],
      })),
    },
  ];
  const { service, repo, saved, run } = setup(
    {
      search: async (query) =>
        result(query.includes('Acme') ? undefined : collection),
      readPage: async () => many,
    },
    undefined,
    (config) => {
      config.query.maxQueries = 1;
      config.run.maxNewCandidates = 2;
      config.run.maxTransientRetries = 0;
    },
  );

  service.executeWorkflow({ id: run.id });
  await vi.waitFor(() => expect(service.isActive()).toBe(false));
  expect(repo.get(run.id)).toMatchObject({
    status: 'partial',
    stats: { newCandidates: 2, remainingEligibleBacklog: 1 },
  });
  expect(
    service
      .candidates({ id: run.id })
      .map((candidate) => candidate.resolutionAttempts),
  ).toEqual([1, 1]);

  const next = service.start({ savedSearchId: saved.id });
  service.executeWorkflow({ id: next.id });
  await vi.waitFor(() => expect(service.isActive()).toBe(false));
  expect(repo.get(next.id)).toMatchObject({
    status: 'partial',
    stats: {
      eligibleBacklogAtStart: 1,
      newCandidates: 1,
      admittedFromPreviousBacklog: 1,
      admittedFromNewBacklog: 0,
      remainingEligibleBacklog: 0,
    },
  });
  expect(
    storage.db
      .prepare('SELECT resolution_attempts FROM job_opportunities')
      .all(),
  ).toEqual([
    { resolution_attempts: 1 },
    { resolution_attempts: 1 },
    { resolution_attempts: 1 },
  ]);
});

it('retries extraction from the persisted capture without resetting its attempt ceiling', async () => {
  const { inference, generate } = model();
  generate.mockRejectedValue(new Error('Fixture model outage'));
  const search = vi.fn(async (query: string) =>
    result(query.includes('Acme') ? canonical : collection),
  );
  const readPage = vi.fn(async (url: string) =>
    url === collection ? collectionPage : jobPage,
  );
  const { service, repo, saved, run } = setup(
    { search, readPage },
    inference,
    (config) => {
      config.query.maxQueries = 1;
      config.run.maxNewCandidates = 1;
    },
  );

  service.executeWorkflow({ id: run.id });
  await vi.waitFor(() => expect(service.isActive()).toBe(false));
  expect(repo.get(run.id)).toMatchObject({
    status: 'partial',
    stats: { extractions: 1, remainingEligibleBacklog: 1 },
  });
  const searchCount = search.mock.calls.length;
  const readCount = readPage.mock.calls.length;

  const second = service.start({ savedSearchId: saved.id });
  service.executeWorkflow({ id: second.id });
  await vi.waitFor(() => expect(service.isActive()).toBe(false));
  expect(repo.get(second.id)).toMatchObject({
    status: 'failed',
    stats: {
      broadCollectionExecuted: false,
      admittedFromPreviousBacklog: 1,
      extractions: 1,
      remainingEligibleBacklog: 0,
    },
  });
  expect(search).toHaveBeenCalledTimes(searchCount);
  expect(readPage).toHaveBeenCalledTimes(readCount);
  expect(generate).toHaveBeenCalledTimes(2);

  const third = service.start({ savedSearchId: saved.id });
  service.executeWorkflow({ id: third.id });
  await vi.waitFor(() => expect(service.isActive()).toBe(false));
  expect(repo.get(third.id)!.stats.newCandidates).toBe(0);
  expect(generate).toHaveBeenCalledTimes(2);
  expect(
    storage.db.prepare('SELECT id FROM job_opportunity_captures').all(),
  ).toHaveLength(1);
});

it('finishes with a deadline failure when a late search cannot supply evidence', async () => {
  let time = Date.now();
  const { service, run } = setup(
    {
      search: async () => {
        time += 200;
        return result(collection);
      },
      readPage: async () => {
        throw new Error('deadline must prevent reading');
      },
    },
    undefined,
    (config) => {
      config.run.deadlineMs = 100;
    },
    () => new Date(time),
  );
  service.executeWorkflow({ id: run.id });
  await vi.waitFor(() =>
    expect(service.get({ id: run.id }).status).toBe('failed'),
  );
  expect(
    service.get({ id: run.id }).diagnostics.map((item) => item.code),
  ).toContain('DEADLINE_REACHED');
  expect(service.get({ id: run.id }).stats.newCandidates).toBe(0);
});

it('treats a successful empty search as completed, with no invented opportunity', async () => {
  const { service, run } = setup(
    {
      search: async () => result(),
      readPage: async () => {
        throw new Error('unexpected page read');
      },
    },
    undefined,
    (config) => {
      config.query.maxQueries = 1;
    },
  );
  service.executeWorkflow({ id: run.id });
  await vi.waitFor(() =>
    expect(service.get({ id: run.id }).status).toBe('completed'),
  );
  expect(service.get({ id: run.id }).stats.newCandidates).toBe(0);
  expect(service.candidates({ id: run.id })).toEqual([]);
});

it('respects a frozen one-Web-operation ceiling across search and page reads', async () => {
  const { inference } = model();
  let active = 0;
  let peak = 0;
  const withinWeb = async <T>(work: () => Promise<T>): Promise<T> => {
    active++;
    peak = Math.max(peak, active);
    try {
      return await work();
    } finally {
      active--;
    }
  };
  const { service, run } = setup(
    {
      search: (query) =>
        withinWeb(async () =>
          result(query.includes('Acme') ? canonical : collection),
        ),
      readPage: (url) =>
        withinWeb(async () => (url === collection ? collectionPage : jobPage)),
    },
    inference,
    (config) => {
      config.query.maxQueries = 1;
      config.run.maxConcurrentWebOperations = 1;
    },
  );
  service.executeWorkflow({ id: run.id });
  await vi.waitFor(() =>
    expect(service.get({ id: run.id }).status).toBe('completed'),
  );
  expect(peak).toBe(1);
  expect(service.matches({ id: run.id })).toHaveLength(1);
});

it('validates and acknowledges the registered IPC action before a pending search completes', async () => {
  const pending = deferred<WebSearchOutput>();
  const web = {
    search: vi.fn(async () => pending.promise),
    readPage: async () => jobPage,
  };
  const { run } = setup(web);
  const dispatcher = createAppDispatcher({
    getAppVersion: () => 'test',
    isStorageReady: () => true,
    storage,
    web: web as unknown as WebService,
  });
  const send = (action: string, payload: unknown) =>
    dispatcher.dispatch({
      requestId: crypto.randomUUID(),
      module: 'jobDiscovery',
      version: 1,
      action,
      payload,
    });
  expect(
    await send('runs.workflow.execute', { id: run.id, url: canonical }),
  ).toMatchObject({
    ok: false,
    error: { code: 'INVALID_INPUT' },
  });
  expect(await send('runs.workflow.execute', { id: run.id })).toMatchObject({
    ok: true,
    data: { accepted: true },
  });
  expect(await send('runs.workflow.execute', { id: run.id })).toMatchObject({
    ok: true,
    data: { accepted: true },
  });
  expect(await send('runs.get', { id: run.id })).toMatchObject({
    ok: true,
    data: { item: { status: 'running' } },
  });
  expect(web.search).toHaveBeenCalledTimes(1);
  expect(await send('runs.resolve', { id: run.id })).toMatchObject({
    ok: false,
    error: { code: 'CONFLICT' },
  });
  expect(await send('runs.cancel', { id: run.id })).toMatchObject({
    ok: true,
    data: { item: { status: 'cancelled' } },
  });
  pending.resolve(result());
  await vi.waitFor(() => expect(web.search).toHaveBeenCalledTimes(1));
  // The detached coordinator must settle before this test closes its SQLite handle.
  await new Promise((resolve) => setTimeout(resolve, 0));
});

it('polls validated state without starting any work and distinguishes queued search from JD-ready', async () => {
  const later = deferred<WebSearchOutput>();
  const { inference, generate } = model();
  const web = {
    search: vi.fn(async (query: string) =>
      query.includes('Developer Intern')
        ? later.promise
        : result(query.includes('Acme') ? canonical : collection),
    ),
    readPage: vi.fn(async (url: string) =>
      url === collection ? collectionPage : jobPage,
    ),
    searchProgress: vi.fn(() => ({
      queueLength: 1,
      position: null,
      state: 'waiting' as const,
      waitingMs: 40,
      nextEligibleAt: null,
    })),
  };
  const { service, run } = setup(web, inference);
  const dispatcher = createAppDispatcher({
    getAppVersion: () => 'test',
    isStorageReady: () => true,
    storage,
    web: web as unknown as WebService,
  });
  const state = async () =>
    dispatcher.dispatch({
      requestId: crypto.randomUUID(),
      module: 'jobDiscovery',
      version: 1,
      action: 'runs.workflow.state.get',
      payload: { id: run.id },
    });
  expect((await state()).ok).toBe(true);
  expect(
    await dispatcher.dispatch({
      requestId: crypto.randomUUID(),
      module: 'jobDiscovery',
      version: 1,
      action: 'runs.workflow.state.get',
      payload: { id: run.id, url: canonical },
    }),
  ).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
  for (let n = 0; n < 3; n++) await state();
  expect(web.search).not.toHaveBeenCalled();
  expect(web.readPage).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
  expect(service.matches({ id: run.id })).toEqual([]);
  service.executeWorkflow({ id: run.id });
  await vi.waitFor(() =>
    expect(
      web.search.mock.calls.some(([query]) =>
        query.includes('Developer Intern'),
      ),
    ).toBe(true),
  );
  expect(service.workflowState({ id: run.id })).toMatchObject({
    status: 'running',
    counts: { admitted: 0, jdReady: 0 },
    discovery: { search: { state: 'waiting' } },
  });
  later.resolve(result());

  await vi.waitFor(() =>
    expect(service.workflowState({ id: run.id }).counts.jdReady).toBe(1),
  );
  const snapshot = service.workflowState({ id: run.id });
  expect(snapshot).toMatchObject({
    status: 'completed',
    workActive: false,
    counts: { admitted: 1, verified: 1, jdReady: 1, matched: 1, failed: 0 },
    discovery: { search: { state: 'waiting', position: null } },
    candidates: [
      {
        extraction: { status: 'succeeded' },
        match: { reason: 'NO_CONFIRMED_SKILLS', freshness: 'current' },
      },
    ],
  });
  expect(Object.values(snapshot.milestones).every(Boolean)).toBe(true);
  expect(await state()).toMatchObject({
    ok: true,
    data: { state: { counts: { jdReady: 1 } } },
  });
  const before = [
    web.search.mock.calls.length,
    web.readPage.mock.calls.length,
    generate.mock.calls.length,
  ];
  for (let n = 0; n < 5; n++) await state();
  expect([
    web.search.mock.calls.length,
    web.readPage.mock.calls.length,
    generate.mock.calls.length,
  ]).toEqual(before);
  await vi.waitFor(() => expect(service.isActive()).toBe(false));
  expect(service.workflowState({ id: run.id }).discovery.submitted).toBeNull();
});

it('reconciles a claimed resolution without calling it no_match, retaining the exhausted attempt', async () => {
  const web = {
    search: vi.fn(async () => result()),
    readPage: vi.fn(async () => jobPage),
  };
  const { service, repo, saved, run } = setup(web, undefined, (config) => {
    config.run.maxTransientRetries = 0;
    config.query.maxQueries = 1;
  });
  const observed = observeAndAdmit(
    repo,
    run.id,
    {
      provider: 'linkedin',
      key: '1234567',
      discoveredUrl: listing,
      collectionUrl: collection,
      title: 'Software Intern',
      company: 'Acme',
      location: 'London',
      postingAge: null,
    },
    new Date().toISOString(),
  )!;
  repo.claimResolution(run.id, observed.sourceId);
  const claimed = service.resolutionDiagnostics({
    id: run.id,
    sourceId: observed.sourceId,
  });
  expect(claimed.attempts).toMatchObject([{ status: 'running', searches: [] }]);
  expect(
    service.workflowState({ id: run.id }).candidates[0].resolution,
  ).toMatchObject({ status: 'pending', attempts: 1, retryAvailable: false });
  storage.close();
  storage = openStorage(dir);
  const recoveredRepo = new DiscoveryRunsRepository(storage.db);
  const recovered = new DiscoveryRunsService(
    recoveredRepo,
    new SavedSearchesService(new SavedSearchesRepository(storage.db)),
    undefined,
    web,
  );
  expect(recovered.workflowState({ id: run.id })).toMatchObject({
    status: 'interrupted',
    workActive: false,
    candidates: [
      {
        resolution: {
          status: 'interrupted',
          reason: 'INTERRUPTED',
          attempts: 1,
          retryAvailable: false,
        },
      },
    ],
  });
  expect(
    recovered.resolutionDiagnostics({ id: run.id, sourceId: observed.sourceId })
      .attempts,
  ).toMatchObject([{ status: 'interrupted', reason: null, searches: [] }]);
  expect(
    recoveredRepo.admitted(run.id, observed.sourceId)?.resolutionReason,
  ).toBeNull();
  for (let n = 0; n < 3; n++) recovered.workflowState({ id: run.id });
  expect(web.search).not.toHaveBeenCalled();
  const next = recovered.start({ savedSearchId: saved.id });
  recovered.executeWorkflow({ id: next.id });
  await vi.waitFor(() =>
    expect(recovered.get({ id: next.id }).status).toBe('completed'),
  );
  expect(recovered.candidates({ id: next.id })).toEqual([]);
  expect(web.search).toHaveBeenCalledTimes(1); // Only the new user-started run searched.
});

it('reconciles a claimed attempt with a remaining retry through a new run', async () => {
  const web = {
    search: vi.fn(async (query: string) =>
      result(query.includes('Acme') ? canonical : collection),
    ),
    readPage: vi.fn(async (url: string) =>
      url === collection ? collectionPage : jobPage,
    ),
  };
  const { repo, saved, run } = setup(web, model().inference, (config) => {
    config.query.maxQueries = 1;
  });
  const observed = observeAndAdmit(
    repo,
    run.id,
    {
      provider: 'linkedin',
      key: '1234567',
      discoveredUrl: listing,
      collectionUrl: collection,
      title: 'Software Intern',
      company: 'Acme',
      location: 'London',
      postingAge: null,
    },
    new Date().toISOString(),
  )!;
  repo.claimResolution(run.id, observed.sourceId);
  storage.close();
  storage = openStorage(dir);
  const reopened = new DiscoveryRunsService(
    new DiscoveryRunsRepository(storage.db),
    new SavedSearchesService(new SavedSearchesRepository(storage.db)),
    undefined,
    web,
    undefined,
    model().inference,
  );
  const next = reopened.start({ savedSearchId: saved.id });
  reopened.executeWorkflow({ id: next.id });
  await vi.waitFor(() =>
    expect(reopened.get({ id: next.id }).status).toBe('completed'),
  );
  expect(reopened.candidates({ id: next.id })[0]).toMatchObject({
    id: observed.id,
    resolutionAttempts: 2,
    canonicalUrl: canonical,
  });
  expect(
    reopened.resolutionDiagnostics({
      id: next.id,
      sourceId: observed.sourceId,
    }),
  ).toMatchObject({
    totalAttempts: 2,
    attempts: [
      { runId: run.id, sequence: 1, status: 'interrupted' },
      { runId: next.id, sequence: 2, status: 'completed', reason: 'verified' },
    ],
  });
  expect(reopened.workflowState({ id: next.id }).counts.jdReady).toBe(1);
});

it('cancels a claimed resolution before a late page response can become a canonical match', async () => {
  const late = deferred<PageReadResult>();
  const web = {
    search: vi.fn(async (query: string) =>
      result(query.includes('Acme') ? canonical : collection),
    ),
    readPage: vi.fn(async (url: string) =>
      url === collection ? collectionPage : late.promise,
    ),
  };
  const { service, run } = setup(web, undefined, (config) => {
    config.query.maxQueries = 1;
  });
  service.executeWorkflow({ id: run.id });
  await vi.waitFor(() =>
    expect(web.readPage).toHaveBeenCalledWith(canonical, expect.anything()),
  );
  const during = service.workflowState({ id: run.id });
  expect(during.candidates[0].resolution).toMatchObject({
    status: 'active',
    attempts: 1,
    retryAvailable: false,
  });
  service.cancel({ id: run.id });
  const cancelled = service.resolutionDiagnostics({
    id: run.id,
    sourceId: during.candidates[0].sourceId,
  });
  expect(cancelled.attempts[0]).toMatchObject({
    status: 'cancelled',
    reason: null,
    searches: [
      { status: 'completed', results: [{ disposition: 'interrupted' }] },
    ],
  });
  expect(
    service.workflowState({ id: run.id }).candidates[0].resolution,
  ).toMatchObject({
    status: 'skipped',
    reason: 'cancelled',
    retryAvailable: false,
  });
  late.resolve(jobPage);
  await vi.waitFor(() => expect(service.isActive()).toBe(false));
  expect(
    service.workflowState({ id: run.id }).candidates[0].resolution
      .retryAvailable,
  ).toBe(true);
  expect(service.workflowState({ id: run.id }).counts.verified).toBe(0);
  expect(
    service.captures({ id: run.id, sourceId: during.candidates[0].sourceId }),
  ).toEqual([]);
});

it('cancels late search output without admitting or modifying a candidate', async () => {
  const first = deferred<WebSearchOutput>();
  const { service, run } = setup({
    search: async () => first.promise,
    readPage: async () => {
      throw new Error('unexpected');
    },
  });
  service.executeWorkflow({ id: run.id });
  expect(service.cancel({ id: run.id }).status).toBe('cancelled');
  first.resolve(result(collection));
  await vi.waitFor(() => expect(service.isActive()).toBe(false));
  expect(service.candidates({ id: run.id })).toEqual([]);
  expect(() => service.executeWorkflow({ id: run.id })).toThrow(/again/);
});

it('fences a model result that arrives after cancellation without erasing the verified capture', async () => {
  const late = deferred<GenerationResult>();
  const { inference } = model();
  const generate = vi.fn(async () => late.promise);
  inference.generate = generate;
  const { service, run } = setup(
    {
      search: async (query) =>
        result(query.includes('Acme') ? canonical : collection),
      readPage: async (url) => (url === collection ? collectionPage : jobPage),
    },
    inference,
    (config) => {
      config.query.maxQueries = 1;
    },
  );
  service.executeWorkflow({ id: run.id });
  await vi.waitFor(() => expect(generate).toHaveBeenCalledOnce());
  const candidate = service.candidates({ id: run.id })[0];
  service.cancel({ id: run.id });
  late.resolve({
    requestId: crypto.randomUUID(),
    providerId: 'ollama',
    modelId: 'local',
    status: 'completed',
    output: {},
    toolCalls: [],
    usage: null,
  });
  await vi.waitFor(() => expect(service.isActive()).toBe(false));
  expect(service.get({ id: run.id }).status).toBe('cancelled');
  expect(service.get({ id: run.id }).stats.extractions).toBe(0);
  expect(service.get({ id: run.id }).stats.remainingEligibleBacklog).toBe(1);
  expect(service.candidates({ id: run.id })[0].canonicalUrl).toBe(canonical);
  expect(
    service.extractions({ id: run.id, sourceId: candidate.sourceId })[0],
  ).toMatchObject({ status: 'failed', errorCode: 'CANCELLED' });
  expect(service.matches({ id: run.id })).toEqual([]);
});

it('isolates a failed sibling and search outage while retaining the first verified extraction', async () => {
  const page = structuredClone(collectionPage);
  const blocks = page.structured!.content.blocks;
  if (blocks[0].type !== 'list') throw new Error('bad fixture');
  blocks[0].items.push({
    text: 'Software Intern Phantom London',
    links: [
      {
        text: 'Software Intern',
        href: 'https://uk.linkedin.com/jobs/view/software-intern-2345678',
      },
      { text: 'Phantom', href: 'https://www.linkedin.com/company/phantom' },
    ],
  });
  const { inference } = model();
  const { service, run } = setup(
    {
      search: async (query) => {
        if (query.includes('Developer Intern'))
          throw new WebError('PROVIDER_UNAVAILABLE');
        return result(
          query.includes('Acme') || query.includes('Phantom')
            ? canonical
            : collection,
        );
      },
      readPage: async (url) => (url === collection ? page : jobPage),
    },
    inference,
    (config) => {
      config.run.maxTransientRetries = 0;
      config.run.maxTargetedSearchesPerCandidate = 1;
    },
  );
  service.executeWorkflow({ id: run.id });
  await vi.waitFor(() =>
    expect(service.get({ id: run.id }).status).toBe('partial'),
  );
  const candidates = service.candidates({ id: run.id });
  expect(candidates).toHaveLength(2);
  expect(candidates.find((item) => item.company === 'Acme')?.canonicalUrl).toBe(
    canonical,
  );
  expect(
    candidates.find((item) => item.company === 'Phantom')?.canonicalUrl,
  ).toBeNull();
  expect(service.matches({ id: run.id })).toHaveLength(1);
  expect(
    service
      .get({ id: run.id })
      .diagnostics.some((item) => item.code === 'WEB_UNAVAILABLE'),
  ).toBe(true);
});

it('reuses a verified capture after a cancelled run without repeating resolution or interpretation', async () => {
  const { inference, generate } = model();
  const targeted = vi.fn(async () => result(canonical));
  const { service, repo, saved, run } = setup(
    {
      search: async (query) =>
        query.includes('Acme') ? targeted() : result(collection),
      readPage: async (url) => (url === collection ? collectionPage : jobPage),
    },
    inference,
    (config) => {
      config.query.maxQueries = 1;
    },
  );
  const observed = observeAndAdmit(
    repo,
    run.id,
    {
      provider: 'linkedin',
      key: '1234567',
      discoveredUrl: listing,
      collectionUrl: collection,
      title: 'Software Intern',
      company: 'Acme',
      location: 'London',
      postingAge: null,
    },
    new Date().toISOString(),
  )!;
  const captureId = repo.capture(observed, jobPage, new Date().toISOString())!;
  repo.resolutionResult(
    run.id,
    observed.sourceId,
    'verified',
    { captureId },
    canonical,
    new Date().toISOString(),
  );
  service.cancel({ id: run.id });
  const next = service.start({ savedSearchId: saved.id });
  service.executeWorkflow({ id: next.id });
  await vi.waitFor(() =>
    expect(service.get({ id: next.id }).status).toBe('completed'),
  );
  expect(service.candidates({ id: next.id })[0].id).toBe(observed.id);
  expect(
    service.extractions({ id: next.id, sourceId: observed.sourceId })[0]
      .captureId,
  ).toBe(captureId);
  expect(generate).toHaveBeenCalledTimes(JD_EXTRACTION_PASS_COUNT);
  expect(targeted).not.toHaveBeenCalled();
  const third = service.start({ savedSearchId: saved.id });
  service.executeWorkflow({ id: third.id });
  await vi.waitFor(() =>
    expect(service.get({ id: third.id }).status).toBe('completed'),
  );
  expect(service.get({ id: third.id }).stats.newCandidates).toBe(0);
  expect(generate).toHaveBeenCalledTimes(JD_EXTRACTION_PASS_COUNT);
});

it('records a new exact alias but never admits it twice in one run', () => {
  const { repo, service, run } = setup({
    search: async () => result(),
    readPage: async () => jobPage,
  });
  const original = observeAndAdmit(
    repo,
    run.id,
    {
      provider: 'greenhouse',
      key: 'first',
      discoveredUrl: canonical,
      collectionUrl: null,
      title: 'Software Intern',
      company: 'Acme',
      location: 'London',
      postingAge: null,
    },
    new Date().toISOString(),
  )!;
  observeAndAdmit(
    repo,
    run.id,
    {
      provider: 'greenhouse',
      key: 'second',
      discoveredUrl: `${canonical}?utm_source=board`,
      collectionUrl: null,
      title: 'Software Intern',
      company: 'Acme',
      location: 'London',
      postingAge: null,
    },
    new Date().toISOString(),
  );
  expect(service.candidates({ id: run.id })).toHaveLength(1);
  expect(service.get({ id: run.id }).stats).toMatchObject({
    inspectedCandidates: 2,
    newCandidates: 1,
  });
  const aliases = storage.db
    .prepare(
      `SELECT opportunity_id FROM job_opportunity_sources WHERE opportunity_id=?`,
    )
    .all(original.id);
  expect(aliases).toHaveLength(2);
  const alias = storage.db
    .prepare(`SELECT id FROM job_opportunity_sources WHERE source_key='second'`)
    .get() as { id: string };
  expect(() =>
    storage.db
      .prepare(
        `UPDATE job_discovery_run_items SET admitted=1 WHERE run_id=? AND source_id=?`,
      )
      .run(run.id, alias.id),
  ).toThrow(/admission/);
});
