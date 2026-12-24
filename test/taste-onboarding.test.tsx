// @vitest-environment jsdom
import { fakeLottie } from './lottie-mock';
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

/** Lets a step blur away and the next one arrive. */
async function advance(ms = 400) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
}

/** Click through the intro to its hello. */
async function skipIntro() {
  await click(container.querySelector<HTMLElement>('.taste-intro')!);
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

/** A microphone that hears `level` (RMS) from the first moment. */
function fakeMic(level: number) {
  const stop = vi.fn();
  vi.stubGlobal('navigator', {
    ...navigator,
    mediaDevices: {
      getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop }] })),
    },
  });
  // Each frame is read straight away, so the check settles at once.
  vi.stubGlobal('requestAnimationFrame', (next: FrameRequestCallback) => {
    next(0);
    return 0;
  });
  vi.stubGlobal(
    'AudioContext',
    class {
      createAnalyser() {
        return {
          fftSize: 32,
          getFloatTimeDomainData: (samples: Float32Array) =>
            samples.fill(level),
        };
      }
      createMediaStreamSource() {
        return { connect() {} };
      }
      close() {
        return Promise.resolve();
      }
    },
  );
  return stop;
}

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  // The intros only play while the window has focus; jsdom says it hasn't.
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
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
      if (action === 'browsers.list')
        return ok({
          browsers: [
            {
              id: 'chrome',
              displayName: 'Google Chrome',
              detected: true,
              supported: true,
              launchVerified: null,
            },
          ],
        });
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
  vi.restoreAllMocks();
});

