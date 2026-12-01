import { expect, it } from 'vitest';
import {
  JobContentError,
  selectJobContent,
} from '../src/main/modules/job-discovery/job-content';
import { normalizePage } from '../src/main/modules/web/page-normalizer';
import { WEB_LIMITS, type PageReadResult } from '../src/shared/contracts';

const title = 'Software Engineer - Acme';
const description =
  'Responsibilities: build software. Requirements: TypeScript.';
const posting = {
  '@type': 'JobPosting',
  title: 'Software Engineer',
  hiringOrganization: { name: 'Acme' },
  description: `<p>${description}</p>`,
};

function page(html: string, text = `${title}\n${description}`): PageReadResult {
  return {
    requestedUrl: 'https://acme.example/jobs/123',
    url: 'https://acme.example/jobs/123',
    title,
    status: 200,
    html,
    text,
    providerId: 'fixture',
    browserId: 'fixture',
    truncated: { text: false, html: false },
  };
}

function jsonLd(data: unknown): string {
  return `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
}

it('preserves the complete visible capture, including surrounding page text', () => {
  const text =
    `Navigation\n${title}\n\n${description}\n` +
    'Salary: £70,000. Remote. Full time.\nRelated jobs\nFooter';

  expect(selectJobContent(page('<body></body>', text))).toBe(
    `${title}\n${text}`,
  );
});

it('preserves headings, paragraphs, lists and internal whitespace', () => {
  const text =
    '  Description\n\nBuild  software.\n\nResponsibilities\n' +
    '\t- Design systems\n\t- Support customers\n\nQualifications\nTypeScript.  ';

  expect(selectJobContent(page('', text))).toBe(`${title}\n${text.trim()}`);
});

it('does not silently truncate long text when structured blocks are capped', () => {
  const job = `${description} ${'Additional job detail. '.repeat(150)} END_OF_JOB`;
  const captured = page(`<main><h1>${title}</h1><p>${job}</p></main>`, job);
  captured.structured = normalizePage(captured);

  expect(captured.structured.truncated).toBe(true);
  expect(selectJobContent(captured)).toBe(`${title}\n${job}`);
});

it('retains all sections in the Amazon-style split-container regression', () => {
  const basic = 'Basic Qualifications: analytical skills.';
  const preferred = 'Preferred Qualifications: Python or SQL.';
  const html = `<div id="job-detail"><div class="apply-header">
    <h1>${title}</h1></div><div id="job-detail-body"><div class="content">
      <div class="section"><h2>Description</h2><p>${description}</p></div>
      <div class="section"><p>${basic}</p></div>
      <div class="section"><p>${preferred}</p></div>
    </div><div class="sidebar">
      <h2 class="job-details-title">Job details</h2>
    </div></div></div>`;
  const text = `${title}\nDescription\n${description}\n${basic}\n${preferred}\nJob details`;

  expect(selectJobContent(page(html, text))).toBe(`${title}\n${text}`);
});

it('does not depend on CSS labels, heading hierarchies or posting regions', () => {
  for (const html of [
    '',
    `<div class="cookie-consent" id="related-jobs">${description}</div>`,
    `<main><h1>Careers</h1><h1>${title}</h1><p>${description}</p></main>`,
    `<h2 class="job-details-title">Job details</h2><aside>${description}</aside>`,
    `<article>${description}</article><article>Another role</article>`,
  ]) {
    const captured = page(html);

    expect(selectJobContent(captured)).toBe(`${title}\n${captured.text}`);
  }
});

it('preserves short, prose-only and non-English visible text', () => {
  for (const text of [
    'Build software.',
    'You will build software with our team and help customers succeed.',
    'Vous développerez des logiciels. Maîtrise de TypeScript souhaitée.',
  ]) {
    expect(selectJobContent(page('', text))).toBe(`${title}\n${text}`);
  }
});

it('prefers identity-matched complete JSON-LD and preserves block boundaries', () => {
  const structuredDescription =
    '<h2>Responsibilities</h2><p>Build software.</p>' +
    '<ul><li>Design systems.</li><li>Support customers.</li></ul>';
  const visibleDescription =
    'Responsibilities Build software. Design systems. Support customers.';
  const other = { ...posting, title: 'Accountant', description: 'OTHER_ROLE' };
  const html = jsonLd({
    '@graph': [other, { ...posting, description: structuredDescription }],
  });
  const captured = page(html, `Software Engineer Acme ${visibleDescription}`);

  expect(selectJobContent(captured)).toBe(
    `${title}\nSoftware Engineer\nAcme\nResponsibilities\n` +
      'Build software.\nDesign systems.\nSupport customers.',
  );
});

it('retains URL identity matching when the page title differs', () => {
  const captured = page(
    jsonLd({ ...posting, url: 'https://acme.example/jobs/123/' }),
    `Software Engineer Acme ${description}`,
  );
  captured.title = 'Acme Careers';

  expect(selectJobContent(captured)).toBe(
    `Acme Careers\nSoftware Engineer\nAcme\n${description}`,
  );
});

it('falls back for malformed, ambiguous, unmatched or incomplete JSON-LD', () => {
  const captures = [
    '<script type="application/ld+json">{bad json</script>',
    jsonLd([posting, posting]),
    jsonLd({ ...posting, title: 'Accountant' }),
    jsonLd({ ...posting, description: undefined }),
    jsonLd({ ...posting, description: ' \n ' }),
    jsonLd({ ...posting, description: 'STALE_DESCRIPTION' }),
    jsonLd({
      ...posting,
      description: '<p>Responsibilities: build software.</p>',
    }),
  ];

  for (const html of captures) {
    const captured = page(html);

    expect(selectJobContent(captured)).toBe(`${title}\n${captured.text}`);
  }
});

it('does not let a verified description discard separately visible sections', () => {
  const text =
    `Software Engineer Acme ${description}\n\n` +
    'Preferred qualifications\nPython or SQL.\nBenefits\nPaid leave.';

  expect(selectJobContent(page(jsonLd(posting), text))).toBe(
    `${title}\n${text}`,
  );
});

it('uses visible text without promoting HTML-only or stale structured evidence', () => {
  const html =
    jsonLd({ ...posting, description: `${description} INVISIBLE_SALARY` }) +
    `<main><h1>${title}</h1><p>${description}</p>` +
    '<p class="css-hidden">INVISIBLE_SALARY</p></main>';
  const captured = page(html);

  expect(selectJobContent(captured)).toBe(`${title}\n${captured.text}`);
});

it('falls back when optional DOM or JSON-LD traversal exceeds its limits', () => {
  const captures = [
    '<div>'.repeat(140) + description + '</div>'.repeat(140),
    jsonLd({ ...posting, description: '<div>'.repeat(140) + description }),
    jsonLd(Array.from({ length: 101 }, () => posting)),
    jsonLd(Array.from({ length: 100_001 }, () => null)),
    '<i></i>'.repeat(100_001),
  ];

  for (const html of captures) {
    const captured = page(html);

    expect(selectJobContent(captured)).toBe(`${title}\n${captured.text}`);
  }
});

it('rejects empty visible content even when a title or JSON-LD is available', () => {
  for (const text of ['', ' \n\t ']) {
    expect(() => selectJobContent(page(jsonLd(posting), text))).toThrow(
      new JobContentError('JOB_CONTENT_UNAVAILABLE'),
    );
  }
});

it('allows usable visible content without a page title', () => {
  const captured = { ...page('', description), title: '' };

  expect(selectJobContent(captured)).toBe(description);
});

it('rejects hard capture limits instead of returning partial evidence', () => {
  const captured = page(jsonLd(posting));
  const incompletePages = [
    { ...captured, truncated: { text: true, html: false } },
    { ...captured, truncated: { text: false, html: true } },
    { ...captured, html: 'x'.repeat(WEB_LIMITS.maxHtmlBytes + 1) },
    { ...captured, text: 'x'.repeat(WEB_LIMITS.maxTextChars + 1) },
  ];

  for (const incomplete of incompletePages) {
    expect(() => selectJobContent(incomplete)).toThrow(
      new JobContentError('JOB_CONTENT_INCOMPLETE'),
    );
  }
});

it('preserves the entire text at the capture limit', () => {
  const text = 'x'.repeat(WEB_LIMITS.maxTextChars);

  expect(selectJobContent(page('', text))).toBe(`${title}\n${text}`);
});
