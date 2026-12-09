import fs from 'node:fs';
import { observeAndAdmit } from './discovery-fixtures';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openStorage, type Storage } from '../src/main/core/storage';
import { DiscoveryRunsRepository } from '../src/main/modules/job-discovery/runs.repository';
import { DiscoveryRunsService } from '../src/main/modules/job-discovery/runs.service';
import { SavedSearchesRepository } from '../src/main/modules/job-discovery/saved-searches.repository';
import { SavedSearchesService } from '../src/main/modules/job-discovery/saved-searches.service';
import {
  jdSource,
  type JdInference,
} from '../src/main/modules/job-discovery/jd-extraction';
import {
  ATS_MAX_RESPONSE_BYTES,
  AtsRetrievalError,
  createAtsTransport,
  type AtsTransport,
} from '../src/main/modules/job-discovery/ats-transport';
import { AtsLookup } from '../src/main/modules/job-discovery/ats-lookup';
import { greenhouse } from '../src/main/modules/job-discovery/collectors/greenhouse';
import { TelemetryService } from '../src/main/modules/telemetry/telemetry.service';
import { TelemetryRepository } from '../src/main/modules/telemetry/telemetry.repository';
import {
  newJobDiscoveryConfiguration,
  type GenerationResult,
  type PageReadResult,
} from '../src/shared/contracts';
import greenhouseFixture from './fixtures/ats-greenhouse.json';
import leverFixture from './fixtures/ats-lever.json';
import ashbyFixture from './fixtures/ats-ashby.json';
import workableFixture from './fixtures/ats-workable.json';

const jobUrl = 'https://job-boards.greenhouse.io/acme/jobs/42';
const browserUrl = 'https://careers.acme.com/jobs/intern';
const text =
  'Acme is hiring a Software Intern in London. Responsibilities ' +
  'include developing reliable software and working with the engineering ' +
  'team. Requirements include TypeScript, Python and clear communication.';

// Labelled synthetic individual posting used for ordering/lifecycle cases.
const job = {
  id: 42,
  title: 'Software Intern',
  company_name: 'Acme',
  location: { name: 'London' },
  absolute_url: jobUrl,
  content: `&lt;p&gt;${text}&lt;/p&gt;`,
};
const browserPage = (url: string): PageReadResult => ({
  requestedUrl: url,
  url,
  title: 'Software Intern',
  status: 200,
  html: `<p>${text}</p>`,
  text,
  browserId: 'fake',
  providerId: 'fake',
  truncated: { html: false, text: false },
});
const result = (urls: string[]) => ({
  providerId: 'fake',
  results: urls.map((url, index) => ({ url, rank: index + 1, title: 'Job' })),
});

function collectionPage(titles: string[]): PageReadResult {
  return {
    ...browserPage('https://linkedin.com/jobs/search/'),
    html: titles
      .map(
        (title, index) =>
          '<div class="base-search-card">' +
          `<a class="base-card__full-link" href="https://linkedin.com/jobs/view/${index ? '22222222' : '11111111'}"></a>` +
          `<h3 class="base-search-card__title">${title}</h3>` +
          '<h4 class="base-search-card__subtitle">Acme</h4>' +
          '<span class="job-search-card__location">London</span></div>',
      )
      .join(''),
  };
}
const response = (data: unknown) => ({
  data,
  bytes: JSON.stringify(data).length,
});

let dir: string;
let storage: Storage;
let repo: DiscoveryRunsRepository;
let searches: SavedSearchesService;
let now: number;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-ats-'));
  storage = openStorage(dir);
  repo = new DiscoveryRunsRepository(storage.db);
  searches = new SavedSearchesService(new SavedSearchesRepository(storage.db));
  now = Date.now();
});