describe('Taste onboarding', () => {
  it('walks from hello to a saved profile and a first search', async () => {
    const onComplete = vi.fn();
    await act(async () =>
      root.render(<TasteOnboarding onComplete={onComplete} />),
    );
    // The mixed intro opens with the cards; a click skips to its end.
    expect(container.querySelector('.taste-intro-cards')).not.toBeNull();
    expect(button('Let’s go!')).toBeUndefined();
    await skipIntro();
    expect(container.querySelector('.b-end-kopi')).not.toBeNull();
    await click(button('Let’s go!'));
    await advance();

    // Brain: it looks straight away; Ollama has the model, so it's picked
    // and its three tasks tick themselves off, as does Chrome.
    expect(container.textContent).toContain('A brain for Kopi.');
    expect(container.textContent).toContain('ollama pull qwen3.5:4b');
    expect(container.textContent).toContain('qwen3.5:4b model, about 3.4 GB');
    expect(
      container.querySelectorAll('.taste-ob-task[data-done]'),
    ).toHaveLength(4);
    expect(container.textContent).toContain('✓ Ollama 0.12.3');
    expect(calls('settings.update')[0].payload).toEqual({
      patch: {
        mode: 'local_only',
        providerId: 'ollama',
        modelId: 'qwen3.5:4b',
      },
    });
    expect(container.textContent).toContain('Brain connected');

    // While it downloads: Chrome is found, and the mic hears them. Then
    // everything's done, so it moves on by itself. Nothing is recorded:
    // the mic is let go straight away.
    expect(container.textContent).toContain('While her brain downloads');
    expect(
      container.querySelectorAll('.taste-ob-task[data-done]'),
    ).toHaveLength(4);
    expect(button('Continue')).toBeDefined();
    const stopMic = fakeMic(0.2);
    await click(button('🎙️ Say hi'));
    expect(stopMic).toHaveBeenCalled();
    expect(
      container.querySelectorAll('.taste-ob-task[data-done]'),
    ).toHaveLength(5);
    expect(calls('capture.begin')).toHaveLength(0);
    await advance(2200);

    // CV: skip it.
    expect(container.textContent).toContain('Pass me your CV.');
    await click(button('No CV yet? We can start from scratch.'));
    await advance();

    // Name, straight after the CV.
    expect(container.textContent).toContain('we won’t use this on your CV');
    await type(container.querySelector('input')!, 'Cil');
    expect(container.textContent).toContain('Nice to meet you, Cil! 🫶');
    await click(button('That’s me'));
    await advance();

    // Levels (several).
    await click(button('Senior'));
    await click(button('Junior'));
    expect(
      container.querySelectorAll('.taste-ob-badge[aria-pressed="true"]'),
    ).toHaveLength(2);
    await click(button('Lock it in'));
    await advance();

    // Places: the dropdown offers matches as you type.
    expect(container.textContent).toContain('Where should we look?');
    await type(container.querySelector('input')!, 'Bri');
    const option = Array.from(
      container.querySelectorAll<HTMLElement>('[role="option"]'),
    ).find((item) => item.textContent?.startsWith('Bristol'))!;
    await act(async () => {
      option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    await click(button('Remote'));
    await click(button('Continue'));
    await advance();

    // Roles: pick a suggestion and type your own.
    expect(container.textContent).toContain('Where are we heading?');
    await click(button('Product designer'));
    const roleInput = container.querySelector('input')!;
    await type(roleInput, 'UX researcher');
    await act(async () => {
      roleInput.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
    });
    expect(button('UX researcher').getAttribute('aria-pressed')).toBe('true');
    await click(button('Continue'));
    await advance();

    // The character, last, then on to their ID card.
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
    await skipIntro();
    await click(button('Let’s go!'));
    await advance();
    expect(container.textContent).toContain('No Ollama yet');
    expect(container.textContent).toContain('Looking for Ollama…');
    expect(container.querySelector('.taste-ob-task[data-done]')).toBeNull();
    await click(button('Skip for now, I’ll do it later'));
    await advance();
    expect(container.textContent).toContain('Pass me your CV.');
  });

  it('ticks the Ollama checklist off as Ollama and the model turn up', async () => {
    let stage: 'none' | 'ollama' | 'ready' = 'none';
    const answer = backend.getMockImplementation()!;
    backend.mockImplementation(
      async (input: { action: string; payload: Record<string, unknown> }) => {
        const missing = {
          ok: false,
          error: { code: 'IO_ERROR', message: 'down', correlationId: id(99) },
        };
        if (input.action === 'provider.health' && stage === 'none')
          return missing;
        if (input.action === 'models.list' && stage === 'none') return missing;
        if (input.action === 'models.list' && stage === 'ollama')
          return { ok: true, data: { items: [] } };
        return answer(input);
      },
    );
    await act(async () =>
      root.render(<TasteOnboarding onComplete={() => undefined} replay />),
    );
    await skipIntro();
    await click(button('Let’s go!'));
    await advance();
    const done = () =>
      container.querySelectorAll('.taste-ob-task[data-done]').length;
    // Chrome is already there; nothing else yet.
    expect(done()).toBe(1);

    // Ollama installed and open: the first two tick, it waits for the model.
    stage = 'ollama';
    await advance(4000);
    expect(done()).toBe(3);
    expect(container.textContent).toContain('waiting for qwen3.5:4b');

    // The model downloaded: all three, and Chrome. The mic check is
    // still to do, so it waits for Continue.
    stage = 'ready';
    await advance(4000);
    expect(done()).toBe(4);
    expect(container.textContent).toContain('Brain connected');
    await advance(2200);
    expect(container.textContent).toContain('A brain for Kopi.');
    await click(button('Continue'));
    await advance();
    expect(container.textContent).toContain('Pass me your CV.');
  });

  it('says what to do with no mic access and no Chrome or Edge', async () => {
    const answer = backend.getMockImplementation()!;
    backend.mockImplementation(
      async (input: { action: string; payload: Record<string, unknown> }) => {
        if (input.action === 'browsers.list')
          return {
            ok: true,
            data: {
              browsers: [
                {
                  id: 'safari',
                  displayName: 'Safari',
                  detected: true,
                  supported: false,
                  launchVerified: null,
                },
              ],
            },
          };
        return answer(input);
      },
    );
    vi.stubGlobal('navigator', {
      ...navigator,
      mediaDevices: {
        getUserMedia: vi.fn(async () => {
          throw Object.assign(new Error('no'), { name: 'NotAllowedError' });
        }),
      },
    });
    await act(async () =>
      root.render(<TasteOnboarding onComplete={() => undefined} replay />),
    );
    await skipIntro();
    await click(button('Let’s go!'));
    await advance();

    expect(container.textContent).toContain(
      'I read job pages with Google Chrome or Microsoft Edge',
    );
    await click(button('🎙️ Say hi'));
    expect(container.textContent).toContain('No mic access, so you’ll type');
    // Without Chrome it doesn't move on by itself; they can carry on.
    await advance(2200);
    expect(container.textContent).toContain('A brain for Kopi.');
    await click(button('Continue'));
    await advance();
    expect(container.textContent).toContain('Pass me your CV.');
  });

  it('lets the brain download while you carry on, then reads the CV', async () => {
    let modelReady = false;
    const answer = backend.getMockImplementation()!;
    backend.mockImplementation(
      async (input: {
        module?: string;
        action: string;
        payload: Record<string, unknown>;
      }) => {
        const ok = (data: unknown) => ({ ok: true, data });
        if (input.action === 'models.list' && !modelReady)
          return ok({ items: [] });
        // A CV added before the brain: its read failed for want of a model.
        if (input.module === 'cvImports' && input.action === 'list')
          return ok({
            items: [
              {
                id: id(8),
                status: 'failed',
                diagnostics: { errorCode: 'MODEL_UNAVAILABLE' },
              },
            ],
          });
        if (input.module === 'cvImports' && input.action === 'retry')
          return ok({ item: { id: id(8), status: 'processing' } });
        return answer(input);
      },
    );
    await act(async () =>
      root.render(<TasteOnboarding onComplete={() => undefined} replay />),
    );
    await skipIntro();
    await click(button('Let’s go!'));
    await advance();

    // Ollama's open but the model isn't there yet: carry on.
    expect(container.textContent).toContain('waiting for qwen3.5:4b');
    expect(button('Skip for now, I’ll do it later')).toBeUndefined();
    await click(button('Carry on while it downloads'));
    await advance();
    expect(container.textContent).toContain('Pass me your CV.');
    expect(container.textContent).toContain('Kopi’s brain: downloading…');

    // It lands while they're on another step: the tag says so, and the
    // waiting CV is read, without a click.
    await click(button('No CV yet? We can start from scratch.'));
    await advance();
    expect(calls('retry')).toHaveLength(0);
    modelReady = true;
    await advance(4000);
    expect(container.textContent).toContain('Kopi’s brain is ready ✨');
    expect(calls('retry')[0].payload).toEqual({ importId: id(8) });
    // Still on the name step: it doesn't jump them anywhere.
    expect(container.textContent).toContain('we won’t use this on your CV');
    await advance(5000);
    expect(container.querySelector('.taste-ob-brain-tag')).toBeNull();
  });

  it('says it will suggest roles once the brain is ready', async () => {
    const answer = backend.getMockImplementation()!;
    backend.mockImplementation(
      async (input: { action: string; payload: Record<string, unknown> }) => {
        if (input.action === 'models.list')
          return { ok: true, data: { items: [] } };
        return answer(input);
      },
    );
    await act(async () =>
      root.render(<TasteOnboarding onComplete={() => undefined} replay />),
    );
    await skipIntro();
    await click(button('Let’s go!'));
    await advance();
    await click(button('Carry on while it downloads'));
    await advance();
    await click(button('No CV yet? We can start from scratch.'));
    await advance();
    await type(container.querySelector('input')!, 'Sam');
    await click(button('That’s me'));
    await advance();
    await click(button('No clue yet 🤷'));
    await advance();
    await click(button('Anywhere’s fine'));
    await advance();

    expect(container.textContent).toContain('Where are we heading?');
    expect(container.textContent).toContain(
      'Once my brain’s ready, I’ll pick some from your CV 🧠',
    );
    // The tag leads back to the checklist.
    await click(container.querySelector<HTMLElement>('.taste-ob-brain-tag')!);
    await advance();
    expect(container.textContent).toContain('A brain for Kopi.');
  });

  it('fills in the name and place from the CV once it has been read', async () => {
    const answer = backend.getMockImplementation()!;
    const candidate = (value: string) => ({ value, status: 'detected' });
    backend.mockImplementation(
      async (input: {
        module?: string;
        action: string;
        payload: Record<string, unknown>;
      }) => {
        const ok = (data: unknown) => ({ ok: true, data });
        if (input.module === 'cvImports' && input.action === 'list')
          return ok({ items: [{ id: id(8), status: 'ready' }] });
        if (input.module === 'cvImports' && input.action === 'get')
          return ok({
            item: {
              id: id(8),
              status: 'ready',
              draft: {
                profile: {
                  displayName: candidate('Sam Rivers'),
                  location: candidate('Leeds'),
                },
              },
            },
          });
        return answer(input);
      },
    );
    await act(async () =>
      root.render(<TasteOnboarding onComplete={() => undefined} replay />),
    );
    await skipIntro();
    await click(button('Let’s go!'));
    await advance();
    expect(container.textContent).toContain('Brain connected');
    await click(button('Continue'));
    await advance();
    await click(button('No CV yet? We can start from scratch.'));
    await advance();

    const name = container.querySelector('input')!;
    expect(name.value).toBe('Sam Rivers');
    expect(container.textContent).toContain('From your CV ✨');
    await type(name, 'Sam');
    expect(container.textContent).toContain('we won’t use this on your CV');
    await click(button('That’s me'));
    await advance();
    await click(button('No clue yet 🤷'));
    await advance();

    // Leeds is offered first and already picked; it can be unticked.
    expect(button('Leeds').getAttribute('aria-pressed')).toBe('true');
    expect(container.textContent).toContain('From your CV ✨');
    await click(button('Leeds'));
    expect(button('Leeds').getAttribute('aria-pressed')).toBe('false');
  });

  it('plays an intro through its scenes to hello on its own', async () => {
    vi.useFakeTimers();
    window.localStorage.setItem('kompas.intro', 'cards');
    await act(async () =>
      root.render(<TasteOnboarding onComplete={() => undefined} />),
    );
    const intro = container.querySelector('.taste-intro-cards')!;
    expect(intro.getAttribute('data-scene')).toBe('jump');

    await act(async () => vi.advanceTimersByTime(3700));
    expect(intro.className).toContain('at-scatter at-wrap');
    expect(button('Let’s go!')).toBeUndefined();

    await act(async () => vi.advanceTimersByTime(16_700));
    expect(intro.getAttribute('data-scene')).toBe('begin');
    expect(button('Let’s go!')).toBeDefined();
  });

  it('switches to the teaser from the dev picker, and it ends by 14s', async () => {
    vi.useFakeTimers();
    await act(async () =>
      root.render(<TasteOnboarding onComplete={() => undefined} />),
    );
    await click(button('B · Teaser'));
    expect(window.localStorage.getItem('kompas.intro')).toBe('teaser');
    const teaser = container.querySelector('.taste-intro-teaser')!;
    // A blank first beat, so the question can transition in.
    expect(teaser.getAttribute('data-scene')).toBe('blank');
    await act(async () => vi.advanceTimersByTime(50));
    expect(teaser.getAttribute('data-scene')).toBe('q1');
    expect(container.textContent).toContain('swipe?');

    await act(async () => vi.advanceTimersByTime(13_000));
    expect(teaser.getAttribute('data-scene')).toBe('begin');
    await click(button('Let’s go!'));
    await act(async () => vi.advanceTimersByTime(400));
    expect(container.textContent).toContain('A brain for Kopi.');
  });

  it('mixes the cards opening into the teaser and ends on Kopi', async () => {
    vi.useFakeTimers();
    await act(async () =>
      root.render(<TasteOnboarding onComplete={() => undefined} />),
    );
    expect(button('Mix').getAttribute('aria-pressed')).toBe('true');
    const cards = container.querySelector('.taste-intro-cards')!;

    await act(async () => vi.advanceTimersByTime(13_300));
    expect(cards.getAttribute('data-scene')).toBe('list');

    // The + turns into the question's "job hunting" sticker…
    await act(async () => vi.advanceTimersByTime(1_800));
    expect(cards.getAttribute('data-scene')).toBe('hand');
    expect(container.querySelector('.taste-intro-teaser')).toBeNull();

    // …next to "What if", and the teaser takes over from there.
    await act(async () => vi.advanceTimersByTime(1_900));
    expect(container.querySelector('.taste-intro-cards')).toBeNull();
    const teaser = container.querySelector('.taste-intro-teaser')!;
    await act(async () => vi.advanceTimersByTime(100));
    expect(teaser.getAttribute('data-scene')).toBe('q1');
    expect(container.textContent).toContain('job hunting');
    expect(button('Let’s go!')).toBeUndefined();

    // No separate hello: Kopi pops up by the ask box with the button.
    await act(async () => vi.advanceTimersByTime(20_600));
    expect(teaser.getAttribute('data-scene')).toBe('begin');
    expect(teaser.querySelector('.b-end-kopi')).not.toBeNull();
    expect(container.textContent).not.toContain('Oh,hey.Youmadeit.');
    await click(button('Let’s go!'));
    await act(async () => vi.advanceTimersByTime(400));
    expect(container.textContent).toContain('A brain for Kopi.');
  });

  it('waits while the window is in the background', async () => {
    // Pausing clears timers and reads the clock, so fake all of it.
    vi.useRealTimers();
    vi.useFakeTimers();
    window.localStorage.setItem('kompas.intro', 'cards');
    await act(async () =>
      root.render(<TasteOnboarding onComplete={() => undefined} />),
    );
    const intro = container.querySelector('.taste-intro-cards')!;

    await act(async () => vi.advanceTimersByTime(1_000));
    vi.mocked(document.hasFocus).mockReturnValue(false);
    await act(async () => window.dispatchEvent(new Event('blur')));
    expect(intro.className).toContain('is-paused');

    // Long enough to have reached the orbit, had it kept playing.
    await act(async () => vi.advanceTimersByTime(10_000));
    expect(intro.getAttribute('data-scene')).toBe('jump');

    // Back in front, it carries on from where it stopped.
    vi.mocked(document.hasFocus).mockReturnValue(true);
    await act(async () => window.dispatchEvent(new Event('focus')));
    expect(intro.className).not.toContain('is-paused');
    await act(async () => vi.advanceTimersByTime(300));
    expect(intro.getAttribute('data-scene')).toBe('scatter');
  });

  it('keeps the original intro one pick away', async () => {
    window.localStorage.setItem('kompas.intro', 'film');
    await act(async () =>
      root.render(<TasteOnboarding onComplete={() => undefined} />),
    );
    expect(container.textContent).toContain('lecture halls 📚');
    expect(button('Original').getAttribute('aria-pressed')).toBe('true');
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
