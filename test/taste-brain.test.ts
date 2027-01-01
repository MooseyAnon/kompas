// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  connectBrain,
  DEFAULT_MODEL,
  machineHints,
} from '../src/renderer/presentation/taste/brain/brain';
import {
  answerWith,
  calls,
  failure,
  localModel,
  machine,
  ok,
  useTasteTestPage,
} from './fixtures/taste-backend';

useTasteTestPage();

const withModels = (...models: string[]) =>
  answerWith(({ action }) =>
    action === 'models.list'
      ? ok({ items: models.map(localModel) })
      : undefined,
  );

describe('Taste brain', () => {
  it('suggests the lighter model on a machine with less memory', async () => {
    answerWith(({ action }) =>
      action === 'hardware.get' ? ok({ profile: machine(8) }) : undefined,
    );
    expect(await machineHints()).toEqual({
      windows: false,
      model: 'qwen3.5:0.8b',
    });
  });

  it('suggests the default model with room to spare', async () => {
    expect(await machineHints()).toEqual({
      windows: false,
      model: DEFAULT_MODEL,
    });
  });

  it('falls back to the default model when it can’t read the hardware', async () => {
    answerWith(({ action }) =>
      action === 'hardware.get' ? failure('IO_ERROR') : undefined,
    );
    expect(await machineHints()).toEqual({
      windows: false,
      model: DEFAULT_MODEL,
    });
  });

  it('prefers the suggested model over another supported one', async () => {
    withModels('gemma4:12b', 'qwen3.5:0.8b');
    const found = await connectBrain('qwen3.5:0.8b');

    expect(found.state).toBe('ready');
    expect(calls('settings.update')[0].payload).toMatchObject({
      patch: { modelId: 'qwen3.5:0.8b' },
    });
  });

  it('counts a supported model under a quantised tag', async () => {
    withModels('qwen3.5:9b-q4_K_M');
    expect((await connectBrain(DEFAULT_MODEL)).state).toBe('ready');
  });

  it('reports other models without picking one', async () => {
    withModels('llama3.2:3b', 'qwen3:8b');
    const found = await connectBrain(DEFAULT_MODEL);

    expect(found).toMatchObject({
      state: 'wrong-model',
      installed: ['llama3.2:3b', 'qwen3:8b'],
    });
    expect(calls('settings.update')).toHaveLength(0);
  });

  it('tells no Ollama from Ollama with no models yet', async () => {
    withModels();
    expect((await connectBrain(DEFAULT_MODEL)).state).toBe('no-model');

    answerWith(() => failure('IO_ERROR'));
    expect((await connectBrain(DEFAULT_MODEL)).state).toBe('no-ollama');
  });
});