afterEach(() => {
  vi.restoreAllMocks();
  storage.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

function setup(
  urls: string[] | ((query: string) => string[]),
  transport: AtsTransport = async () => response(job),
  configure: (
    config: ReturnType<typeof newJobDiscoveryConfiguration>,
  ) => void = () => {},
  inference?: JdInference,
) {
  const config = newJobDiscoveryConfiguration();
  config.name = 'ATS fixtures';
  config.intent.targetRoles = ['Software Intern'];
  configure(config);
  const saved = searches.create({ config });
  const search = vi.fn(async (query: string) =>
    result(typeof urls === 'function' ? urls(query) : urls),
  );
  const readPage = vi.fn(async (url: string) => browserPage(url));
  const service = new DiscoveryRunsService(
    repo,
    searches,
    () => new Date(now),
    { search, readPage },
    undefined,
    inference,
    undefined,
    undefined,
    transport,
    new TelemetryService({ repository: new TelemetryRepository(storage.db) }),
  );
  const run = service.start({ savedSearchId: saved.id });
  return { service, run, search, readPage };
}

function admit(
  id: string,
  key = '12345678',
  title = 'Software Intern',
  company = 'Acme',
  location: string | null = 'London',
) {
  return observeAndAdmit(
    repo,
    id,
    {
      provider: 'linkedin',
      key,
      discoveredUrl: `https://linkedin.com/jobs/view/${key}`,
      collectionUrl: null,
      title,
      company,
      location,
      postingAge: null,
    },
    new Date(now).toISOString(),
  )!;
}

function complete(id: string) {
  repo.finish(id, 'completed', new Date(now).toISOString());
}

function evidence(opportunityId: string) {
  const row = storage.db
    .prepare(
      'SELECT resolution_evidence_json AS evidence FROM job_opportunities WHERE id=?',
    )
    .get(opportunityId) as { evidence: string };
  return JSON.parse(row.evidence);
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
          requiredSkills: [{ text: 'TypeScript', evidence: 'TypeScript' }],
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
        updatedAt: new Date(now).toISOString(),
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

it('persists one ATS winner with original result provenance and feeds the unchanged JD extractor after restart', async () => {
  const transport = vi.fn<AtsTransport>(async () => response(job));
  const { inference, generate } = model();
  const { service, run, search, readPage } = setup(
    [browserUrl, jobUrl, jobUrl + '?source=duplicate'],
    transport,
  );
  const candidate = admit(run.id);
  complete(run.id);
  await service.resolve({ id: run.id });
  expect(search).toHaveBeenCalledTimes(1);
  expect(readPage).not.toHaveBeenCalled();
  expect(transport).toHaveBeenCalledTimes(1);
  expect(generate).not.toHaveBeenCalled();
  expect(repo.candidates(run.id)).toHaveLength(1);
  expect(repo.candidates(run.id)[0]).toMatchObject({
    canonicalUrl: jobUrl,
    resolutionReason: 'verified',
    resolutionAttempts: 1,
  });
  expect(service.get({ id: run.id }).stats).toMatchObject({
    newCandidates: 1,
    targetedSearches: 1,
    targetedPagesRead: 0,
  });
  const capture = repo.verifiedCapture(run.id, candidate.sourceId)!;
  const decisions = service.resolutionDiagnostics({
    id: run.id,
    sourceId: candidate.sourceId,
  }).attempts[0].searches[0].results;
  expect(decisions).toMatchObject([
    { url: browserUrl, disposition: 'not_opened', reason: 'accepted_earlier' },
    { url: jobUrl, disposition: 'accepted', captureId: capture.id },
    { disposition: 'not_opened', reason: 'accepted_earlier' },
  ]);
  expect(capture.rawReadPage).toMatchObject({
    status: null,
    providerId: 'ats-greenhouse',
    browserId: 'none',
    requestedUrl: jobUrl,
  });
  expect(evidence(candidate.id)).toMatchObject({
    captureId: capture.id,
    atsLookups: [{ provider: 'greenhouse', outcome: 'verified' }],
  });
  expect(
    storage.db.prepare('SELECT name, website_url FROM companies').all(),
  ).toEqual([{ name: 'Acme', website_url: null }]);
  expect(
    storage.db.prepare('SELECT * FROM company_job_sources').all(),
  ).toMatchObject([
    {
      type: 'ats_board',
      url: 'https://boards.greenhouse.io/acme',
      provider: 'greenhouse',
      board_identifier: 'acme',
    },
  ]);

  storage.close();
  storage = openStorage(dir);
  repo = new DiscoveryRunsRepository(storage.db);
  const resumed = new DiscoveryRunsService(
    repo,
    searches,
    () => new Date(now),
    undefined,
    undefined,
    inference,
  );
  const [extraction] = await resumed.retryExtraction({
    id: run.id,
    sourceId: candidate.sourceId,
  });
  expect(extraction).toMatchObject({
    status: 'extracted',
    captureId: capture.id,
  });
  expect(extraction.jd?.requiredSkills.map((skill) => skill.text)).toContain(
    'TypeScript',
  );
  expect(generate).toHaveBeenCalled();
  expect(repo.currentExtraction(run.id, candidate.sourceId)?.id).toBe(
    extraction.id,
  );
  expect(
    jdSource(repo.verifiedCapture(run.id, candidate.sourceId)!.rawReadPage),
  ).toContain(text);
  expect(storage.db.pragma('foreign_key_check')).toEqual([]);
});

it.each([
  [
    'greenhouse',
    'https://job-boards.greenhouse.io/stripe/jobs/8172510',
    greenhouseFixture,
    'Abuse Investigator',
    'Stripe',
  ],
  [
    'lever',
    leverFixture.hostedUrl,
    {
      ...leverFixture,
      description:
        leverFixture.description +
        '<p>As an Administrative Business Partner, you will be handling a variety of professional responsibilities, including calendaring, travel, and expenses.</p>',
    },
    'Administrative Business Partner',
    'Palantir',
  ],
  [
    'ashby',
    ashbyFixture.jobs[0].jobUrl!,
    ashbyFixture,
    ashbyFixture.jobs[0].title,
    'OpenAI',
  ],
  [
    'workable',
    'https://apply.workable.com/huggingface/j/81B46579FE',
    workableFixture,
    workableFixture.jobs[0].title,
    'Hugging Face',
  ],
])(
  'verifies and persists a supplied %s posting through the real capture repository',
  async (provider, url, data, title, company) => {
    const { service, run, readPage } = setup([url], async () => response(data));
    const candidate = admit(run.id, '12345678', title, company, null);
    complete(run.id);
    await service.resolve({ id: run.id });
    const capture = repo.verifiedCapture(run.id, candidate.sourceId)!;
    expect(capture).not.toBeNull();
    expect(jdSource(capture.rawReadPage)).toContain(title);
    expect(readPage).not.toHaveBeenCalled();
    expect(storage.db.prepare('SELECT name FROM companies').all()).toEqual([
      { name: company },
    ]);
    expect(
      storage.db
        .prepare('SELECT type, provider FROM company_job_sources')
        .all(),
    ).toEqual([{ type: 'ats_board', provider }]);
  },
);

it('resolves a Workable shortcode repeated across locations without browser fallback', async () => {
  const url = 'https://apply.workable.com/starling-bank/j/71AEFBB712';
  const title = 'Software Engineer II - Java - Engine by Starling';
  // Reduced synthetic JD with the observed board's two-location record shape.
  const description =
    '<p>Engine by Starling is hiring a Software Engineer II - Java. ' +
    'Responsibilities include developing reliable banking software and ' +
    'working with the engineering team. Requirements include Java, ' +
    'software development experience and clear communication.</p>';
  const board = {
    name: 'Starling Bank',
    jobs: ['London', 'Manchester'].map((city) => ({
      shortcode: '71AEFBB712',
      title,
      url: 'https://apply.workable.com/j/71AEFBB712',
      description,
      city,
      state: 'England',
      country: 'United Kingdom',
      locations: [{ city, region: 'England', country: 'United Kingdom' }],
    })),
  };
  const { service, run, readPage } = setup([url], async () => response(board));
  const candidate = admit(run.id, '12345678', title, 'Starling Bank');

  complete(run.id);
  await service.resolve({ id: run.id });

  const capture = repo.verifiedCapture(run.id, candidate.sourceId);

  expect(capture).not.toBeNull();
  expect(capture?.rawReadPage.providerId).toBe('ats-workable');
  expect(capture?.rawReadPage.text).toContain(
    'London, England, United Kingdom',
  );
  expect(capture?.rawReadPage.text).toContain(
    'Manchester, England, United Kingdom',
  );
  expect(evidence(candidate.id).atsLookups).toEqual([
    expect.objectContaining({ provider: 'workable', outcome: 'verified' }),
  ]);
  expect(readPage).not.toHaveBeenCalled();
});

it('tries ATS results in original order, continues after error/identity miss and stops at the first verified hit', async () => {
  const urls = [
    browserUrl,
    jobUrl.replace('/42', '/1'),
    jobUrl.replace('/42', '/2'),
    jobUrl,
    jobUrl.replace('/42', '/3'),
  ];
  const events: string[] = [];
  const transport = vi.fn<AtsTransport>(async (endpoint) => {
    events.push(endpoint);
    if (endpoint.endsWith('/1')) throw new AtsRetrievalError('ATS_HTTP_429');
    if (endpoint.endsWith('/2'))
      return response({
        ...job,
        id: 2,
        title: 'Accountant',
        absolute_url: urls[2],
      });
    return response(job);
  });
  const { service, run, readPage } = setup(urls, transport);
  const candidate = admit(run.id);
  complete(run.id);
  await service.resolve({ id: run.id });
  expect(events.map((url) => url.split('/').at(-1))).toEqual(['1', '2', '42']);
  expect(readPage).not.toHaveBeenCalled();
  expect(
    evidence(candidate.id).atsLookups.map(
      (item: { outcome: string }) => item.outcome,
    ),
  ).toEqual(['ATS_HTTP_429', 'identity_mismatch', 'verified']);
  const results = service.resolutionDiagnostics({
    id: run.id,
    sourceId: candidate.sourceId,
  }).attempts[0].searches[0].results;
  expect(
    results.every((item) => !['seen', 'reading'].includes(item.disposition)),
  ).toBe(true);
});

it('a later ATS hit overrides an earlier browser employer winner and ends further exploration', async () => {
  const { service, run, readPage, search } = setup((query) =>
    query.endsWith('careers') ? [jobUrl, browserUrl + '/later'] : [browserUrl],
  );
  const candidate = admit(run.id);
  complete(run.id);
  await service.resolve({ id: run.id });
  expect(repo.candidates(run.id)[0].canonicalUrl).toBe(jobUrl);
  expect(search).toHaveBeenCalledTimes(2);
  expect(readPage.mock.calls.map(([url]) => url)).toEqual([browserUrl]);
  const searchesMade = service.resolutionDiagnostics({
    id: run.id,
    sourceId: candidate.sourceId,
  }).attempts[0].searches;
  expect(searchesMade[0].results[0].disposition).toBe('rejected');
  expect(searchesMade[1].results[0].disposition).toBe('accepted');
  expect(
    storage.db.prepare('SELECT type FROM company_job_sources').all(),
  ).toEqual([{ type: 'ats_board' }]);
});

it('retains contradictory employer evidence even when the role title matches', async () => {
  const { service, run, readPage } = setup([jobUrl], async () =>
    response({
      ...job,
      company_name: 'Other Employer',
      content: `&lt;p&gt;${text.replace('Acme is hiring', 'Other Employer seeks')}&lt;/p&gt;`,
    }),
  );
  const candidate = admit(run.id);
  complete(run.id);
  await service.resolve({ id: run.id });

  expect(readPage).toHaveBeenCalledTimes(1);
  expect(evidence(candidate.id).atsLookups[0].outcome).toBe(
    'identity_mismatch',
  );
  expect(
    repo.verifiedCapture(run.id, candidate.sourceId)?.rawReadPage.providerId,
  ).toBe('fake');
});

it('preserves original fallback order/policy/budget and independently caps/deduplicates ATS attempts across searches', async () => {
  const urls = [
    'https://linkedin.com/jobs/view/12345678',
    browserUrl,
    jobUrl,
    jobUrl.replace('job-boards.', 'boards.') + '?alias=1',
    jobUrl.replace('/42', '/43'),
    jobUrl.replace('/42', '/44'),
  ];
  const events: string[] = [];
  const transport = vi.fn<AtsTransport>(async (endpoint) => {
    events.push(endpoint);
    throw new AtsRetrievalError('ATS_HTTP_500');
  });
  const { service, run, readPage } = setup(urls, transport, (config) => {
    config.run.maxPagesPerTargetedSearch = 2;
  });
  readPage.mockImplementation(async (url) => {
    events.push(url);
    return { ...browserPage(url), text: 'Browse all vacancies.' };
  });
  const candidate = admit(run.id);
  complete(run.id);
  await service.resolve({ id: run.id });
  expect(transport.mock.calls.map(([url]) => url.split('/').at(-1))).toEqual([
    '42',
    '43',
    '44',
  ]);
  expect(readPage.mock.calls.map(([url]) => url)).toEqual([
    browserUrl,
    urls[2],
    urls[3],
    urls[4],
  ]);
  expect(events.slice(0, 4)).toEqual([
    'https://boards-api.greenhouse.io/v1/boards/acme/jobs/42',
    'https://boards-api.greenhouse.io/v1/boards/acme/jobs/43',
    browserUrl,
    jobUrl,
  ]);
  expect(service.get({ id: run.id }).stats.targetedPagesRead).toBe(4);
  expect(repo.candidates(run.id)[0].canonicalUrl).toBeNull();
  const decisions = service.resolutionDiagnostics({
    id: run.id,
    sourceId: candidate.sourceId,
  }).attempts[0].searches;
  expect(decisions[0].results[0]).toMatchObject({
    disposition: 'not_opened',
    reason: 'policy',
  });
  expect(decisions[0].results[4]).toMatchObject({
    disposition: 'not_opened',
    reason: 'budget',
  });
});

it.each(['null', 'throw', 'verification'])(
  'falls back on %s capture/verification failure without consuming another candidate attempt',
  async (failure) => {
    const { service, run, readPage } = setup([jobUrl], async () =>
      response({
        ...job,
        title: failure === 'verification' ? 'Accountant' : job.title,
      }),
    );
    const candidate = admit(run.id);
    complete(run.id);
    if (failure === 'null') vi.spyOn(repo, 'capture').mockReturnValueOnce(null);
    if (failure === 'throw')
      vi.spyOn(repo, 'capture').mockImplementationOnce(() => {
        throw new Error('synthetic storage failure');
      });
    await service.resolve({ id: run.id });
    expect(readPage).toHaveBeenCalledTimes(1);
    expect(repo.candidates(run.id)[0]).toMatchObject({
      canonicalUrl: jobUrl,
      resolutionAttempts: 1,
    });
    expect(
      repo.verifiedCapture(run.id, candidate.sourceId)?.rawReadPage.providerId,
    ).toBe('fake');
  },
);

it.each(['cancel', 'deadline', 'persisted-status'])(
  'does not capture or perform fallback after ATS %s interruption',
  async (interruption) => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const transport = vi.fn<AtsTransport>(async () => {
      await pending;
      return response(job);
    });
    const { service, run, readPage } = setup([jobUrl, browserUrl], transport);
    const candidate = admit(run.id);
    if (interruption !== 'persisted-status') complete(run.id);
    const resolving =
      interruption === 'persisted-status'
        ? import('../src/main/modules/job-discovery/canonical-resolver').then(
            ({ CanonicalResolver }) =>
              new CanonicalResolver(
                repo,
                {
                  search: async () => result([jobUrl, browserUrl]),
                  readPage,
                },
                () => new Date(now),
                transport,
              ).resolveWithinRun(
                run,
                candidate.sourceId,
                now + 60_000,
                new AbortController().signal,
              ),
          )
        : service.resolve({ id: run.id });
    await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(1));
    if (interruption === 'cancel') service.cancel({ id: run.id });
    if (interruption === 'deadline')
      now += run.configSnapshot.run.deadlineMs + 1;
    if (interruption === 'persisted-status') complete(run.id);
    release();
    await resolving;
    expect(repo.candidates(run.id)[0].canonicalUrl).toBeNull();
    expect(repo.captures(run.id, candidate.sourceId)).toEqual([]);
    expect(readPage).not.toHaveBeenCalled();
    expect(storage.db.prepare('SELECT * FROM companies').all()).toEqual([]);
    expect(
      storage.db.prepare('SELECT * FROM company_job_sources').all(),
    ).toEqual([]);
    const detail = service.resolutionDiagnostics({
      id: run.id,
      sourceId: candidate.sourceId,
    });
    expect(
      detail.attempts[0].searches[0].results.every(
        (item) => !['seen', 'reading'].includes(item.disposition),
      ),
    ).toBe(true);
  },
);

it('shares full boards across explicit candidates but never across retries or independent runs', async () => {
  const url = ashbyFixture.jobs[0].jobUrl!;
  const transport = vi.fn<AtsTransport>(async () => response({ jobs: [] }));
  const { service, run, readPage } = setup([url], transport);
  readPage.mockImplementation(async (url) => ({
    ...browserPage(url),
    text: 'Search jobs.',
  }));
  const first = admit(run.id);
  admit(run.id, '87654321', 'Developer Intern');
  complete(run.id);
  await service.resolve({ id: run.id });
  expect(transport).toHaveBeenCalledTimes(1);
  await service.retryResolution({ id: run.id, sourceId: first.sourceId });
  expect(transport).toHaveBeenCalledTimes(2);
  const other = setup([url], transport);
  other.readPage.mockImplementation(async (url) => ({
    ...browserPage(url),
    text: 'Search jobs.',
  }));
  admit(other.run.id, '99999999', 'Other Intern');
  complete(other.run.id);
  await other.service.resolve({ id: other.run.id });
  expect(transport).toHaveBeenCalledTimes(3);
});

it('owns full-board reuse at the coordinator lifecycle and releases it on completion', async () => {
  const firstUrl = 'https://apply.workable.com/acme/j/1111111111';
  const secondUrl = 'https://apply.workable.com/acme/j/2222222222';
  const board = {
    name: 'Acme',
    jobs: [
      {
        shortcode: '1111111111',
        title: 'Software Intern',
        url: firstUrl,
        description: `<p>${text}</p>`,
      },
      {
        shortcode: '2222222222',
        title: 'Developer Intern',
        url: secondUrl,
        description: `<p>${text.replace('Software Intern', 'Developer Intern')}</p>`,
      },
    ],
  };
  const transport = vi.fn<AtsTransport>(async () => response(board));
  const { inference } = model();
  const { service, run, search, readPage } = setup(
    [],
    transport,
    (config) => {
      config.intent.targetRoles = ['Software Intern', 'Developer Intern'];
      config.query.maxQueries = 1;
    },
    inference,
  );
  search.mockImplementation(async (query) => {
    if (query.includes('Acme'))
      return result([query.startsWith('Software') ? firstUrl : secondUrl]);
    return result(['https://linkedin.com/jobs/search/']);
  });
  readPage.mockImplementation(async () =>
    collectionPage(['Software Intern', 'Developer Intern']),
  );
  const clear = vi.spyOn(AtsLookup.prototype, 'clear');
  const observeCompany = vi.spyOn(repo.companies, 'observe');
  service.executeWorkflow({ id: run.id });
  await vi.waitFor(() => expect(service.isActive()).toBe(false));
  expect(service.get({ id: run.id }).status).toBe('completed');
  expect(repo.candidates(run.id)).toHaveLength(2);
  for (const candidate of repo.candidates(run.id)) {
    expect(repo.verifiedCapture(run.id, candidate.sourceId)).not.toBeNull();
    expect(repo.currentExtraction(run.id, candidate.sourceId)?.status).toBe(
      'extracted',
    );
  }
  expect(transport).toHaveBeenCalledTimes(1);
  expect(clear).toHaveBeenCalledTimes(1);
  expect(observeCompany).toHaveBeenCalledTimes(2);
  expect(storage.db.prepare('SELECT name FROM companies').all()).toEqual([
    { name: 'Acme' },
  ]);
  expect(
    storage.db.prepare('SELECT url FROM company_job_sources').all(),
  ).toEqual([{ url: 'https://apply.workable.com/acme' }]);
  expect(readPage.mock.calls.map(([url]) => url)).toEqual([
    'https://linkedin.com/jobs/search/',
  ]);
  expect(service.get({ id: run.id }).stats.targetedPagesRead).toBe(0);
});

it.each(['cancelled', 'failed'])(
  'releases the coordinator cache after a %s lifecycle',
  async (outcome) => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const transport = vi.fn<AtsTransport>(async () => {
      if (outcome === 'cancelled') await pending;
      return response({ jobs: [] });
    });
    const { service, run, search, readPage } = setup(
      [],
      transport,
      (config) => {
        config.query.maxQueries = 1;
      },
    );
    search.mockImplementation(async (query) =>
      result([
        query.includes('Acme')
          ? 'https://apply.workable.com/acme/j/1111111111'
          : 'https://linkedin.com/jobs/search/',
      ]),
    );
    readPage.mockImplementation(async (url) =>
      url.includes('/jobs/search')
        ? collectionPage(['Software Intern'])
        : { ...browserPage(url), text: 'Browse all vacancies.' },
    );
    const clear = vi.spyOn(AtsLookup.prototype, 'clear');
    if (outcome === 'failed')
      vi.spyOn(repo, 'finish').mockImplementationOnce(() => {
        throw new Error('synthetic coordinator failure');
      });

    service.executeWorkflow({ id: run.id });
    await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(1));
    if (outcome === 'cancelled') {
      service.cancel({ id: run.id });
      release();
    }
    await vi.waitFor(() => expect(service.isActive()).toBe(false));
    expect(service.get({ id: run.id }).status).toBe(outcome);
    expect(clear).toHaveBeenCalledTimes(1);
  },
);

