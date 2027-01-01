// @vitest-environment jsdom
import { fakeLottie } from './fixtures/fake-lottie';
import React, { act } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('lottie-web/build/player/lottie_light', () => fakeLottie());
import { TasteOnboarding } from '../src/renderer/presentation/taste/pages/onboarding/TasteOnboarding';
import {
  advance,
  answerWith,
  button,
  calls,
  click,
  id,
  ok,
  page,
  pressKey,
  type,
  useTasteTestPage,
} from './fixtures/taste-backend';

useTasteTestPage();

const text = () => page.container.textContent ?? '';

async function show(replay = false) {
  const onComplete = vi.fn();
  await act(async () =>
    page.root.render(
      <TasteOnboarding onComplete={onComplete} replay={replay} />,
    ),
  );
  return onComplete;
}

/** Click through the intro to its end, and start. */
async function begin() {
  await click(page.container.querySelector<HTMLElement>('.taste-intro')!);
  expect(page.container.querySelector('.b-end-kopi')).not.toBeNull();
  await click(button('Let’s go!'));
  await advance();
}

/** From the brain step to the roles, skipping what can be skipped. */
async function toRoles(name = 'Sam') {
  await click(button('No CV yet? We can start from scratch.'));
  await advance();
  await type(page.container.querySelector('input')!, name);
  await click(button('That’s me'));
  await advance();
  await click(button('No clue yet 🤷'));
  await advance();
  await click(button('Anywhere’s fine'));
  await advance();
}

/** Ollama is open, but the model hasn't downloaded yet. */
function modelDownloading(isReady: () => boolean = () => false) {
  answerWith(({ action }) =>
    action === 'models.list' && !isReady() ? ok({ items: [] }) : undefined,
  );
}

