import { describe, expect, it, vi } from 'vitest';
import { CompanyBriefService } from '../src/main/modules/job-discovery/company-brief';

const SNAPSHOT = {
  settings: { providerId: 'ollama', modelId: 'qwen3.5:4b' },
  resolvedModel: {
    id: 'qwen3.5:4b',
    providerId: 'ollama',
    installed: true,
    locality: 'local',
  },
};

function setup(summary = 'Dojo is a UK fintech. It makes card machines.') {
  const web = {
    search: vi.fn().mockResolvedValue({
      providerId: 'test',
      results: [
        {
          title: 'Dojo — card payments',
          url: 'https://dojo.tech/',
          snippet: 'Card machines for small businesses.',
          rank: 1,
        },
      ],
    }),
  };
  const inference = {
    getSettingsSnapshot: vi.fn().mockResolvedValue(SNAPSHOT),
    generate: vi
      .fn()
      .mockResolvedValue({ status: 'completed', output: { summary } }),
  };
  return { web, inference };
}

describe('CompanyBriefService', () => {
  it('sums up a company from search snippets with the local model', async () => {
    const { web, inference } = setup();
    const service = new CompanyBriefService(web as never, inference as never);

    await expect(service.describe('Dojo')).resolves.toEqual({
      summary: 'Dojo is a UK fintech. It makes card machines.',
    });
    expect(web.search).toHaveBeenCalledWith(
      '"Dojo" company',
      expect.any(Object),
    );
    const entry = inference.generate.mock.calls[0][0];
    expect(entry.toolNames).toEqual([]);
    expect(entry.thinking).toBe(false);
    expect(entry.messages[1].content).toContain('dojo.tech');
  });

  it('asks once per company and remembers the answer', async () => {
    const { web, inference } = setup();
    const service = new CompanyBriefService(web as never, inference as never);

    await Promise.all([service.describe('Dojo'), service.describe('dojo ')]);
    await service.describe('DOJO');
    expect(web.search).toHaveBeenCalledTimes(1);
  });

  it('answers null without a local model, web or a clear summary', async () => {
    const noModel = setup();
    noModel.inference.getSettingsSnapshot.mockResolvedValue({
      settings: {},
      resolvedModel: null,
    });
    await expect(
      new CompanyBriefService(
        noModel.web as never,
        noModel.inference as never,
      ).describe('Dojo'),
    ).resolves.toEqual({ summary: null });
    expect(noModel.web.search).not.toHaveBeenCalled();

    await expect(
      new CompanyBriefService(undefined, undefined).describe('Dojo'),
    ).resolves.toEqual({ summary: null });

    const failing = setup();
    failing.web.search.mockRejectedValue(new Error('offline'));
    await expect(
      new CompanyBriefService(
        failing.web as never,
        failing.inference as never,
      ).describe('Dojo'),
    ).resolves.toEqual({ summary: null });

    const unsure = setup('   ');
    await expect(
      new CompanyBriefService(
        unsure.web as never,
        unsure.inference as never,
      ).describe('Dojo'),
    ).resolves.toEqual({ summary: null });
  });
});