it.each([
  ['404', () => new Response('', { status: 404 })],
  ['429', () => new Response('', { status: 429 })],
  ['503', () => new Response('', { status: 503 })],
  ['invalid JSON', () => new Response('{')],
  ['invalid envelope', () => new Response('{"jobs":null}')],
  [
    'oversized',
    () =>
      new Response('{}', {
        headers: { 'content-length': String(ATS_MAX_RESPONSE_BYTES + 1) },
      }),
  ],
  [
    'unsafe redirect',
    () =>
      new Response('', {
        status: 302,
        headers: { location: 'https://127.0.0.1/job' },
      }),
  ],
  [
    'network failure',
    () => {
      throw new Error('offline network failure');
    },
  ],
])(
  'retains browser fallback after a real bounded transport %s error',
  async (_, reply) => {
    const fetcher = vi.fn<typeof fetch>(async () => reply());
    const transport = createAtsTransport(fetcher, async () => [
      { address: '8.8.8.8' },
    ]);
    const url =
      'https://jobs.ashbyhq.com/acme/8fb1615c-34bf-47c4-a1d1-b7b2f836bbd3';
    const { service, run, readPage } = setup(
      [url, browserUrl],
      transport,
      (config) => {
        config.run.maxTargetedSearchesPerCandidate = 1;
      },
    );
    admit(run.id);
    complete(run.id);
    await service.resolve({ id: run.id });
    expect(repo.candidates(run.id)[0].canonicalUrl).toBe(browserUrl);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(readPage.mock.calls.map(([url]) => url)).toEqual([url, browserUrl]);
    expect(service.get({ id: run.id }).stats.targetedPagesRead).toBe(2);
  },
);

