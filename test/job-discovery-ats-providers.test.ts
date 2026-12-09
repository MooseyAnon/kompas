import { afterEach, expect, it, vi } from 'vitest';
import greenhouseFixture from './fixtures/ats-greenhouse.json';
import leverFixture from './fixtures/ats-lever.json';
import ashbyFixture from './fixtures/ats-ashby.json';
import workableFixture from './fixtures/ats-workable.json';
import {
  AtsLookup,
  atsCapture,
  atsTarget,
} from '../src/main/modules/job-discovery/ats-lookup';
import { identityKey } from '../src/main/modules/job-discovery/collectors/ats-shared';
import {
  ATS_MAX_RESPONSE_BYTES,
  AtsRetrievalError,
  createAtsTransport,
  type AtsTransport,
} from '../src/main/modules/job-discovery/ats-transport';
import { pageReadResultSchema } from '../src/shared/contracts';

const greenhouseUrl = 'https://job-boards.greenhouse.io/stripe/jobs/8172510';
const leverUrl = leverFixture.hostedUrl;
const ashbyUrl = ashbyFixture.jobs[0].jobUrl!;
const workableUrl = 'https://apply.workable.com/huggingface/j/81B46579FE';
const options = () => ({
  signal: new AbortController().signal,
  deadline: Date.now() + 60_000,
});
const target = (url: string) => {
  const found = atsTarget(url);
  expect(found).not.toBeNull();
  return found!;
};
const response = (data: unknown) => ({
  data,
  bytes: JSON.stringify(data).length,
});
const parse = async (url: string, data: unknown) =>
  new AtsLookup(async () => response(data)).lookup(target(url), options());

afterEach(() => vi.useRealTimers());

it.each([
  [
    greenhouseUrl,
    'https://boards-api.greenhouse.io/v1/boards/stripe/jobs/8172510',
  ],
  [
    leverUrl,
    'https://api.lever.co/v0/postings/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd',
  ],
  [
    leverUrl.replace('jobs.lever', 'jobs.eu.lever') + '/apply/?x=1#form',
    'https://api.eu.lever.co/v0/postings/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd',
  ],
  [
    ashbyUrl + '/application/?x=1#form',
    'https://api.ashbyhq.com/posting-api/job-board/openai?includeCompensation=true',
  ],
  [
    workableUrl + '/apply/?x=1#form',
    'https://apply.workable.com/api/v1/widget/accounts/huggingface?details=true',
  ],
])('constructs a strict endpoint for %s', (url, endpoint) => {
  const found = target(url);
  expect(found.provider.endpoint(found.identity)).toBe(endpoint);
});

it.each([
  'http://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd',
  leverUrl.replace('jobs.lever.co', 'jobs.lever.co.evil.example'),
  leverUrl.replace('jobs.lever.co', 'eviljobs.lever.co'),
  leverUrl.replace('https://', 'https://user:password@'),
  leverUrl.replace('/palantir/', '/palantir%2Fother/'),
  leverUrl + '/anything',
  leverUrl.replace('6ed76ce8-4156-4b60-b120-403538bd66cd', '-'.repeat(36)),
  'https://boards.greenhouse.io/stripe/jobs/0',
  'https://boards.greenhouse.io/stripe/jobs/99999999999999999',
  'https://boards.greenhouse.io/stripe',
  'https://stripe.com/jobs/search?gh_jid=8172510',
  'https://apply.workable.com/j/81B46579FE',
  'https://apply.workable.com/huggingface/j/wrong',
  'https://jobs.ashbyhq.com/openai',
  'https://api.ashbyhq.com/posting-api/job-board/openai',
  'https://127.0.0.1/board/jobs/123',
  'not a URL',
])('rejects unsupported or hostile recognition: %s', (url) => {
  expect(atsTarget(url)).toBeNull();
});

it('deduplicates legacy Greenhouse aliases, numeric forms and query/fragment variants', () => {
  const alias = target(
    'https://boards.greenhouse.io/stripe/jobs/08172510/?x=1#x',
  );
  expect(identityKey(alias.identity)).toBe(
    identityKey(target(greenhouseUrl).identity),
  );
  expect(identityKey(target(leverUrl).identity)).not.toBe(
    identityKey(
      target(leverUrl.replace('jobs.lever', 'jobs.eu.lever')).identity,
    ),
  );
});

