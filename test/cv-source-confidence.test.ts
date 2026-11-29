import { describe, expect, it } from 'vitest';
import { sourceConfidence } from '../src/main/modules/cv-imports/source-confidence';
import { cvDraftSchema } from '../src/shared/contracts';
import { parseCv } from '../src/main/modules/cv-imports/parser';

describe('CV lexical source confidence', () => {
  it('ignores layout labels, Unicode, punctuation and extraction block boundaries', () => {
    expect(
      sourceConfidence(
        '“[paragraph 99] ＳＥＮＩＯＲ Engineer — robotics”',
        '[page 1] Senior\n[paragraph 2] engineer - robotics',
      ),
    ).toBe(1);
  });

  it('records partial support without requiring a threshold', () => {
    expect(
      sourceConfidence(
        'built reliable robotic systems',
        'built reliable sensor systems',
      ),
    ).toBeCloseTo(0.75);

    expect(
      sourceConfidence('invented qualification', 'Cardiff University'),
    ).toBe(0);
    expect(sourceConfidence('[paragraph 1]', 'anything')).toBe(0);
    expect(sourceConfidence('', 'anything')).toBe(0);
    expect(sourceConfidence('anything', '')).toBe(0);
  });

  it('preserves technology distinctions and counts repeated tokens only once per occurrence', () => {
    expect(sourceConfidence('C++', 'C C#')).toBe(0);
    expect(sourceConfidence('C#', 'C++')).toBe(0);
    expect(sourceConfidence('Node.js C++', 'node.js c++')).toBe(1);

    expect(
      sourceConfidence(
        'robot robot robot robot',
        'robot sensor control systems',
      ),
    ).toBeLessThan(0.5);
  });

  it('does not combine distant words across the whole document', () => {
    const source = [
      'built',
      ...Array(30).fill('unrelated'),
      'reliable',
      ...Array(30).fill('unrelated'),
      'robotic systems',
    ].join(' ');

    expect(
      sourceConfidence('built reliable robotic systems', source),
    ).toBeLessThan(0.75);
  });

  it('loads legacy drafts without scores and validates optional persisted scores', () => {
    const { draft } = parseCv({
      adapterId: 'fake',
      adapterVersion: '1',
      quality: 'usable',
      warnings: [],
      text: 'Alex Morgan',
      blocks: [{ kind: 'line', text: 'Alex Morgan' }],
    });

    expect(cvDraftSchema.safeParse(draft).success).toBe(true);

    const inference = {
      field: 'currentStage',
      value: 'student',
      reason: 'degree',
      evidence: 'degree',
    };

    const details = {
      work: [],
      education: [],
      projects: [],
      skills: [],
      inferences: [inference],
    };

    expect(cvDraftSchema.safeParse({ ...draft, details }).success).toBe(true);

    const scoreCases = [
      { confidenceScore: 0, valid: true },
      { confidenceScore: 0.75, valid: true },
      { confidenceScore: 1, valid: true },
      { confidenceScore: -0.1, valid: false },
      { confidenceScore: 1.1, valid: false },
    ];

    for (const { confidenceScore, valid } of scoreCases) {
      const scoredDraft = {
        ...draft,
        details: {
          ...details,
          inferences: [{ ...inference, confidenceScore }],
        },
      };

      expect(cvDraftSchema.safeParse(scoredDraft).success).toBe(valid);
    }
  });
});