describe('Taste onboarding', () => {
  it('walks from the intro to a saved profile and a first search', async () => {
    const onComplete = await show();
    // The intro opens with the cards, with no button until its end.
    expect(page.container.querySelector('.taste-intro-cards')).not.toBeNull();
    expect(button('Let’s go!')).toBeUndefined();
    await begin();

    // The brain's ready, so once they've said hi it moves on by itself.
    expect(text()).toContain('Brain connected');
    await click(button('Continue'));
    await advance();

    await click(button('No CV yet? We can start from scratch.'));
    await advance();
    await type(page.container.querySelector('input')!, 'Cil');
    await click(button('That’s me'));
    await advance();

    await click(button('Senior'));
    await click(button('Junior'));
    await click(button('Lock it in'));
    await advance();

    expect(text()).toContain('Where should we look?');
    await type(page.container.querySelector('input')!, 'Bristol');
    await pressKey(page.container.querySelector('input')!, 'Enter');
    await click(button('Remote'));
    await click(button('Continue'));
    await advance();

    expect(text()).toContain('Where are we heading?');
    await click(button('Product designer'));
    const roleInput = page.container.querySelector('input')!;
    await type(roleInput, 'UX researcher');
    await pressKey(roleInput, 'Enter');
    await click(button('Continue'));
    await advance();

    // The character, last, then the app opens.
    expect(text()).toContain('Pick your character.');
    await click(
      page.container.querySelector<HTMLButtonElement>(
        '[aria-label="Try the tangerine hood"]',
      )!,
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
      page.container.querySelector('.taste-ob-finale .taste-id'),
    ).not.toBeNull();
    expect(onComplete).not.toHaveBeenCalled();
    await click(button('See my first job'));
    expect(document.querySelector('.taste-dusk')).not.toBeNull();
    await advance(900);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('lets the brain download while you carry on, then reads the CV', async () => {
    let modelReady = false;
    answerWith(({ module, action }) => {
      if (action === 'models.list' && !modelReady) return ok({ items: [] });
      // A CV added before the brain: its read failed for want of a model.
      if (module === 'cvImports' && action === 'list')
        return ok({
          items: [
            {
              id: id(8),
              status: 'failed',
              diagnostics: { errorCode: 'MODEL_UNAVAILABLE' },
            },
          ],
        });
      if (module === 'cvImports' && action === 'retry')
        return ok({ item: { id: id(8), status: 'processing' } });
      return undefined;
    });
    await show(true);
    await begin();

    expect(text()).toContain('waiting for qwen3.5:4b');
    expect(button('Skip for now, I’ll do it later')).toBeUndefined();
    await click(button('Carry on while it downloads'));
    await advance();
    expect(text()).toContain('Pass me your CV.');
    expect(text()).toContain('Kompas’s brain: downloading…');

    // It lands while they're on another step: the tag says so, and the
    // waiting CV is read, without a click or a jump elsewhere.
    await click(button('No CV yet? We can start from scratch.'));
    await advance();
    expect(calls('retry')).toHaveLength(0);
    modelReady = true;
    await advance(4000);
    expect(text()).toContain('Kompas’s brain is ready ✨');
    expect(calls('retry')[0].payload).toEqual({ importId: id(8) });
    expect(text()).toContain('we won’t use this on your CV');
    await advance(5000);
    expect(page.container.querySelector('.taste-ob-brain-tag')).toBeNull();
  });

  it('offers its own role ideas, and the brain tag leads back to the checklist', async () => {
    modelDownloading();
    await show(true);
    await begin();
    await click(button('Carry on while it downloads'));
    await advance();
    await toRoles();

    for (const idea of [
      'Product designer',
      'Software engineer',
      'Marketing intern',
    ])
      expect(button(idea)).toBeTruthy();
    expect(text()).not.toContain('from your CV');

    await click(
      page.container.querySelector<HTMLElement>('.taste-ob-brain-tag')!,
    );
    await advance();
    expect(text()).toContain('A brain for Kompas.');
  });

  it('fills in the name and place from the CV once it has been read', async () => {
    const candidate = (value: string) => ({ value, status: 'detected' });
    answerWith(({ module, action }) => {
      if (module === 'cvImports' && action === 'list')
        return ok({ items: [{ id: id(8), status: 'ready' }] });
      if (module === 'cvImports' && action === 'get')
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
      return undefined;
    });
    await show(true);
    await begin();
    await click(button('Continue'));
    await advance();
    await click(button('No CV yet? We can start from scratch.'));
    await advance();

    expect(page.container.querySelector('input')!.value).toBe('Sam Rivers');
    await click(button('That’s me'));
    await advance();
    await click(button('No clue yet 🤷'));
    await advance();

    // Leeds is offered first and already picked; it can be unticked.
    expect(button('Leeds').getAttribute('aria-pressed')).toBe('true');
    expect(text()).toContain('From your CV ✨');
    await click(button('Leeds'));
    expect(button('Leeds').getAttribute('aria-pressed')).toBe('false');
  });

  it('can be dragged by a strip along the top of the window', async () => {
    await show();

    const strip = page.container.querySelector('.taste-window-drag');
    expect(strip).not.toBeNull();
    // First, so later controls can mark themselves no-drag over it.
    expect(strip?.parentElement?.firstElementChild).toBe(strip);
  });
});

describe('Taste onboarding intro', () => {
  it('opens with the cards, which scatter and wrap around Kompas', async () => {
    vi.useFakeTimers();
    await show();
    const intro = page.container.querySelector('.taste-intro-cards')!;
    expect(intro.getAttribute('data-scene')).toBe('jump');

    await act(async () => vi.advanceTimersByTime(3700));
    expect(intro.className).toContain('at-scatter at-wrap');
    expect(button('Let’s go!')).toBeUndefined();
  });

  it('hands the opening over to the teaser and ends on Kompas', async () => {
    vi.useFakeTimers();
    await show();
    const opening = page.container.querySelector('.taste-intro-cards')!;

    await act(async () => vi.advanceTimersByTime(12_000));
    expect(opening.getAttribute('data-scene')).toBe('list');

    // The + turns into the question's "job hunting" sticker…
    await act(async () => vi.advanceTimersByTime(1_500));
    expect(opening.getAttribute('data-scene')).toBe('hand');
    expect(page.container.querySelector('.taste-intro-teaser')).toBeNull();

    // …next to "What if", and the teaser takes over from there.
    await act(async () => vi.advanceTimersByTime(1_700));
    expect(page.container.querySelector('.taste-intro-cards')).toBeNull();
    const teaser = page.container.querySelector('.taste-intro-teaser')!;
    await act(async () => vi.advanceTimersByTime(100));
    expect(teaser.getAttribute('data-scene')).toBe('q1');
    expect(text()).toContain('job hunting');

    // "was just a swipe?" follows straight on.
    await act(async () => vi.advanceTimersByTime(300));
    expect(teaser.getAttribute('data-scene')).toBe('q2');

    // Kopi's name writes in beside her; the flashes lead straight to the
    // filled ask box.
    await act(async () => vi.advanceTimersByTime(7_100));
    expect(teaser.getAttribute('data-scene')).toBe('lockup');
    await act(async () => vi.advanceTimersByTime(4_000));
    expect(teaser.getAttribute('data-scene')).toBe('ask');

    await act(async () => vi.advanceTimersByTime(1_800));
    expect(teaser.getAttribute('data-scene')).toBe('begin');
    expect(teaser.querySelector('.b-end-kopi')).not.toBeNull();
    await click(button('Let’s go!'));
    await act(async () => vi.advanceTimersByTime(400));
    expect(text()).toContain('A brain for Kompas.');
  });

  it('waits while the window is in the background', async () => {
    // Pausing clears timers and reads the clock, so fake all of it.
    vi.useRealTimers();
    vi.useFakeTimers();
    await show();
    const intro = page.container.querySelector('.taste-intro-cards')!;

    await act(async () => vi.advanceTimersByTime(800));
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
});
