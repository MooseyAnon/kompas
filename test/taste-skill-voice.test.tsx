// @vitest-environment jsdom
import { fakeLottie } from './lottie-mock';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('lottie-web/build/player/lottie_light', () => fakeLottie());

// A stand-in microphone: starts, hears a little, and stops with a saved
// recording.
const recorder = vi.hoisted(() => ({
  start: vi.fn(async () => undefined),
  stop: vi.fn(async () => ({ id: 'rec-1' })),
  cancel: vi.fn(async () => undefined),
  dispose: vi.fn(),
}));
vi.mock('../src/renderer/audio/capture', () => ({
  MicrophoneRecorder: class {
    constructor(private handlers: { onLevel?: (level: number) => void }) {}
    start = async () => {
      await recorder.start();
      this.handlers.onLevel?.(0.3);
    };
    stop = recorder.stop;
    cancel = recorder.cancel;
    dispose = recorder.dispose;
  },
}));

const { SkillChat } =
  await import('../src/renderer/presentation/taste/skills/SkillChat');

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let jobs: {
  status: string;
  errorCode: string | null;
  transcriptId: string | null;
}[];

const button = (text: string) =>
  Array.from(container.querySelectorAll('button')).find((b) =>
    b.textContent?.includes(text),
  )!;

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  jobs = [
    { status: 'failed', errorCode: 'timed_out', transcriptId: null },
    { status: 'succeeded', errorCode: null, transcriptId: 't-1' },
  ];
  const backend = vi.fn(async ({ action }: { action: string }) => {
    const ok = (data: unknown) => ({ ok: true, data });
    if (action === 'stt.providers.list')
      return ok({ items: [{ providerId: 'whisper-cpp', ready: true }] });
    if (action === 'stt.jobs.start') {
      const job = jobs.shift()!;
      return ok({ job: { id: 'job', ...job } });
    }
    if (action === 'stt.transcripts.get')
      return ok({ transcript: { text: 'I built a card reader stand in CAD' } });
    return {
      ok: false,
      error: { code: 'NOT_FOUND', message: 'x', correlationId: 'x' },
    };
  });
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

describe('answering Kopi out loud', () => {
  it('records, says why the words didn’t come, and retries without re-recording', async () => {
    await act(async () => root.render(<SkillChat skills={['CAD']} />));
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    await act(async () => button('Yep').click());
    await act(async () => button('Could use it').click());
    await act(async () => button('Say it').click());
    expect(container.textContent).toContain('Listening…');
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(container.textContent).toContain('0:05');
    expect(container.textContent).not.toContain('can’t hear anything');

    await act(async () => button('Done').click());
    expect(recorder.stop).toHaveBeenCalled();
    expect(container.textContent).toContain('took too long');
    expect(container.textContent).toContain(
      'tell me about a time you used CAD',
    );

    await act(async () => button('Try writing it again').click());
    expect(container.querySelector('textarea')!.value).toBe(
      'I built a card reader stand in CAD',
    );
    expect(container.textContent).toContain('Here’s what I heard');
    expect(recorder.start).toHaveBeenCalledTimes(1);
  });
});