it('maps the supplied Greenhouse public ID, metadata and one entity layer', async () => {
  const job = (await parse(greenhouseUrl, greenhouseFixture))!;
  expect(job).toMatchObject({
    provider: 'greenhouse',
    board: 'stripe',
    jobId: '8172510',
    title: 'Abuse Investigator',
    url: greenhouseFixture.absolute_url,
    company: 'Stripe',
    locations: ['Seattle, San Francisco, New York City'],
    metadata: {
      departments: ['8611 Security Analytics'],
      first_published: greenhouseFixture.first_published,
      updated_at: greenhouseFixture.updated_at,
    },
  });
  expect(job.html).toContain('<h3><strong>Responsibilities</strong></h3>');
  expect(job.text).toContain('Responsibilities\nStreamline incident response');

  // Synthetic nested entities distinguish outer decoding from inner HTML parsing.
  const nested = (await parse(greenhouseUrl, {
    ...greenhouseFixture,
    content: '&lt;p&gt;Python &amp;amp; SQL &amp;lt;safe&amp;gt;&lt;/p&gt;',
  }))!;
  expect(nested.html).toBe('<p>Python &amp; SQL &lt;safe&gt;</p>');
  expect(nested.text).toBe('Python & SQL <safe>');
});

it('reconstructs Lever lists in order without duplicating opening/body', async () => {
  const job = (await parse(leverUrl, leverFixture))!;
  expect(job).toMatchObject({
    jobId: leverFixture.id,
    title: leverFixture.text,
    url: leverUrl,
    locations: ['Singapore, Singapore'],
    metadata: {
      team: 'Administrative',
      employmentType: 'Full-time',
      workplaceType: 'hybrid',
      createdAtEpochMs: 1786469891368,
    },
  });
  expect(job.company).toBeUndefined();
  expect(job.text.match(/A World-Changing Company/g)).toHaveLength(1);
  const fragments = [
    'A World-Changing Company',
    'The Role',
    'Administrative Business Partner (Foundry)',
    'Provide administrative support',
    'What We Value',
    'What We Require',
    'At least three years',
    'Palantir is particularly interested',
  ];
  const positions = fragments.map((fragment) => job.text.indexOf(fragment));
  expect(positions.every((position) => position >= 0)).toBe(true);
  expect(positions).toEqual([...positions].sort((a, b) => a - b));

  const fallback = await parse(leverUrl, { ...leverFixture, description: '' });
  expect(fallback?.text).toBe(job.text);
  const multiple = await parse(leverUrl, {
    ...leverFixture,
    categories: {
      ...leverFixture.categories,
      allLocations: ['London', 'Paris'],
    },
  });
  expect(multiple?.locations).toEqual([
    'Singapore, Singapore',
    'London',
    'Paris',
  ]);
});

it('preserves Ashby plain text, Hybrid precedence and typed compensation', async () => {
  const job = (await parse(ashbyUrl, ashbyFixture))!;
  expect(job).toMatchObject({
    jobId: ashbyFixture.jobs[0].id,
    title: 'Technical Program Manager, Compute Infrastructure',
    url: ashbyUrl,
    text: ashbyFixture.jobs[0].descriptionPlain,
    metadata: {
      workplaceType: 'Hybrid',
      publishedAt: ashbyFixture.jobs[0].publishedAt,
      compensation: {
        components: [
          {
            type: 'Salary',
            currency: 'USD',
            interval: '1 YEAR',
            min: 207000,
            max: 285000,
          },
          { type: 'EquityCashValue', currency: 'USD', interval: '1 YEAR' },
        ],
      },
    },
  });
  expect(job.company).toBeUndefined();
  const variants = {
    ...ashbyFixture.jobs[0],
    workplaceType: null,
    isRemote: null,
  };
  const nullable = await parse(ashbyUrl, { jobs: [variants] });
  expect(nullable?.metadata.workplaceType).toBeUndefined();
  const privateCompensation = await parse(ashbyUrl, {
    jobs: [{ ...variants, shouldDisplayCompensationOnJobPostings: false }],
  });
  expect(privateCompensation?.metadata.compensation).toBeUndefined();
  const derived = await parse(ashbyUrl, {
    jobs: [{ ...variants, descriptionPlain: undefined }],
  });
  expect(derived?.text).toContain(
    'About the Role\nAs a Technical Program Manager',
  );
});

