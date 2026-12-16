// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TasteOnboarding } from '../src/renderer/presentation/taste/onboarding/TasteOnboarding';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let backend: ReturnType<typeof vi.fn>;
let modelSelected: boolean;

const calls = (action: string) =>
  backend.mock.calls
    .map(([input]) => input as { action: string; payload: unknown })
    .filter((input) => input.action === action);

function button(text: string) {
  return Array.from(container.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === text,
  )!;
}

async function click(target: HTMLElement) {
  await act(async () => target.click());
}

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  modelSelected = false;
  backend = vi.fn(
    async ({
      action,
      payload,
    }: {
      action: string;
      payload: Record<string, unknown>;
    }) => {
      const ok = (data: unknown) => ({ ok: true, data });
      if (action === 'hardware.get')
        return ok({ platform: 'darwin', totalMemoryBytes: 16 * 1024 ** 3 });
      if (action === 'settings.get')
        return ok({
          settings: {
            mode: 'local_only',
            providerId: modelSelected ? 'ollama' : null,
            modelId: modelSelected ? 'qwen3.5:4b' : null,
            generationTimeoutMs: null,
            updatedAt: '2026-12-16T00:00:00.000Z',
          },
          resolvedModel: null,
          warnings: [],
        });
      if (action === 'models.list')
        return ok({
          items: [
            {
              providerId: 'ollama',
              id: 'qwen3.5:4b',
              displayName: 'Qwen',
              locality: 'local',
              installed: true,
            },
          ],
        });
      if (action === 'settings.update') {
        modelSelected = true;
        return ok({ settings: payload.patch });
      }
      if (action === 'import') return ok({ cancelled: true });
      if (action === 'targets.list') return ok({ items: [] });
      if (action === 'targets.create') return ok({ item: { id: id(5) } });
      if (action === 'profile.update') return ok({ profile: {} });
      if (action === 'savedSearches.list')
        return ok({ items: [], nextCursor: null });
      if (action === 'savedSearches.create') return ok({ item: { id: id(6) } });
      if (action === 'runs.list') return ok({ items: [], nextCursor: null });
      if (action === 'runs.start') return ok({ item: { id: id(7) } });
      if (action === 'runs.workflow.execute') return ok({ accepted: true });
      if (action === 'onboarding.complete') return ok({ completed: true });
      return {
        ok: false,
        error: { code: 'NOT_FOUND', message: 'x', correlationId: id(99) },
      };
    },
  );
  vi.stubGlobal('career', { request: backend });
  window.localStorage.clear();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Taste onboarding', () => {
  it('walks from hello to a saved profile and a first search', async () => {
    const onComplete = vi.fn();
    await act(async () =>
      root.render(<TasteOnboarding onComplete={onComplete} />),
    );
    expect(container.textContent).toContain('Oh,hey.Youmadeit.');
    await click(button('LETGOOO'));

    // Brain: Ollama is running with a model, so Done picks it.
    expect(container.textContent).toContain('A brain for Kopi.');
    expect(container.textContent).toContain('ollama pull qwen3.5:4b');
    await click(button('DONEEEE'));
    expect(calls('settings.update')[0].payload).toEqual({
      patch: {
        mode: 'local_only',
        providerId: 'ollama',
        modelId: 'qwen3.5:4b',
      },
    });
    expect(container.textContent).toContain('Brain connected');
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });

    // CV: skip it.
    expect(container.textContent).toContain('Pass me your CV.');
    await click(button('No CV yet? We can start from scratch.'));

    // Role and place.
    expect(container.textContent).toContain('Where are we heading?');
    await click(button('PRODUCT DESIGNER'));
    await click(
      container.querySelector<HTMLButtonElement>('[aria-label="Continue"]')!,
    );
    expect(container.textContent).toContain('Where should we look?');
    await type(container.querySelector('input')!, 'Bristol');
    await click(
      container.querySelector<HTMLButtonElement>('[aria-label="Continue"]')!,
    );

    // Level, name, sidekick.
    await click(button('Senior'));
    await click(button('That’s the one'));
    await type(container.querySelector('input')!, 'Cil');
    expect(container.textContent).toContain('Nice to meet you, Cil.');
    await click(button('That’s me'));
    expect(container.textContent).toContain('Pick your sidekick.');
    await click(
      container.querySelector<HTMLButtonElement>(
        '[role="radio"]:nth-child(2)',
      )!,
    );
    await click(button('LETGOOO'));

    expect(calls('profile.update')[0].payload).toEqual({
      patch: { displayName: 'Cil' },
    });
    expect(calls('targets.create')[0].payload).toEqual({
      roleTitle: 'Product designer',
      targetLevel: 'Senior',
      location: 'Bristol',
      active: true,
    });
    const search = calls('savedSearches.create')[0].payload as {
      config: { intent: Record<string, unknown> };
    };
    expect(search.config.intent).toMatchObject({
      targetRoles: ['Product designer'],
      seniority: 'Senior',
      location: 'Bristol',
    });
    expect(calls('onboarding.complete')).toHaveLength(1);
    expect(window.localStorage.getItem('kompas.taste.character')).toBe('bunny');
    expect(onComplete).toHaveBeenCalled();
  });

  it('lets you skip setting up Ollama when it isn’t found', async () => {
    backend.mockImplementation(async ({ action }: { action: string }) => {
      if (action === 'settings.get')
        return {
          ok: true,
          data: {
            settings: {
              mode: 'local_only',
              providerId: null,
              modelId: null,
              generationTimeoutMs: null,
              updatedAt: 'x',
            },
            resolvedModel: null,
            warnings: [],
          },
        };
      return {
        ok: false,
        error: { code: 'IO_ERROR', message: 'down', correlationId: id(99) },
      };
    });
    await act(async () =>
      root.render(<TasteOnboarding onComplete={() => undefined} replay />),
    );
    await click(button('LETGOOO'));
    await click(button('DONEEEE'));
    expect(container.textContent).toContain('I can’t find Ollama yet');
    await click(button('Skip for now — I’ll set it up later'));
    expect(container.textContent).toContain('Pass me your CV.');
  });
});
