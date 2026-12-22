import { describe, expect, it, vi } from 'vitest';
import {
  RoleSuggestService,
  rolesByRules,
} from '../src/main/modules/job-discovery/role-suggestions';
import type { CvImport } from '../src/shared/contracts';

const candidate = (value: string | null) => ({ value }) as never;

function cvImport(status: CvImport['status'], titles: string[]): CvImport {
  return {
    status,
    draft: {
      profile: { summary: candidate(null) },
      extras: { skills: [] },
      experiences: titles.map((title) => ({
        category: 'employment',
        roleTitle: candidate(title),
        organisation: candidate('Dojo'),
        startDate: candidate(null),
        endDate: candidate(null),
        description: candidate(null),
      })),
    },
  } as unknown as CvImport;
}

describe('role suggestions from a CV', () => {
  it('without a model: their titles plus a step up', () => {
    expect(
      rolesByRules(cvImport('ready', ['Product Designer', 'UX Designer'])),
    ).toEqual(['Product Designer', 'Senior Product Designer', 'UX Designer']);
    expect(rolesByRules(cvImport('ready', ['Senior Designer']))).toEqual([
      'Senior Designer',
      'Lead Designer',
    ]);
  });

  it('says when a CV is still being read, and uses a local model once read', async () => {
    const reading = new RoleSuggestService(
      { imports: () => [cvImport('processing', [])] },
      undefined,
    );
    await expect(reading.suggest()).resolves.toEqual({
      roles: [],
      fromCv: false,
      reading: true,
    });

    const generate = vi.fn().mockResolvedValue({
      status: 'completed',
      output: { roles: ['Lead Product Designer', 'Design Manager'] },
    });
    const service = new RoleSuggestService(
      { imports: () => [cvImport('ready', ['Senior Product Designer'])] },
      {
        getSettingsSnapshot: vi.fn().mockResolvedValue({
          settings: { providerId: 'ollama', modelId: 'qwen' },
          resolvedModel: { id: 'qwen', installed: true, locality: 'local' },
        }),
        generate,
      } as never,
    );
    await expect(service.suggest()).resolves.toEqual({
      roles: ['Lead Product Designer', 'Design Manager'],
      fromCv: true,
      reading: false,
    });
    expect(generate.mock.calls[0][0].toolNames).toEqual([]);
    expect(generate.mock.calls[0][0].thinking).toBe(false);
  });
});