it('keeps Workable company metadata separate from the exact shortcode JD', async () => {
  const job = (await parse(workableUrl, workableFixture))!;
  expect(job).toMatchObject({
    title: workableFixture.jobs[0].title,
    jobId: '81B46579FE',
    url: 'https://apply.workable.com/j/81B46579FE',
    company: 'Hugging Face',
    locations: ['Paris, Île-de-France, France'],
    metadata: {
      telecommuting: true,
      published_on: '2026-05-29',
      created_at: '2026-05-29',
    },
  });
  expect(job.text).not.toContain(workableFixture.description);
  expect(job.text).toContain('1 million datasets & 1.5 million Gradio apps');
  const fallback = await parse(workableUrl, {
    ...workableFixture,
    jobs: [
      {
        ...workableFixture.jobs[0],
        locations: [],
        url: '',
        employment_type: '',
      },
    ],
  });
  expect(fallback?.locations).toEqual(job.locations);
  expect(fallback?.url).toBe(job.url);
  expect(fallback?.metadata.employmentType).toBeUndefined();
});

it('merges Workable location variants and identical duplicates', async () => {
  const first = workableFixture.jobs[0];
  const second = {
    ...first,
    city: 'London',
    state: 'England',
    country: 'United Kingdom',
    locations: [],
  };
  const board = {
    ...workableFixture,
    jobs: [first, second, first],
  };

  const job = await parse(workableUrl, board);

  expect(job?.locations).toEqual([
    'Paris, Île-de-France, France',
    'London, England, United Kingdom',
  ]);
  expect(job?.html).toBe(first.description);
  expect(job?.url).toBe(first.url);

  const reversed = await parse(workableUrl, {
    ...board,
    jobs: [second, first, first],
  });

  expect(reversed).toEqual({
    ...job,
    locations: [...job!.locations].reverse(),
  });
});

it('uses the first Workable description without requiring identical HTML', async () => {
  const first = workableFixture.jobs[0];
  const second = { ...first, description: '<p>Different description</p>' };

  const job = await parse(workableUrl, {
    ...workableFixture,
    jobs: [first, second],
  });

  expect(job?.html).toBe(first.description);
});

it.each([
  ['title', { title: 'Different role' }],
  ['URL', { url: 'https://apply.workable.com/j/0000000000' }],
  ['hidden status', { hidden: true }],
  ['missing description', { description: undefined }],
  ['malformed title', { title: { value: 'Different role' } }],
])(
  'rejects Workable shortcode variants with conflicting %s',
  async (_, fields) => {
    const first = workableFixture.jobs[0];
    const variants = [first, { ...first, ...fields }];

    for (const jobs of [variants, [...variants].reverse()]) {
      expect(await parse(workableUrl, { ...workableFixture, jobs })).toBeNull();
    }
  },
);

it.each([
  ['wrong individual ID', greenhouseUrl, { ...greenhouseFixture, id: 1 }],
  [
    'malformed individual ID',
    greenhouseUrl,
    { ...greenhouseFixture, id: { valueOf: null, toString: null } },
  ],
  ['wrong Lever ID', leverUrl, { ...leverFixture, id: 'other' }],
  ['missing job', ashbyUrl, { jobs: [] }],
  [
    'duplicate job',
    ashbyUrl,
    { jobs: [ashbyFixture.jobs[0], ashbyFixture.jobs[0]] },
  ],
  [
    'unlisted job',
    ashbyUrl,
    { jobs: [{ ...ashbyFixture.jobs[0], isListed: false }] },
  ],
  [
    'hidden job',
    workableUrl,
    { jobs: [{ ...workableFixture.jobs[0], hidden: true }] },
  ],
  [
    'uses shortcode not code',
    workableUrl,
    {
      jobs: [{ ...workableFixture.jobs[0], shortcode: '', code: '81B46579FE' }],
    },
  ],
  [
    'missing matching description',
    ashbyUrl,
    { jobs: [{ id: ashbyFixture.jobs[0].id }] },
  ],
  [
    'empty JD',
    greenhouseUrl,
    { ...greenhouseFixture, content: '&lt;p&gt; &lt;/p&gt;' },
  ],
  [
    'unsafe URL',
    leverUrl,
    { ...leverFixture, hostedUrl: 'https://127.0.0.1/job' },
  ],
  [
    'credential URL',
    leverUrl,
    {
      ...leverFixture,
      hostedUrl: leverUrl.replace('https://', 'https://user:pass@'),
    },
  ],
  [
    'API is not canonical',
    leverUrl,
    { ...leverFixture, hostedUrl: 'https://api.lever.co/v0/postings/board/id' },
  ],
  [
    'conflicting canonical job',
    leverUrl,
    { ...leverFixture, hostedUrl: leverUrl.replace('/palantir/', '/other/') },
  ],
  [
    'lookalike canonical host',
    leverUrl,
    {
      ...leverFixture,
      hostedUrl: leverUrl.replace(
        'jobs.lever.co',
        'jobs.lever.co.evil.example',
      ),
    },
  ],
  [
    'malformed Lever list',
    leverUrl,
    { ...leverFixture, lists: [{ text: 'Requirements', content: null }] },
  ],
  ['malformed lists field', leverUrl, { ...leverFixture, lists: {} }],
  [
    'active markup is not JD text',
    greenhouseUrl,
    {
      ...greenhouseFixture,
      content: '&lt;script&gt;Responsibilities do not execute()&lt;/script&gt;',
    },
  ],
  [
    'aggregator canonical',
    greenhouseUrl,
    { ...greenhouseFixture, absolute_url: 'https://indeed.com/viewjob?jk=123' },
  ],
])('returns a normal miss for synthetic %s', async (_, url, data) => {
  expect(await parse(url, data)).toBeNull();
});

