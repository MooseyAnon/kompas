// @vitest-environment jsdom
import { fakeLottie } from './fixtures/fake-lottie';
import React, { act, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('lottie-web/build/player/lottie_light', () => fakeLottie());
import { useBrain } from '../src/renderer/presentation/taste/brain/useBrain';
import { BrainStep } from '../src/renderer/presentation/taste/pages/onboarding/steps/BrainStep';
import { CvStep } from '../src/renderer/presentation/taste/pages/onboarding/steps/CvStep';
import { LevelStep } from '../src/renderer/presentation/taste/pages/onboarding/steps/LevelStep';
import { LookStep } from '../src/renderer/presentation/taste/pages/onboarding/steps/LookStep';
import { NameStep } from '../src/renderer/presentation/taste/pages/onboarding/steps/NameStep';
import { PickManyStep } from '../src/renderer/presentation/taste/pages/onboarding/steps/PickManyStep';
import { matchPlaces } from '../src/renderer/presentation/taste/pages/onboarding/steps/places';
import {
  advance,
  answerWith,
  button,
  calls,
  click,
  deniedMic,
  failure,
  fakeMic,
  localModel,
  ok,
  page,
  pressKey,
  type,
  useTasteTestPage,
} from './fixtures/taste-backend';

useTasteTestPage();

const doneTasks = () =>
  page.container.querySelectorAll('.taste-ob-task[data-done]').length;

/** The brain step as setup shows it, watching for Ollama from the start. */
function Brain({ onNext }: { onNext: () => void }) {
  const brain = useBrain(true);
  return <BrainStep brain={brain} onNext={onNext} />;
}

async function showBrain() {
  const onNext = vi.fn();
  await act(async () => page.root.render(<Brain onNext={onNext} />));
  return onNext;
}

/** The text of the pressed (picked) buttons. */
const pressed = () =>
  Array.from(
    page.container.querySelectorAll('button[aria-pressed="true"]'),
  ).map((item) => item.textContent?.trim());

describe('Taste brain step', () => {
  it('picks the model Ollama has, ticks the checklist off and moves on', async () => {
    const onNext = await showBrain();

    expect(page.container.textContent).toContain('A brain for Kompas.');
    expect(page.container.textContent).toContain('ollama pull qwen3.5:4b');
    expect(page.container.textContent).toContain(
      'qwen3.5:4b model, about 3.4 GB',
    );
    expect(page.container.textContent).toContain('✓ Ollama 0.12.3');
    expect(calls('settings.update')[0].payload).toEqual({
      patch: {
        mode: 'local_only',
        providerId: 'ollama',
        modelId: 'qwen3.5:4b',
      },
    });
    expect(page.container.textContent).toContain('Brain connected');
    // Ollama, the model and its pick, and Chrome.
    expect(doneTasks()).toBe(4);

    // The mic hears them, and is let go straight away: nothing recorded.
    const stopMic = fakeMic(0.2);
    await click(button('🎙️ Say hi'));
    expect(stopMic).toHaveBeenCalled();
    expect(calls('capture.begin')).toHaveLength(0);
    expect(doneTasks()).toBe(5);

    // Everything's done, so it moves on by itself.
    expect(onNext).not.toHaveBeenCalled();
    await advance(2200);
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('offers to skip when Ollama isn’t found', async () => {
    answerWith(({ action }) =>
      action === 'settings.get' ? undefined : failure('IO_ERROR'),
    );
    const onNext = await showBrain();

    expect(page.container.textContent).toContain('No Ollama yet');
    expect(page.container.textContent).toContain('Looking for Ollama…');
    expect(doneTasks()).toBe(0);
    await click(button('Skip for now, I’ll do it later'));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('ticks the checklist off as Ollama and the model turn up', async () => {
    let stage: 'none' | 'ollama' | 'ready' = 'none';
    answerWith(({ action }) => {
      if (
        stage === 'none' &&
        (action === 'provider.health' || action === 'models.list')
      )
        return failure('IO_ERROR');
      if (stage === 'ollama' && action === 'models.list')
        return ok({ items: [] });
      return undefined;
    });
    const onNext = await showBrain();
    // Chrome is already there; nothing else yet.
    expect(doneTasks()).toBe(1);

    // Ollama installed and open: it waits for the model.
    stage = 'ollama';
    await advance(4000);
    expect(doneTasks()).toBe(3);
    expect(page.container.textContent).toContain('waiting for qwen3.5:4b');

    // The model's there. The mic check is still to do, so it waits.
    stage = 'ready';
    await advance(4000);
    expect(doneTasks()).toBe(4);
    expect(page.container.textContent).toContain('Brain connected');
    await advance(2200);
    expect(onNext).not.toHaveBeenCalled();
    await click(button('Continue'));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('counts any supported model, a Gemma 4 included', async () => {
    answerWith(({ action }) =>
      action === 'models.list'
        ? ok({ items: [localModel('gemma4:e4b')] })
        : undefined,
    );
    await showBrain();

    expect(page.container.textContent).toContain('Brain connected');
    expect(calls('settings.update')[0].payload).toEqual({
      patch: {
        mode: 'local_only',
        providerId: 'ollama',
        modelId: 'gemma4:e4b',
      },
    });
  });

  it('asks before using a model outside the supported list', async () => {
    answerWith(({ action }) =>
      action === 'models.list'
        ? ok({ items: [localModel('llama3.2:3b')] })
        : undefined,
    );
    await showBrain();

    expect(page.container.textContent).toContain('I see other models');
    expect(calls('settings.update')).toHaveLength(0);
    await click(button('Use llama3.2:3b anyway'));
    expect(calls('settings.update')[0].payload).toEqual({
      patch: {
        mode: 'local_only',
        providerId: 'ollama',
        modelId: 'llama3.2:3b',
      },
    });
    expect(page.container.textContent).toContain('Brain connected');
  });

  it('says what to do with no mic access and no Chrome or Edge', async () => {
    answerWith(({ action }) =>
      action === 'browsers.list'
        ? ok({
            browsers: [
              {
                id: 'safari',
                displayName: 'Safari',
                detected: true,
                supported: false,
                launchVerified: null,
              },
            ],
          })
        : undefined,
    );
    deniedMic();
    const onNext = await showBrain();

    expect(page.container.textContent).toContain(
      'I read job pages with Google Chrome or Microsoft Edge',
    );
    await click(button('🎙️ Say hi'));
    expect(page.container.textContent).toContain(
      'No mic access, so you’ll type',
    );
    // Without Chrome it doesn't move on by itself; they can carry on.
    await advance(2200);
    expect(onNext).not.toHaveBeenCalled();
    await click(button('Continue'));
    expect(onNext).toHaveBeenCalledTimes(1);
  });
});

describe('Taste setup steps', () => {
  it('carries on from the CV step without a CV', async () => {
    const onNext = vi.fn();
    await act(async () =>
      page.root.render(<CvStep brainReady onNext={onNext} />),
    );

    expect(page.container.textContent).toContain('Pass me your CV.');
    await click(button('No CV yet? We can start from scratch.'));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('fills the name in from the CV until they type their own', async () => {
    function Name({ fromCv }: { fromCv: string | null }) {
      const [name, setName] = useState('');
      return (
        <NameStep
          value={name}
          fromCv={fromCv}
          onChange={setName}
          onNext={() => undefined}
        />
      );
    }
    await act(async () => page.root.render(<Name fromCv={null} />));
    expect(page.container.textContent).toContain(
      'we won’t use this on your CV',
    );
    expect(page.container.textContent).toContain('I’m Kompas, btw 👋');

    await act(async () => page.root.render(<Name fromCv="Sam Rivers" />));
    const input = page.container.querySelector('input')!;
    expect(input.value).toBe('Sam Rivers');
    expect(page.container.textContent).toContain('From your CV ✨');

    await type(input, 'Sam');
    expect(page.container.textContent).toContain(
      'we won’t use this on your CV',
    );
    expect(page.container.textContent).toContain('Nice to meet you, Sam! 🫶');
  });

  it('keeps the picked levels in the list’s order', async () => {
    function Levels() {
      const [levels, setLevels] = useState<string[]>([]);
      return (
        <LevelStep
          values={levels}
          onChange={setLevels}
          onNext={() => undefined}
        />
      );
    }
    await act(async () => page.root.render(<Levels />));
    expect(button('Lock it in')).toBeUndefined();

    await click(button('Senior'));
    await click(button('Junior'));
    expect(pressed()).toEqual(['Junior', 'Senior']);
    expect(button('Lock it in')).toBeDefined();
  });

  it('suggests places as you type and adds what you type on Enter', async () => {
    const onNext = vi.fn();
    function Places() {
      const [places, setPlaces] = useState<string[]>([]);
      return (
        <PickManyStep
          title="Where should we *look*?"
          placeholder="Type a city or country"
          ideas={['London', 'Remote']}
          values={places}
          tone="green"
          bubble="Close to home or far away?"
          skipLabel="Anywhere’s fine"
          suggest={matchPlaces}
          onChange={setPlaces}
          onNext={onNext}
        />
      );
    }
    await act(async () => page.root.render(<Places />));
    const input = page.container.querySelector('input')!;

    await type(input, 'Bri');
    const option = Array.from(
      page.container.querySelectorAll<HTMLElement>('[role="option"]'),
    ).find((item) => item.textContent?.startsWith('Bristol'))!;
    await act(async () => {
      option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    await click(button('Remote'));
    await type(input, 'Lagos');
    await pressKey(input, 'Enter');

    expect(pressed()).toEqual(['Remote', 'Bristol', 'Lagos']);
    await click(button('Continue'));
    expect(onNext).toHaveBeenCalledWith(['Bristol', 'Remote', 'Lagos']);
  });

  it('offers places A–Z, the ones starting with what’s typed first', () => {
    // UK cities, then cities abroad, then anything else that contains it.
    expect(matchPlaces('li', 10).map((place) => place.name)).toEqual([
      'Liverpool',
      'Lisbon',
      'Berlin',
      'Dublin',
      'Melbourne',
      'Sydney',
      'Tallinn',
      'Australia',
    ]);
  });

  it('says what went wrong when the last step can’t save', async () => {
    await act(async () =>
      page.root.render(
        <LookStep
          value="tomato"
          busy={false}
          problem="Oops, couldn’t save your name 😭 Try again?"
          onChange={() => undefined}
          onFinish={() => undefined}
        />,
      ),
    );

    expect(page.container.textContent).toContain('Pick your character.');
    expect(page.container.querySelector('[role="alert"]')?.textContent).toBe(
      'Oops, couldn’t save your name 😭 Try again?',
    );
  });
});
