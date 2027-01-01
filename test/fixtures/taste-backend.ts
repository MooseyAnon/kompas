import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, vi } from 'vitest';

/**
 * A page and a fake backend for Taste component tests. Call
 * `useTasteTestPage()` at the top of a test file. By default the backend
 * has Ollama running with qwen3.5:4b installed, Chrome found, and empty
 * lists. A test can swap answers with `answerWith`.
 */

type Input = {
  module?: string;
  action: string;
  payload: Record<string, unknown>;
};

type Answer = (input: Input) => Promise<unknown>;

export const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const ok = (data: unknown) => ({ ok: true, data });

export const failure = (code = 'NOT_FOUND') => ({
  ok: false,
  error: { code, message: 'x', correlationId: id(99) },
});

export const page = {
  container: null as unknown as HTMLDivElement,
  root: null as unknown as ReturnType<typeof createRoot>,
  backend: null as unknown as ReturnType<typeof vi.fn>,
};

let modelSelected = false;

/** What the fake backend says unless a test says otherwise. */
const defaultAnswer: Answer = async ({ action, payload }) => {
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
  if (action === 'hardware.get') return ok({ profile: machine(16) });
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
    return ok({ items: [localModel('qwen3.5:4b')] });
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
  return failure();
};

/** The hardware check's answer for a Mac with `memoryGb` of memory. */
export function machine(memoryGb: number) {
  return {
    platform: 'darwin',
    architecture: 'arm64',
    cpuLogicalCount: 8,
    totalMemoryBytes: memoryGb * 1024 ** 3,
    freeMemoryBytes: 4 * 1024 ** 3,
    freeDiskBytes: null,
    capturedAt: '2026-12-16T00:00:00.000Z',
    gpuName: null,
    gpuMemoryBytes: null,
  };
}

/** A model Ollama has downloaded. */
export function localModel(modelId: string) {
  return {
    providerId: 'ollama',
    id: modelId,
    displayName: modelId,
    locality: 'local',
    installed: true,
  };
}

/**
 * Answers with `answer` first; whatever it leaves undefined falls back to
 * the default backend.
 */
export function answerWith(
  answer: (input: Input) => Promise<unknown> | unknown,
) {
  page.backend.mockImplementation(async (input: Input) => {
    const mine = await answer(input);
    return mine === undefined ? defaultAnswer(input) : mine;
  });
}

/** The payloads the backend got for `action`, in order. */
export const calls = (action: string) =>
  page.backend.mock.calls
    .map(([input]) => input as Input)
    .filter((input) => input.action === action);

export function button(text: string): HTMLButtonElement {
  return Array.from(page.container.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === text,
  )!;
}

export async function click(target: HTMLElement) {
  await act(async () => target.click());
}

/** Moves the fake clock on, e.g. to let a step blur away and the next arrive. */
export async function advance(ms = 400) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
}

export async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

export async function pressKey(target: HTMLElement, key: string) {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
}

/** A microphone that hears `level` (RMS) from the first moment. */
export function fakeMic(level: number) {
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

/** A microphone macOS won't let the app use. */
export function deniedMic() {
  vi.stubGlobal('navigator', {
    ...navigator,
    mediaDevices: {
      getUserMedia: vi.fn(async () => {
        throw Object.assign(new Error('no'), { name: 'NotAllowedError' });
      }),
    },
  });
}

export function useTasteTestPage() {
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
    page.backend = vi.fn(defaultAnswer);
    vi.stubGlobal('career', { request: page.backend });
    window.localStorage.clear();
    page.container = document.createElement('div');
    document.body.append(page.container);
    page.root = createRoot(page.container);
  });

  afterEach(async () => {
    await act(async () => page.root.unmount());
    page.container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
}