it('creates a truthful, schema-valid capture from a selected posting only', async () => {
  const job = (await parse(ashbyUrl, ashbyFixture))!;
  const capture = atsCapture(
    job,
    ashbyUrl,
    target(ashbyUrl).provider.endpoint(job),
  )!;
  expect(pageReadResultSchema.safeParse(capture).success).toBe(true);
  expect(capture).toMatchObject({
    status: null,
    browserId: 'none',
    providerId: 'ats-ashby',
  });
  expect(capture.text).toContain('"type": "EquityCashValue"');
  expect(capture.text).not.toContain('Research Engineer');
});

it('tolerates missing availability flags and malformed unrelated records without substituting another job', async () => {
  const valid = { ...ashbyFixture.jobs[0], isListed: undefined };
  const data = { jobs: [null, 'malformed', { id: 'other' }, valid] };
  expect((await parse(ashbyUrl, data))?.jobId).toBe(valid.id);
  expect(await parse(ashbyUrl, { jobs: data.jobs.slice(0, 3) })).toBeNull();
});

it('caches successful full boards, including empty boards; matching stays candidate-specific', async () => {
  const transport = vi.fn(async () => response(ashbyFixture));
  const scope = new AtsLookup(transport);
  await scope.lookup(target(ashbyUrl), options());
  const incomplete = target(
    ashbyUrl.replace(ashbyFixture.jobs[0].id, ashbyFixture.jobs[1].id),
  );
  expect(await scope.lookup(incomplete, options())).toBeNull();
  expect(transport).toHaveBeenCalledTimes(1);
  scope.clear();
  await scope.lookup(target(ashbyUrl), options());
  expect(transport).toHaveBeenCalledTimes(2);

  const empty = vi.fn(async () => response({ jobs: [] }));
  const emptyScope = new AtsLookup(empty);
  expect(await emptyScope.lookup(target(workableUrl), options())).toBeNull();
  expect(await emptyScope.lookup(target(workableUrl), options())).toBeNull();
  expect(empty).toHaveBeenCalledTimes(1);
});

it('isolates provider/board/region keys and never caches individual postings', async () => {
  const transport = vi.fn<AtsTransport>(async () => response({ jobs: [] }));
  const scope = new AtsLookup(transport);
  for (const url of [
    ashbyUrl,
    ashbyUrl.replace('/openai/', '/other/'),
    workableUrl,
    leverUrl,
    leverUrl,
    leverUrl.replace('jobs.lever', 'jobs.eu.lever'),
  ])
    await scope.lookup(target(url), options());
  expect(transport).toHaveBeenCalledTimes(6);
  expect(new Set(transport.mock.calls.map(([url]) => url)).size).toBe(5);
});

it.each([null, [], {}, { jobs: null }])(
  'does not cache a malformed board envelope: %j',
  async (data) => {
    const transport = vi.fn(async () => response(data));
    const scope = new AtsLookup(transport);
    await expect(scope.lookup(target(ashbyUrl), options())).rejects.toThrow(
      'ATS_INVALID_BOARD',
    );
    await expect(scope.lookup(target(ashbyUrl), options())).rejects.toThrow(
      'ATS_INVALID_BOARD',
    );
    expect(transport).toHaveBeenCalledTimes(2);
  },
);