it.each([1, 2] as const)(
  'keeps ATS retrieval inside the coordinator %s-operation ceiling',
  async (maxOperations) => {
    let active = 0;
    let peak = 0;
    const countOperation = async <T>(value: T): Promise<T> => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active--;
      return value;
    };
    const transport = vi.fn<AtsTransport>(async () =>
      countOperation(response(job)),
    );
    const { inference } = model();
    const { service, run, search, readPage } = setup(
      [],
      transport,
      (config) => {
        config.run.maxConcurrentWebOperations = maxOperations;
        config.query.maxQueries = 2;
        config.intent.targetRoles = ['Software Intern', 'Developer Intern'];
      },
      inference,
    );
    search.mockImplementation(async (query) =>
      countOperation(
        result([
          query.includes('Acme') ? jobUrl : 'https://linkedin.com/jobs/search/',
        ]),
      ),
    );
    readPage.mockImplementation(async () =>
      countOperation(collectionPage(['Software Intern'])),
    );

    service.executeWorkflow({ id: run.id });
    await vi.waitFor(() => expect(service.isActive()).toBe(false));
    expect(service.get({ id: run.id }).status).toBe('completed');
    expect(transport).toHaveBeenCalledTimes(1);
    expect(peak).toBeLessThanOrEqual(maxOperations);
  },
);

