import { expect, it } from 'vitest';
import { postingAvailability } from '../src/main/modules/job-discovery/posting-availability';
import { normalizePage } from '../src/main/modules/web/page-normalizer';
import type { PageReadResult } from '../src/shared/contracts';

const URL = 'https://careers.acme.example/jobs/123';

function page(overrides: Partial<PageReadResult> = {}): PageReadResult {
  return {
    requestedUrl: URL,
    url: URL,
    title: 'Engineering Intern - Acme',
    status: 200,
    html: '<main><h1>Engineering Intern</h1></main>',
    text: 'Engineering Intern',
    providerId: 'fake',
    browserId: 'fake',
    truncated: { html: false, text: false },
    ...overrides,
  };
}

const CLOSURE_PHRASES = [
  'This job is no longer available',
  'Sorry, this job was removed',
  'This position has been filled',
  'Applications for this position are closed',
  'The job you are trying to view has expired',
  'This job has expired',
  'This job posting has expired',
  'This vacancy has expired',
  'This job is closed',
  'This vacancy is now closed',
  'Applications for this role are now closed',
  'This job has been removed',
  'This job posting has been removed',
  'This role has been filled',
  'This vacancy has been filled',
  'We are no longer accepting applications for this position',
  'This job is no longer accepting applications',
  'This position is no longer available',
  'This vacancy is no longer available',
];

it.each(CLOSURE_PHRASES)('detects explicit closure: %s', (phrase) => {
  expect(postingAvailability(page({ title: phrase }))).toBe('unavailable');
  expect(postingAvailability(page({ text: phrase }))).toBe('unavailable');

  const html = `<main><h1>Engineering Intern</h1><p>${phrase}</p></main>`;
  const structured = normalizePage({ url: URL, title: 'Job', html });

  expect(postingAvailability(page({ structured }))).toBe('unavailable');
});

it('recognizes mixed case and whitespace, including inline markup', () => {
  const html =
    '<main><h1>Engineering Intern</h1>' +
    '<p>THIS position <strong>has been</strong>\n filled.</p></main>';
  const structured = normalizePage({ url: URL, title: 'Job', html });

  expect(postingAvailability(page({ structured }))).toBe('unavailable');
  expect(
    postingAvailability(page({ title: 'THIS JOB\n IS NO LONGER\tAVAILABLE' })),
  ).toBe('unavailable');
});

it('recognizes closure in the primary content heading', () => {
  const html = '<main><h1>This job is no longer available</h1></main>';
  const structured = normalizePage({ url: URL, title: 'Careers', html });

  expect(postingAvailability(page({ structured }))).toBe('unavailable');
});

it('rejects HTTP 410 independently of content or truncation', () => {
  expect(
    postingAvailability(
      page({ status: 410, truncated: { html: true, text: true } }),
    ),
  ).toBe('unavailable');
});

it.each([200, 404, null])(
  'returns unknown without closure evidence (%s)',
  (status) => {
    expect(postingAvailability(page({ status }))).toBe('unknown');
  },
);

it.each([
  'Applications are open. The application deadline is next month.',
  'Our office is closed on Sundays.',
  'Expired certificates are not accepted.',
  'Job not found',
  'Not available',
])('does not infer closure from ambiguous text: %s', (text) => {
  expect(postingAvailability(page({ text }))).toBe('unknown');
});

it('ignores closure phrases beyond the opening window, including headings', () => {
  const text = 'Responsibilities and qualifications. '.repeat(50);
  const phrase = 'This position has been filled';
  const html = `<main><p>${text}</p><h2>${phrase}</h2></main>`;
  const structured = normalizePage({ url: URL, title: 'Job', html });

  expect(postingAvailability(page({ structured }))).toBe('unknown');
  expect(postingAvailability(page({ text: `${text} ${phrase}` }))).toBe(
    'unknown',
  );
});

it('uses main content rather than hidden markup, navigation or footer text', () => {
  const phrase = 'This position has been filled';
  const html =
    `<nav>${phrase}</nav><script>${phrase}</script>` +
    `<main><h1>Engineering Intern</h1><p hidden>${phrase}</p></main>` +
    `<footer>${phrase}</footer>`;
  const structured = normalizePage({ url: URL, title: 'Job', html });

  expect(postingAvailability(page({ html, structured, text: phrase }))).toBe(
    'unknown',
  );
});

it('falls back to visible text when structured blocks are empty', () => {
  const structured = normalizePage({
    url: URL,
    title: 'Job',
    html: '<main />',
  });

  expect(
    postingAvailability(page({ structured, text: 'This job was removed' })),
  ).toBe('unavailable');
});

it('does not match related-job lists or skip past them to late headings', () => {
  const html =
    '<main><h1>Engineering Intern</h1>' +
    '<ul><li>This position has been filled</li>' +
    `<li>${'Other jobs. '.repeat(150)}</li></ul>` +
    '<h2>This job has expired</h2></main>';
  const structured = normalizePage({ url: URL, title: 'Job', html });

  expect(postingAvailability(page({ structured }))).toBe('unknown');
});
