import { describe, expect, it } from 'vitest';
import { scoreCandidateRelevance } from '../src/main/modules/job-discovery/candidate-relevance';

describe('candidate relevance scoring', () => {
  it('normalizes case, punctuation, whitespace and duplicate tokens', () => {
    expect(
      scoreCandidateRelevance('SOFTWARE Engineer', {
        targetRoles: ['  Software / ENGINEER ', 'software-engineer'],
      }),
    ).toBe(4);
  });

  it('adds one exact title bonus to token scores across requested roles', () => {
    expect(
      scoreCandidateRelevance('  SOFTWARE Engineer  ', {
        targetRoles: ['Data Analyst', 'Software Engineer', 'software engineer'],
      }),
    ).toBe(14);

    expect(
      scoreCandidateRelevance('Software Engineer', {
        targetRoles: ['Software Engineer'],
        keywords: ['ENGINEER'],
      }),
    ).toBe(15);
  });

  it.each(['Software-Engineer', 'Software  Engineer', 'Software Engineer II'])(
    'does not grant an exact bonus to %s',
    (title) => {
      expect(
        scoreCandidateRelevance(title, { targetRoles: ['Software Engineer'] }),
      ).toBe(4);
    },
  );

  it('removes common stop words and generic seniority modifiers', () => {
    expect(
      scoreCandidateRelevance('Senior Lead Intern at the Office', {
        targetRoles: ['Senior Software Engineer Intern'],
        keywords: ['the and for with junior lead internship placement'],
      }),
    ).toBe(0);
  });

  it('keeps the exact bonus independent of excluded tokens', () => {
    expect(scoreCandidateRelevance('Senior', { targetRoles: ['Senior'] })).toBe(
      10,
    );
  });

  it('uses the highest weight once for overlapping and repeated tokens', () => {
    expect(
      scoreCandidateRelevance('Data Data Engineer Python Python', {
        targetRoles: ['Data Engineer', 'Data'],
        keywords: ['DATA Python', 'python data'],
      }),
    ).toBe(8);
  });

  it.each([
    ['Engineering Technician', ['engineer'], [], 2],
    ['Bioengineering Researcher', ['ENGINEER'], [], 2],
    ['Python Developer', ['analyst'], ['PYTHON'], 3],
    ['Product Designer', ['engineer'], ['python'], 0],
    ['Engineer', ['engineering'], [], 0],
    ['Developer', ['programmer'], [], 0],
  ])(
    'scores %s with substring matching and no stemming or synonyms',
    (title, targetRoles, keywords, score) => {
      expect(scoreCandidateRelevance(title, { targetRoles, keywords })).toBe(
        score,
      );
    },
  );

  it('preserves non-English letters when tokenizing', () => {
    expect(
      scoreCandidateRelevance('INGÉNIEUR logiciel', {
        targetRoles: ['Ingénieur'],
      }),
    ).toBe(2);
  });

  it.each([undefined, null, '', ' \n\t '])(
    'scores a missing or blank candidate title as zero: %s',
    (title) => {
      expect(
        scoreCandidateRelevance(title, { targetRoles: ['Engineer'] }),
      ).toBe(0);
    },
  );

  it.each([
    {},
    { targetRoles: null, keywords: null },
    { targetRoles: [], keywords: [] },
    { targetRoles: [' \t '], keywords: ['---'] },
    {
      targetRoles: ['Junior Senior Sr. Jr. Mid-Level Entry Level'],
      keywords: ['Principal Staff Lead Graduate Internship Placement'],
    },
  ])('scores an empty effective search token set as zero: %j', (search) => {
    expect(scoreCandidateRelevance('Unrelated title', search)).toBe(0);
  });

  it('still evaluates available tokens when one search input is missing', () => {
    expect(
      scoreCandidateRelevance('Data Analyst', { keywords: ['Data'] }),
    ).toBe(3);

    expect(
      scoreCandidateRelevance('Data Analyst', { targetRoles: ['Engineer'] }),
    ).toBe(0);
  });
});