it.each([0, 1])(
  'considers only the original first twenty results with page budget %s',
  async (budget) => {
    const transport = vi.fn<AtsTransport>(async () => response(job));
    const { service, run } = setup(
      [
        ...Array.from({ length: 20 }, (_, index) => `${browserUrl}/${index}`),
        jobUrl,
      ],
      transport,
      (config) => {
        config.run.maxPagesPerTargetedSearch = budget;
      },
    );
    admit(run.id);
    complete(run.id);
    await service.resolve({ id: run.id });
    expect(transport).not.toHaveBeenCalled();
    expect(
      storage.db
        .prepare('SELECT count(*) AS n FROM job_resolution_results')
        .get(),
    ).toEqual({ n: 40 });
  },
);

it('honors a zero ATS/page budget even when the first result is supported', async () => {
  const transport = vi.fn<AtsTransport>(async () => response(job));
  const { service, run, readPage } = setup([jobUrl], transport, (config) => {
    config.run.maxPagesPerTargetedSearch = 0;
  });
  admit(run.id);
  complete(run.id);
  await service.resolve({ id: run.id });

  expect(transport).not.toHaveBeenCalled();
  expect(readPage).not.toHaveBeenCalled();
  expect(repo.candidates(run.id)[0].canonicalUrl).toBeNull();
});

