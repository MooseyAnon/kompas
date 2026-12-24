import { describe, expect, it, vi } from 'vitest';
import { SkillQuestionService } from '../src/main/modules/job-discovery/skill-questions';

const lines = {
  label: 'Usability testing',
  heardOf: 'Heard of usability testing? 👀',
  confidence: 'How confident are you running one?',
  story: 'Tell me about a test you ran?',
};

function localModel(output: unknown) {
  return {
    getSettingsSnapshot: vi.fn().mockResolvedValue({
      settings: { providerId: 'ollama', modelId: 'qwen' },
      resolvedModel: { id: 'qwen', installed: true, locality: 'local' },
    }),
    generate: vi.fn().mockResolvedValue({ status: 'completed', output }),
  };
}

describe('Kopi’s questions written by the local model', () => {
  it('asks without thinking, so the short answer budget goes on the answer', async () => {
    const inference = localModel(lines);
    const service = new SkillQuestionService(inference as never);

    await expect(
      service.write({ skill: 'Usability testing', roleTitle: null }),
    ).resolves.toEqual({ question: lines });

    const request = inference.generate.mock.calls[0][0];
    expect(request.thinking).toBe(false);
    expect(request.toolNames).toEqual([]);
  });

  it('falls back to the app’s own wording on an unusable answer', async () => {
    const service = new SkillQuestionService(localModel('') as never);
    await expect(
      service.write({ skill: 'Usability testing', roleTitle: null }),
    ).resolves.toEqual({ question: null });
  });
});
