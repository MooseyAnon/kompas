// @vitest-environment jsdom
import { fakeLottie } from './fixtures/fake-lottie';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/renderer/App';
import {
  readTheme,
  replayOnboarding,
  saveTheme,
} from '../src/renderer/presentation/taste/theme';

vi.mock('lottie-web/build/player/lottie_light', () => fakeLottie());

const onboarding = vi.hoisted(() => ({ completed: true }));

vi.mock('../src/renderer/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/renderer/api')>()),
  getOnboardingStatus: vi.fn(async () => ({ ...onboarding })),
}));

// Onboarding has its own tests; here it only needs to say it's finished.
vi.mock(
  '../src/renderer/presentation/taste/pages/onboarding/TasteOnboarding',
  () => ({
    TasteOnboarding: ({
      onComplete,
      replay = false,
    }: {
      onComplete: () => void;
      replay?: boolean;
    }) => (
      <div data-testid="taste-onboarding" data-replay={replay || undefined}>
        <button type="button" onClick={onComplete}>
          Finish onboarding
        </button>
      </div>
    ),
  }),
);

// Job discovery has its own tests; here Home only needs to show.
vi.mock('../src/renderer/presentation/taste/pages/home/JobDiscovery', () => ({
  JobDiscovery: () => <h1>Home</h1>,
}));

vi.mock('../src/renderer/pages/onboarding/Onboarding', () => ({
  Onboarding: () => <div data-testid="classic-onboarding" />,
}));

// The classic shell loads every classic page; these tests only need to
// know which look is showing.
vi.mock('../src/renderer/presentation/Shell', () => ({
  Shell: () => <div data-testid="classic-shell" />,
}));

let root: ReturnType<typeof createRoot>;
let container: HTMLDivElement;

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  window.localStorage.clear();
  onboarding.completed = true;
});

async function renderApp() {
  await act(async () => root.render(<App />));
}

function shown(testId: string): boolean {
  return Boolean(container.querySelector(`[data-testid="${testId}"]`));
}

function button(name: string): HTMLButtonElement {
  const match = [...container.querySelectorAll('button')].find(
    (candidate) =>
      candidate.getAttribute('aria-label') === name ||
      candidate.textContent?.trim() === name,
  );
  if (!match) throw new Error(`No "${name}" button`);

  return match;
}

function heading(): string | undefined {
  return (
    container.querySelector('.taste-page:not([hidden]) h1')?.textContent ??
    undefined
  );
}

describe('Taste shell', () => {
  it('opens the classic look by default', async () => {
    await renderApp();

    expect(shown('classic-shell')).toBe(true);
    expect(shown('taste-shell')).toBe(false);
  });

  it('switches between the looks without a restart', async () => {
    await renderApp();

    await act(async () => saveTheme('taste'));
    expect(shown('taste-shell')).toBe(true);
    expect(shown('classic-shell')).toBe(false);

    // Profile is still a placeholder, with a way back.
    await act(async () => button('Profile').click());
    await act(async () => button('Use the classic look').click());
    expect(shown('classic-shell')).toBe(true);
    expect(readTheme()).toBe('meadow');
  });

  it('moves between pages with home, profile and back', async () => {
    saveTheme('taste');
    await renderApp();

    expect(heading()).toBe('Home');
    expect(button('Back').disabled).toBe(true);
    expect(button('Home').getAttribute('aria-current')).toBe('page');

    await act(async () => button('Profile').click());
    expect(heading()).toBe('Profile');
    expect(button('Profile').getAttribute('aria-current')).toBe('page');

    await act(async () => button('Back').click());
    expect(heading()).toBe('Home');
    expect(button('Back').disabled).toBe(true);

    await act(async () => button('Profile').click());
    await act(async () => button('Home').click());
    expect(heading()).toBe('Home');
    expect(button('Back').disabled).toBe(true);
  });

  it('onboards someone new in the look they picked', async () => {
    onboarding.completed = false;
    await renderApp();
    expect(shown('classic-onboarding')).toBe(true);

    await act(async () => saveTheme('taste'));
    expect(shown('taste-onboarding')).toBe(true);

    await act(async () => button('Finish onboarding').click());
    expect(shown('taste-shell')).toBe(true);
    expect(container.querySelector('.taste-dawn')).not.toBeNull();
  });

  it('opens without the dawn when simply starting the app again', async () => {
    saveTheme('taste');
    await renderApp();

    expect(shown('taste-shell')).toBe(true);
    expect(container.querySelector('.taste-dawn')).toBeNull();
  });

  it('replays Taste onboarding, then opens the Taste shell', async () => {
    await renderApp();

    await act(async () => replayOnboarding());
    expect(readTheme()).toBe('taste');
    expect(
      container
        .querySelector('[data-testid="taste-onboarding"]')
        ?.getAttribute('data-replay'),
    ).toBe('true');

    await act(async () => button('Finish onboarding').click());
    expect(shown('taste-onboarding')).toBe(false);
    expect(shown('taste-shell')).toBe(true);
  });
});