it('registers employer origins only after committing the individual canonical listing', async () => {
  const transport = vi.fn<AtsTransport>();
  const { service, run, search, readPage } = setup([browserUrl], transport);
  admit(run.id);
  complete(run.id);
  const observe = vi.spyOn(repo.companies, 'observe');

  await service.resolve({ id: run.id });

  expect(repo.candidates(run.id)[0]).toMatchObject({
    canonicalUrl: browserUrl,
    resolutionReason: 'verified',
    resolutionAttempts: 1,
  });
  expect(observe).toHaveBeenCalledTimes(1);
  expect(search).toHaveBeenCalledTimes(2);
  expect(readPage).toHaveBeenCalledTimes(1);
  expect(transport).not.toHaveBeenCalled();
  expect(
    storage.db.prepare('SELECT name, website_url FROM companies').all(),
  ).toEqual([{ name: 'Acme', website_url: null }]);
  const [source] = storage.db
    .prepare('SELECT * FROM company_job_sources')
    .all();
  expect(source).toMatchObject({
    type: 'careers_site',
    url: 'https://careers.acme.com',
    provider: null,
    board_identifier: null,
  });

  now += 1000;
  const other = setup([browserUrl + '/another-listing'], transport);
  admit(other.run.id, '87654321');
  complete(other.run.id);
  await other.service.resolve({ id: other.run.id });

  expect(storage.db.prepare('SELECT * FROM company_job_sources').all()).toEqual(
    [{ ...(source as object), last_verified_at: new Date(now).toISOString() }],
  );
  expect(repo.candidates(other.run.id)[0].canonicalUrl).toBe(
    browserUrl + '/another-listing',
  );
});

