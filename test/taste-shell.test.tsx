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

// Profile and the welcome card load the profile; they have their own
// tests. Here the welcome card just steps aside.
vi.mock('../src/renderer/presentation/taste/pages/profile/Profile', () => ({
  Profile: ({ onPractiseInterview }: { onPractiseInterview?: () => void }) => (
    <>
      <h1>Profile</h1>
      <button type="button" onClick={onPractiseInterview}>
        Practise a mock interview
      </button>
    </>
  ),
}));
vi.mock('../src/renderer/pages/interviews/InterviewsPage', () => ({
  InterviewsPage: ({
    onNavigate,
  }: {
    onNavigate?: (destination: string) => void;
  }) => (
    <>
      <h1>Interviews</h1>
      <button type="button" onClick={() => onNavigate?.('settings')}>
        Set up local AI
      </button>
    </>
  ),
}));
// The settings window has its own tests; here it only needs to open.
vi.mock(
  '../src/renderer/presentation/taste/pages/settings/SettingsWindow',
  () => ({
    SettingsWindow: ({
      start,
      onClose,
    }: {
      start?: string;
      onClose: () => void;
    }) => (
      <div data-testid="taste-settings" data-start={start}>
        <button type="button" onClick={onClose}>
          Close settings
        </button>
      </div>
    ),
  }),
);
vi.mock('../src/renderer/presentation/taste/pages/onboarding/Finale', () => ({
  Finale: ({ onDone }: { onDone: () => void }) => (
    <button type="button" onClick={onDone}>
      Welcome back
    </button>
  ),
}));
vi.mock('../src/renderer/presentation/taste/brain/useBrain', () => ({
  useWaitingCvReader: () => undefined,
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
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  window.localStorage.clear();
  onboarding.completed = true;
  vi.unstubAllGlobals();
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

    await act(async () => saveTheme('meadow'));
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

  it('opens interview practice from Profile, and goes back to it', async () => {
    saveTheme('taste');
    await renderApp();
    await act(async () => button('Welcome back').click());

    await act(async () => button('Profile').click());
    await act(async () => button('Practise a mock interview').click());
    expect(heading()).toBe('Interviews');

    await act(async () => button('Back').click());
    expect(heading()).toBe('Profile');
  });

  it('opens Settings on Local AI from interview practice', async () => {
    saveTheme('taste');
    await renderApp();
    await act(async () => button('Welcome back').click());
    await act(async () => button('Profile').click());
    await act(async () => button('Practise a mock interview').click());

    await act(async () => button('Set up local AI').click());
    const settings = () =>
      container.querySelector('[data-testid="taste-settings"]');
    expect(settings()?.getAttribute('data-start')).toBe('local-ai');
    expect(readTheme()).toBe('taste');

    await act(async () => button('Close settings').click());
    expect(settings()).toBeNull();
    expect(heading()).toBe('Interviews');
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

  it('opens with the ID card, then the dawn, when starting the app again', async () => {
    saveTheme('taste');
    await renderApp();

    expect(shown('taste-shell')).toBe(true);
    expect(container.querySelector('.taste-welcome')).not.toBeNull();
    expect(container.querySelector('.taste-dawn')).toBeNull();

    await act(async () => button('Welcome back').click());
    expect(container.querySelector('.taste-welcome')).toBeNull();
    expect(container.querySelector('.taste-dawn')).not.toBeNull();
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
