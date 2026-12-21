// @vitest-environment jsdom
import { fakeLottie } from './lottie-mock';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('lottie-web/build/player/lottie_light', () => fakeLottie());

const { EXIT_MS, SkillChat } =
  await import('../src/renderer/presentation/taste/skills/SkillChat');
const { answers, unasked, opener } =
  await import('../src/renderer/presentation/taste/skills/skillTalk');

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let backend: ReturnType<typeof vi.fn>;
let skills: string[];

const button = (text: string) =>
  Array.from(container.querySelectorAll('button')).find((b) =>
    b.textContent?.includes(text),
  )!;

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  skills = ['Figma'];
  backend = vi.fn(
    async ({
      action,
      payload,
    }: {
      action: string;
      payload: Record<string, unknown>;
    }) => {
      const ok = (data: unknown) => ({ ok: true, data });
      if (action === 'skills.list') return ok({ names: skills });
      if (action === 'skills.replace') {
        skills = payload.names as string[];
        return ok({ names: skills });
      }
      if (action === 'experiences.create') return ok({ item: payload });
      return {
        ok: false,
        error: { code: 'NOT_FOUND', message: 'x', correlationId: 'x' },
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

describe('the companion’s skill check-ins', () => {
  it('asks in our voice, and never twice', () => {
    expect(opener('CAD')).toBe('Hey, heard of CAD before? 👀');
    expect(opener('5+ years designing for fintech products')).toContain(
      'does this sound like you',
    );
    expect(unasked(['CAD', 'cad', 'Rust'])).toEqual(['CAD', 'Rust']);
  });

  it('pops up, learns a skill with a story, then moves on after a nope', async () => {
    const learned = vi.fn();
    await act(async () =>
      root.render(<SkillChat skills={['CAD', 'Rust']} onLearned={learned} />),
    );
    expect(container.textContent).toBe('');

    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(container.textContent).toContain('Hey, heard of CAD before?');

    await act(async () => button('Yep').click());
    expect(container.textContent).toContain('How confident are you with CAD?');
    await act(async () => button('Could use it').click());
    expect(container.textContent).toContain('tell me about a time');
    await act(async () => button('Type it').click());
    // The question stays in view while typing, and there's a way back to
    // saying it out loud.
    expect(container.textContent).toContain('tell me about a time');
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>(
          '[aria-label="Back: say it out loud instead"]',
        )!
        .click(),
    );
    expect(container.querySelector('textarea')).toBeNull();
    await act(async () => button('Type it').click());

    const box = container.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
      )!.set!.call(box, 'Modelled a phone stand for a uni project');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => button('Send').click());

    expect(skills).toEqual(['Figma', 'CAD']);
    const story = backend.mock.calls.find(
      ([input]) => input.action === 'experiences.create',
    )![0].payload;
    expect(story).toMatchObject({
      category: 'other',
      roleTitle: 'CAD',
      description: 'Modelled a phone stand for a uni project',
    });
    expect(learned).toHaveBeenCalledWith('CAD');
    expect(answers().cad).toMatchObject({ heard: true, confidence: 'help' });

    // She hops into a hole to rest, then comes back with the next one;
    // "nope" moves on.
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(container.querySelector('.taste-chat[data-leaving]')).not.toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(EXIT_MS);
    });
    expect(container.textContent).toBe('');
    await act(async () => {
      vi.advanceTimersByTime(25_000);
    });
    expect(container.textContent).toContain('Hey, heard of Rust before?');
    await act(async () => button('Nope').click());
    expect(answers().rust).toMatchObject({ heard: false });
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    await act(async () => {
      vi.advanceTimersByTime(EXIT_MS);
    });
    expect(container.textContent).toBe('');
  });
});