it.each(['persistence', 'extraction'])(
  'isolates registry %s failure after the original candidate has succeeded',
  async (failure) => {
    const transport = vi.fn<AtsTransport>(async () => response(job));
    const { service, run, search, readPage } = setup([jobUrl], transport);
    admit(run.id);
    complete(run.id);

    const recordResult = repo.resolutionResult.bind(repo);
    let committedCandidates: ReturnType<typeof repo.candidates> = [];
    vi.spyOn(repo, 'resolutionResult').mockImplementation((...args) => {
      const recorded = recordResult(...args);
      committedCandidates = repo.candidates(run.id);

      return recorded;
    });

    if (failure === 'persistence') {
      storage.db.exec(`
        CREATE TRIGGER fail_registry_source
        BEFORE INSERT ON company_job_sources
        BEGIN SELECT RAISE(ABORT, 'synthetic storage failure'); END;
      `);
    } else {
      vi.spyOn(greenhouse, 'boardSource').mockImplementation(() => {
        throw new Error('synthetic metadata failure');
      });
    }

    const returnedCandidates = await service.resolve({ id: run.id });

    expect(returnedCandidates).toEqual(committedCandidates);
    expect(repo.candidates(run.id)[0]).toMatchObject({
      canonicalUrl: jobUrl,
      resolutionReason: 'verified',
      resolutionAttempts: 1,
    });
    expect(search).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(readPage).not.toHaveBeenCalled();
    expect(storage.db.prepare('SELECT * FROM companies').all()).toEqual([]);
    expect(
      storage.db.prepare('SELECT * FROM company_job_sources').all(),
    ).toEqual([]);
    expect(
      storage.db
        .prepare(
          `SELECT module_id, operation, outcome, error_code FROM operation_runs`,
        )
        .all(),
    ).toEqual([
      {
        module_id: 'job-discovery',
        operation: 'company-registry.observe',
        outcome: 'failure',
        error_code: 'COMPANY_REGISTRY_FAILED',
      },
    ]);
    const candidate = repo.candidates(run.id)[0];
    const diagnostics = service.resolutionDiagnostics({
      id: run.id,
      sourceId: candidate.sourceId,
    });
    expect(diagnostics.attempts[0].searches[0].results[0].disposition).toBe(
      'accepted',
    );
  },
);

