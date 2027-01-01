import { describe, expect, it } from 'vitest';
import { showsRequirement } from '../src/renderer/presentation/taste/skills/showsRequirement';

describe('showsRequirement', () => {
  it('finds a short skill named in the text', () => {
    expect(showsRequirement('built dashboards in figma', 'Figma')).toBe(true);
    expect(showsRequirement('built dashboards in sketch', 'Figma')).toBe(false);
  });

  it('needs every word of a short requirement', () => {
    expect(showsRequirement('ran user research weekly', 'User research')).toBe(
      true,
    );
    expect(showsRequirement('ran weekly research', 'User research')).toBe(
      false,
    );
  });

  it('counts a long requirement when most of its key words appear', () => {
    const requirement =
      'Experience designing accessible interfaces for mobile banking apps';
    expect(
      showsRequirement(
        'designing accessible mobile interfaces for a banking client',
        requirement,
      ),
    ).toBe(true);
    expect(showsRequirement('designing posters', requirement)).toBe(false);
  });

  it('ignores sentences that only say what they haven’t done', () => {
    expect(showsRequirement('i have never used sql.', 'SQL')).toBe(false);
    expect(showsRequirement("i didn't use sql", 'SQL')).toBe(false);
    expect(showsRequirement('no experience with sql', 'SQL')).toBe(false);
  });

  it('keeps the positive half of a mixed sentence', () => {
    expect(
      showsRequirement('i used figma daily, but never used sql', 'Figma'),
    ).toBe(true);
    expect(
      showsRequirement('i used figma daily, but never used sql', 'SQL'),
    ).toBe(false);
  });

  it('treats achievements phrased with “never” as shown', () => {
    expect(
      showsRequirement('managed budgets and never exceeded one', 'budgets'),
    ).toBe(true);
  });

  it('treats an empty requirement as shown', () => {
    expect(showsRequirement('anything', '  ')).toBe(true);
  });
});
