import { expect, it } from 'vitest';
import type { PageReadResult } from '../src/shared/contracts';
import { atsCapture } from '../src/main/modules/job-discovery/ats-lookup';
import {
  verifyAtsJobDescription,
  verifyJobDescription,
} from '../src/main/modules/job-discovery/jd-verifier';
import {
  advertisedLocations,
  matchLocation,
} from '../src/main/modules/job-discovery/location-matching';

const url = 'https://careers.acme.com/jobs/42';
const description =
  'Acme is hiring an Engineering Intern. Responsibilities include developing ' +
  'software, writing tests and working with colleagues. Requirements include ' +
  'programming experience and clear communication.';
const candidate = {
  title: 'Engineering Intern',
  company: 'Acme',
  location: 'London, UK',
};

function page(text: string): PageReadResult {
  return {
    requestedUrl: url,
    url,
    title: 'Engineering Intern - Acme',
    status: 200,
    html: '<main>Job</main>',
    text,
    providerId: 'fake',
    browserId: 'fake',
    truncated: { html: false, text: false },
  };
}

it.each([
  ['London Area, U.K.', 'london, United Kingdom'],
  ['Greater London, GB', 'London, UK'],
  ['London Metropolitan Area', 'London'],
  ['Remote in London (United Kingdom)', 'London, GBR'],
  ['On-site in London, England, UK', 'London, England, Great Britain'],
  ['United States', 'U.S.A.'],
  ['United States of America', 'US'],
  ['Ireland', 'IE'],
  ['France', 'FR'],
  ['Germany', 'Deutschland'],
  ['Netherlands', 'The Netherlands'],
  ['Belgium', 'BE'],
  ['Luxembourg', 'LU'],
  ['Switzerland', 'CH'],
  ['Austria', 'AT'],
  ['Monaco', 'MC'],
  ['Liechtenstein', 'LI'],
  ['China', "People's Republic of China"],
  ['India', 'IN'],
  ['Australia', 'AU'],
  ['Japan', 'JP'],
  ['Taiwan', 'TW'],
  ['South Korea', 'Republic of Korea'],
  ['San Francisco, CA, USA', 'San Francisco, CA, US'],
])('recognises equivalent locations: %s / %s', (candidate, advertised) => {
  expect(matchLocation(candidate, [advertised])).toEqual({
    match: true,
    score: 1,
  });
});

it.each([
  ['London, UK', 'Manchester, UK'],
  ['London, UK', 'City of London, Ontario, Canada'],
  ['London, UK', 'London, Canada'],
  ['Cambridge, Massachusetts, US', 'Cambridge, England, UK'],
  ['Cambridge, Massachusetts, US', 'Cambridge, Minnesota, US'],
  ['San Francisco, CA, US', 'San Francisco, TX, US'],
  ['New York, US', 'York, UK'],
  ['Paris, France', 'Paris, Germany'],
  ['Reading, UK', 'Readington, UK'],
  ['London', 'Londons'],
])('gives contradictions zero credit: %s / %s', (candidate, advertised) => {
  expect(matchLocation(candidate, [advertised])).toEqual({
    match: false,
    score: 0,
  });
});

it.each([
  ['London', []],
  [null, ['London']],
  ['', ['London']],
  ['Remote', ['London']],
  ['London', ['Remote']],
  ['London', ['Not specified']],
  ['London', ['UK']],
  ['UK', ['London']],
])(
  'keeps insufficient location evidence unknown: %s / %j',
  (candidate, locations) => {
    expect(matchLocation(candidate, locations)).toEqual({
      match: null,
      score: 0,
    });
  },
);

it.each([
  ['UK', 'London, United Kingdom'],
  ['London, UK', 'United Kingdom'],
])(
  'gives country-only compatibility partial credit: %s / %s',
  (candidate, location) => {
    expect(matchLocation(candidate, [location])).toEqual({
      match: true,
      score: 0.5,
    });
  },
);

