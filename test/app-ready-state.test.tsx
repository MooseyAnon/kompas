// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const getOnboardingStatus = vi.fn();

vi.mock('../src/renderer/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/renderer/api')>()),
  getOnboardingStatus: () => getOnboardingStatus(),
}));
vi.mock('../src/renderer/presentation/Shell', () => ({
  Shell: () => <div>shell</div>,
}));
vi.mock('../src/renderer/pages/onboarding/Onboarding', () => ({
  Onboarding: () => <div>onboarding</div>,
}));

const { App } = await import('../src/renderer/App');

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  delete document.documentElement.dataset.appState;
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  getOnboardingStatus.mockReset();
});

it.each([
  [{ completed: true }, 'complete'],
  [{ completed: false }, 'incomplete'],
])(
  'publishes the app state on the document root once onboarding status resolves',
  async (status, expected) => {
    let resolve!: (value: { completed: boolean }) => void;
    getOnboardingStatus.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    await act(async () => root.render(<App />));
    expect(document.documentElement.dataset.appState).toBe('loading');

    await act(async () => resolve(status));
    expect(document.documentElement.dataset.appState).toBe(expected);
  },
);

it('publishes an error state when onboarding status cannot be read', async () => {
  getOnboardingStatus.mockRejectedValue(new Error('unavailable'));
  await act(async () => root.render(<App />));
  expect(document.documentElement.dataset.appState).toBe('error');
});