it('does not cache failed, cancelled or late requests, and evicts within the byte budget', async () => {
  let now = 1;
  const controller = new AbortController();
  const transport = vi.fn(async () => response({ jobs: [] }));
  transport.mockRejectedValueOnce(new Error('network'));
  const scope = new AtsLookup(transport, () => now);
  await expect(scope.lookup(target(ashbyUrl), options())).rejects.toThrow(
    'network',
  );
  transport.mockImplementationOnce(async () => {
    controller.abort();
    return response({ jobs: [] });
  });
  await expect(
    scope.lookup(target(ashbyUrl), {
      signal: controller.signal,
      deadline: 100,
    }),
  ).rejects.toThrow();
  transport.mockImplementationOnce(async () => {
    now = 100;
    return response({ jobs: [] });
  });
  await expect(
    scope.lookup(target(ashbyUrl), {
      signal: new AbortController().signal,
      deadline: 100,
    }),
  ).rejects.toThrow('ATS_DEADLINE');
  now = 1;
  transport.mockImplementation(async () => ({
    data: { jobs: [] },
    bytes: ATS_MAX_RESPONSE_BYTES,
  }));
  for (let index = 0; index < 5; index++) {
    await scope.lookup(
      target(ashbyUrl.replace('/openai/', `/board${index}/`)),
      options(),
    );
  }
  await scope.lookup(
    target(ashbyUrl.replace('/openai/', '/board0/')),
    options(),
  );
  expect(transport).toHaveBeenCalledTimes(9);
});

const publicDns = async () => [{ address: '8.8.8.8' }];

it.each([404, 429, 500, 503, 302])(
  'rejects HTTP %s without redirects or retries',
  async (status) => {
    const fetcher = vi.fn<typeof fetch>(
      async () => new Response('', { status }),
    );
    const transport = createAtsTransport(fetcher, publicDns);
    await expect(
      transport('https://api.lever.co/v0/postings/board/id', options()),
    ).rejects.toThrow(`ATS_HTTP_${status}`);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][1]).toMatchObject({ redirect: 'error' });
  },
);

it('rejects invalid JSON and both declared and streamed oversized bodies before parsing', async () => {
  for (const body of [
    new Response('{'),
    new Response('{}', {
      headers: { 'content-length': String(ATS_MAX_RESPONSE_BYTES + 1) },
    }),
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(ATS_MAX_RESPONSE_BYTES));
          controller.enqueue(new Uint8Array(1));
          controller.close();
        },
      }),
    ),
  ]) {
    const transport = createAtsTransport(async () => body, publicDns);
    await expect(
      transport('https://api.ashbyhq.com/board', options()),
    ).rejects.toThrow();
  }
});

it('stops on timeout, remaining deadline and abort during DNS/request/body retrieval', async () => {
  vi.useFakeTimers();
  const pending = () => new Promise<Response>(() => {});
  const transport = createAtsTransport(pending, publicDns);
  const timeout = expect(
    transport('https://api.lever.co/job', options()),
  ).rejects.toThrow('ATS_TIMEOUT');
  await vi.advanceTimersByTimeAsync(10_000);
  await timeout;

  const deadline = expect(
    transport('https://api.lever.co/job', {
      ...options(),
      deadline: Date.now() + 20,
    }),
  ).rejects.toThrow('ATS_TIMEOUT');
  await vi.advanceTimersByTimeAsync(20);
  await deadline;

  const controller = new AbortController();
  const duringDns = createAtsTransport(pending, () => new Promise(() => {}));
  const cancelled = expect(
    duringDns('https://api.lever.co/job', {
      ...options(),
      signal: controller.signal,
    }),
  ).rejects.toThrow('ATS_CANCELLED');
  controller.abort();
  await cancelled;

  const bodyController = new AbortController();
  const duringBody = createAtsTransport(
    async () => new Response(new ReadableStream()),
    publicDns,
  );
  const bodyPending = expect(
    duringBody('https://api.lever.co/job', {
      ...options(),
      signal: bodyController.signal,
    }),
  ).rejects.toThrow('ATS_CANCELLED');
  await vi.advanceTimersByTimeAsync(0);
  bodyController.abort();
  await bodyPending;
});

it('rejects private DNS answers, unsafe endpoints and redirect failures offline', async () => {
  const fetcher = vi.fn<typeof fetch>();
  const privateDns = createAtsTransport(fetcher, async () => [
    { address: '127.0.0.1' },
  ]);
  await expect(
    privateDns('https://api.lever.co/job', options()),
  ).rejects.toThrow('ATS_UNSAFE_URL');
  await expect(
    privateDns('https://evil.example/job', options()),
  ).rejects.toThrow('ATS_UNSAFE_URL');
  expect(fetcher).not.toHaveBeenCalled();

  const redirecting = createAtsTransport(async () => {
    throw new AtsRetrievalError('ATS_REDIRECT_BLOCKED');
  }, publicDns);
  await expect(
    redirecting('https://api.lever.co/job', options()),
  ).rejects.toThrow('ATS_REDIRECT_BLOCKED');
});
