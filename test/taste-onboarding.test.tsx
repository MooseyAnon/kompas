// @vitest-environment jsdom
import { fakeLottie, lottiePlayers } from './lottie-mock';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('lottie-web/build/player/lottie_light', () => fakeLottie());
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
      if (action === 'provider.health')
        return ok({ item: { runtimeVersion: '0.12.3' } });
      if (action === 'profile.get')
        return ok({
          profile: {
            id: id(1),
            displayName: 'Cil',
            currentStage: null,
            currentRole: null,
            location: null,
            summary: null,
            createdAt: '2026-12-16T00:00:00.000Z',
            updatedAt: '2026-12-16T00:00:00.000Z',
          },
        });
      if (action === 'skills.list') return ok({ names: [] });
      if (action === 'list') return ok({ items: [], nextCursor: null });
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
    expect(container.textContent).toContain('lecture halls 📚');
    expect(container.textContent).toContain('Oh,hey.Youmadeit.');
    await click(button('Let’s go!'));

    // Brain: Ollama is running with a model, so Done picks it.
    expect(container.textContent).toContain('A brain for Kopi.');
    expect(container.textContent).toContain('ollama pull qwen3.5:4b');
    expect(container.textContent).toContain('qwen3.5:4b model, about 3.4 GB');
    await click(button('Continue'));
    expect(container.textContent).toContain('✓ Ollama 0.12.3');
    expect(calls('settings.update')[0].payload).toEqual({
      patch: {
        mode: 'local_only',
        providerId: 'ollama',
        modelId: 'qwen3.5:4b',
      },
    });
    expect(container.textContent).toContain('Brain connected');
    await act(async () => {
      vi.advanceTimersByTime(1300);
    });

    // CV: skip it.
    expect(container.textContent).toContain('Pass me your CV.');
    await click(button('No CV yet? We can start from scratch.'));

    // Roles: pick a suggestion and type your own.
    expect(container.textContent).toContain('Where are we heading?');
    await click(button('PRODUCT DESIGNER'));
    const roleInput = container.querySelector('input')!;
    await type(roleInput, 'UX researcher');
    await act(async () => {
      roleInput.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
    });
    expect(button('UX RESEARCHER').getAttribute('aria-pressed')).toBe('true');
    await click(button('Continue'));

    // Places: the dropdown offers matches as you type.
    expect(container.textContent).toContain('Where should we look?');
    await type(container.querySelector('input')!, 'Bri');
    const option = Array.from(
      container.querySelectorAll<HTMLElement>('[role="option"]'),
    ).find((item) => item.textContent?.startsWith('Bristol'))!;
    await act(async () => {
      option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    await click(button('REMOTE'));
    await click(button('Continue'));

    // Levels (several), name, sidekick.
    await click(button('Senior'));
    await click(button('Junior'));
    expect(
      container.querySelectorAll('.taste-ob-badge[aria-pressed="true"]'),
    ).toHaveLength(2);
    await click(button('Lock it in'));
    expect(container.textContent).toContain('we won’t use this on your CV');
    await type(container.querySelector('input')!, 'Cil');
    expect(container.textContent).toContain('Nice to meet you, Cil! 🫶');
    await click(button('That’s me'));
    expect(container.textContent).toContain('Pick your character.');
    expect(container.textContent).toContain('Tomato');
    await click(
      container.querySelector<HTMLButtonElement>(
        '[aria-label="Try the tangerine hood"]',
      )!,
    );
    expect(container.querySelector('.taste-hoods-name')?.textContent).toBe(
      'Tangerine',
    );
    // Only the look on show moves; the rest hold still.
    const moving = lottiePlayers.filter((player) =>
      player.calls.some((call) => call[0] === 'playSegments'),
    );
    expect(moving.length).toBeGreaterThan(0);
    await click(button('Select character'));

    expect(calls('profile.update')[0].payload).toEqual({
      patch: { displayName: 'Cil' },
    });
    const target = (roleTitle: string) => ({
      roleTitle,
      targetLevel: 'Junior, Senior',
      location: 'Bristol, Remote',
      active: true,
    });
    expect(calls('targets.create').map((call) => call.payload)).toEqual([
      target('Product designer'),
      target('UX researcher'),
    ]);
    const search = calls('savedSearches.create')[0].payload as {
      config: { intent: Record<string, unknown> };
    };
    expect(search.config.intent).toMatchObject({
      targetRoles: ['Product designer', 'UX researcher'],
      seniority: 'Junior',
      location: 'Bristol',
    });
    expect(calls('onboarding.complete')).toHaveLength(1);
    expect(window.localStorage.getItem('kompas.taste.hood')).toBe('tangerine');

    // The new ID card drops in, then the app opens.
    expect(
      container.querySelector('.taste-ob-finale .taste-id'),
    ).not.toBeNull();
    expect(container.querySelector('.taste-ob-finale')?.textContent).toContain(
      'NAMECil',
    );
    expect(onComplete).not.toHaveBeenCalled();
    await click(button('See my first job'));
    expect(document.querySelector('.taste-dusk')).not.toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(900);
    });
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
    await click(button('Let’s go!'));
    await click(button('Continue'));
    expect(container.textContent).toContain('Hmm, no Ollama yet');
    await click(button('Skip for now, I’ll do it later'));
    expect(container.textContent).toContain('Pass me your CV.');
  });
});

describe('Taste search setup', () => {
  it('updates a search saved with limits this version no longer allows', async () => {
    const { aimSearch } =
      await import('../src/renderer/presentation/taste/searchSetup');
    const { newJobDiscoveryConfiguration } =
      await import('../src/shared/contracts/job-discovery');
    const old = newJobDiscoveryConfiguration();
    const stale = {
      ...old,
      name: 'Design',
      intent: { ...old.intent, targetRoles: ['Senior product designer'] },
      run: { ...old.run, maxNewCandidates: 999 },
    };
    backend.mockImplementation(
      async ({ action, payload }: { action: string; payload: unknown }) => {
        if (action === 'savedSearches.list')
          return {
            ok: true,
            data: { items: [{ id: id(8), config: stale }], nextCursor: null },
          };
        if (action === 'savedSearches.update')
          return {
            ok: true,
            data: { item: { id: id(8), ...(payload as object) } },
          };
        return {
          ok: false,
          error: { code: 'NOT_FOUND', message: 'x', correlationId: id(99) },
        };
      },
    );

    await aimSearch({ roles: ['Product designer'], level: 'Senior' });
    const sent = calls('savedSearches.update')[0].payload as {
      config: {
        run: { maxNewCandidates: number };
        intent: { targetRoles: string[] };
      };
    };
    expect(sent.config.run.maxNewCandidates).toBe(old.run.maxNewCandidates);
    expect(sent.config.intent.targetRoles).toEqual([
      'Product designer',
      'Senior product designer',
    ]);
  });
});