it.each([
  ['Manchester, UK', 'London, UK'],
  ['Manchester, UK; London, UK'],
  ['Manchester, UK / London, UK'],
  ['Manchester, UK or London, UK'],
  ['Manchester, UK | London, UK'],
  ['Manchester, UK and London, UK'],
])('uses any compatible advertised alternative: %j', (...locations) => {
  expect(matchLocation('London, UK', locations)).toEqual({
    match: true,
    score: 1,
  });
});

it('also supports alternative candidate locations', () => {
  expect(matchLocation('London, UK; Paris, France', ['Paris, FR'])).toEqual({
    match: true,
    score: 1,
  });
});

it.each([
  ['UK', 'Acme is hiring an Engineer in U.K. Responsibilities follow.'],
  ['US', 'Location: U.S. Requirements follow.'],
  ['St. Louis, US', 'Location: St. Louis, USA. Requirements follow.'],
])(
  'preserves dotted abbreviations during extraction: %s',
  (candidate, text) => {
    expect(matchLocation(candidate, advertisedLocations(text))).toEqual({
      match: true,
      score: 1,
    });
  },
);

it.each([
  ['Location: London, U.K.', ['London, U.K.']],
  ['Locations: London, UK; Paris, France', ['London, UK; Paris, France']],
  ['Job location\n\nLondon, UK', ['London, UK']],
  [
    'This role is based in London, UK. Responsibilities follow.',
    ['London, UK'],
  ],
  [
    'Acme is hiring an Engineer in London, U.K. Requirements follow.',
    ['London, U.K'],
  ],
  ['An Engineering Intern in London. Responsibilities follow.', ['London']],
  ['Work with us on software used around the world.', []],
  ['Our clients include businesses in London and Paris.', []],
])('extracts explicit location evidence from %s', (text, locations) => {
  expect(advertisedLocations(text)).toEqual(locations);
});

it('uses advertised locations ahead of incidental body mentions', () => {
  const posting = page(
    `${description}\nLocation: Manchester, UK\n` +
      'Our London, UK office supports teams worldwide.',
  );

  expect(verifyJobDescription(posting, candidate)).toMatchObject({
    reason: 'verified',
    evidence: {
      location: false,
      scores: { location: 0 },
      verifierVersion: 5,
    },
  });
});

it('distinguishes missing evidence without changing overall acceptance', () => {
  expect(verifyJobDescription(page(description), candidate)).toMatchObject({
    reason: 'verified',
    evidence: { location: null, scores: { location: 0 } },
  });
});

it('compares same-employer pages by geo evidence without giving shared-country credit', () => {
  const matching = verifyJobDescription(
    page(`${description}\nLocation: London, United Kingdom`),
    candidate,
  );
  const differentCity = verifyJobDescription(
    page(`${description}\nLocation: Manchester, United Kingdom`),
    candidate,
  );

  expect(matching.evidence.scores.location).toBe(1);
  expect(differentCity.evidence.scores.location).toBe(0);
  expect(
    matching.evidence.identityConfidence -
      differentCity.evidence.identityConfidence,
  ).toBeCloseTo(0.15);
});

it('uses ATS advertised alternatives with the same verifier semantics', () => {
  const capture = atsCapture(
    {
      provider: 'greenhouse',
      region: 'global',
      board: 'acme',
      jobId: '42',
      title: candidate.title,
      company: candidate.company,
      url,
      html: `<p>${description}</p>`,
      text: description,
      locations: ['Manchester, UK', 'London, United Kingdom'],
      metadata: {},
    },
    url,
    'https://boards-api.greenhouse.io/v1/boards/acme/jobs/42',
  );

  expect(capture).not.toBeNull();
  if (!capture) throw new Error('Expected the bounded ATS capture to succeed.');

  expect(verifyAtsJobDescription(capture, candidate)).toMatchObject({
    reason: 'verified',
    evidence: { location: true, scores: { location: 1 } },
  });
  expect(
    verifyAtsJobDescription(capture, {
      ...candidate,
      location: 'Paris, France',
    }),
  ).toMatchObject({
    reason: 'verified',
    evidence: { location: false, scores: { location: 0 } },
  });
});