it('keeps canonical output, attempts and statistics unchanged by a registry failure', async () => {
  const resolve = async (fail: boolean) => {
    const { service, run } = setup([jobUrl]);
    admit(run.id, fail ? '87654321' : '12345678');
    complete(run.id);
    if (fail) {
      vi.spyOn(repo.companies, 'observe').mockImplementationOnce(() => {
        throw new Error('synthetic failure');
      });
    }
    await service.resolve({ id: run.id });
    const candidate = repo.candidates(run.id)[0];
    return {
      canonicalUrl: candidate.canonicalUrl,
      resolutionReason: candidate.resolutionReason,
      resolutionAttempts: candidate.resolutionAttempts,
      stats: service.get({ id: run.id }).stats,
    };
  };

  expect(await resolve(true)).toEqual(await resolve(false));
});

it.each([
  'brand-only',
  'unverified-name',
  'unknown-third-party',
  'unsupported-ats',
  'incomplete-ats',
])(
  'skips a %s observation while retaining accepted candidate behavior',
  async (kind) => {
    const sourceUrls: Record<string, string> = {
      'unknown-third-party': 'https://unknown-ats.example/jobs/42',
      'unsupported-ats': 'https://acme.myworkdayjobs.com/jobs/42',
      'incomplete-ats': jobUrl,
    };
    const url = sourceUrls[kind] ?? browserUrl;
    const { service, run, readPage } = setup([url]);
    admit(
      run.id,
      '12345678',
      'Software Intern',
      kind === 'brand-only' ? 'Acme LLC' : 'Acme',
    );
    complete(run.id);
    if (kind === 'unverified-name') {
      readPage.mockImplementation(async (url) => ({
        ...browserPage(url),
        text: text.replace('Acme is hiring', 'We are hiring'),
      }));
    }
    if (kind === 'incomplete-ats') {
      vi.spyOn(greenhouse, 'boardSource').mockReturnValue(null);
    }

    await service.resolve({ id: run.id });

    expect(repo.candidates(run.id)[0]).toMatchObject({
      canonicalUrl: url,
      resolutionReason: 'verified',
      resolutionAttempts: 1,
    });
    expect(storage.db.prepare('SELECT * FROM companies').all()).toEqual([]);
    expect(
      storage.db.prepare('SELECT * FROM company_job_sources').all(),
    ).toEqual([]);
  },
);

it.each(['rejected', 'invalid-url', 'failed'])(
  'creates no observations for a %s resolution',
  async (kind) => {
    const url =
      kind === 'invalid-url' ? 'ftp://careers.acme.com/job' : browserUrl;
    const { service, run, search, readPage } = setup([url]);
    admit(run.id);
    complete(run.id);
    readPage.mockImplementation(async (url) => ({
      ...browserPage(url),
      text: 'Browse jobs.',
    }));

    if (kind === 'failed')
      search.mockRejectedValue(new Error('synthetic web failure'));

    await service.resolve({ id: run.id });

    expect(repo.candidates(run.id)[0].canonicalUrl).toBeNull();
    expect(storage.db.prepare('SELECT * FROM companies').all()).toEqual([]);
    expect(
      storage.db.prepare('SELECT * FROM company_job_sources').all(),
    ).toEqual([]);
  },
);
