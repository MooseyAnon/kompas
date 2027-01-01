// @vitest-environment jsdom
import { fakeLottie } from './fixtures/fake-lottie';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('lottie-web/build/player/lottie_light', () => fakeLottie());
import { SettingsWindow } from '../src/renderer/presentation/taste/pages/settings/SettingsWindow';

const system = vi.hoisted(() => ({
  props: null as null | {
    showLookSwitch?: boolean;
    onOpenLocalAi: () => void;
  },
}));

// The classic pages have their own tests (settings-page); here they only
// need to say which one is showing.
vi.mock('../src/renderer/pages/settings/local-ai/LocalAi', () => ({
  LocalAi: () => <h4>Local AI page</h4>,
}));
vi.mock('../src/renderer/pages/settings/audio/AudioSettings', () => ({
  AudioSettings: () => <h4>Audio page</h4>,
}));
vi.mock('../src/renderer/pages/settings/browsers/BrowserSettings', () => ({
  BrowserSettings: () => <h4>Browsers page</h4>,
}));
vi.mock(
  '../src/renderer/pages/settings/diagnostics/DiagnosticsSettings',
  () => ({
    DiagnosticsSettings: () => <h4>Diagnostics page</h4>,
  }),
);
vi.mock('../src/renderer/pages/settings/storage/StorageSettings', () => ({
  StorageSettings: () => <h4>Storage page</h4>,
}));
vi.mock('../src/renderer/pages/settings/email/EmailSettings', () => ({
  EmailSettings: () => <h4>Email page</h4>,
}));
vi.mock('../src/renderer/pages/settings/system/SystemSettings', () => ({
  SystemSettings: (props: NonNullable<typeof system.props>) => {
    system.props = props;
    return <h4>System page</h4>;
  },
}));

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

function button(name: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find(
    (item) =>
      item.textContent?.trim() === name ||
      item.getAttribute('aria-label') === name,
  );
  if (!found) throw new Error(`No "${name}" button`);
  return found;
}

/** A section in the window's list (its icon comes before the name). */
function section(name: string): HTMLButtonElement {
  const found = [
    ...container.querySelectorAll<HTMLButtonElement>('.taste-xp-tree button'),
  ].find((item) => item.textContent?.endsWith(name));
  if (!found) throw new Error(`No "${name}" section`);
  return found;
}

const page = () => container.querySelector('.taste-settings h4')?.textContent;
const address = () =>
  container.querySelector('.taste-xp-address p')?.textContent;

async function open(props: Partial<Parameters<typeof SettingsWindow>[0]>) {
  const onClose = vi.fn();
  await act(async () =>
    root.render(<SettingsWindow onClose={onClose} {...props} />),
  );
  return onClose;
}

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  system.props = null;
  window.localStorage.clear();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  window.localStorage.clear();
});

describe('Taste settings window', () => {
  it('opens on Local AI, or on the section it is asked for', async () => {
    await open({});
    expect(page()).toBe('Local AI page');
    expect(address()).toBe('C:\\Kompas\\Control Panel\\Local AI');

    await act(async () => root.unmount());
    root = createRoot(container);
    await open({ start: 'email' });
    expect(page()).toBe('Email page');
  });

  it('shows each section picked from the list, Email included', async () => {
    await open({});

    for (const [name, shown] of [
      ['Audio', 'Audio page'],
      ['Browsers', 'Browsers page'],
      ['Diagnostics', 'Diagnostics page'],
      ['Data & Storage', 'Storage page'],
      ['Email', 'Email page'],
    ]) {
      await act(async () => section(name).click());
      expect(page()).toBe(shown);
      expect(section(name).getAttribute('aria-current')).toBe('true');
    }
  });

  it('puts its own look switch on System, in place of the classic one', async () => {
    await open({ start: 'system' });

    expect(page()).toBe('System page');
    expect(container.querySelector('.taste-settings-extras')).not.toBeNull();
    expect(system.props?.showLookSwitch).toBe(false);

    await act(async () => button('Use the classic look').click());
    expect(window.localStorage.getItem('kompas.theme')).toBe('meadow');
  });

  it('replays onboarding from System', async () => {
    const replays = vi.fn();
    window.addEventListener('kompas:taste-onboarding', replays);
    await open({ start: 'system' });

    await act(async () => button('Replay onboarding').click());

    expect(replays).toHaveBeenCalledTimes(1);
    window.removeEventListener('kompas:taste-onboarding', replays);
  });

  it("follows System's link to Local AI", async () => {
    await open({ start: 'system' });

    await act(async () => system.props!.onOpenLocalAi());

    expect(page()).toBe('Local AI page');
  });

  it('saves the character picked', async () => {
    await open({ start: 'character' });
    expect(container.textContent).toContain('✓ Tomato it is');

    await act(async () => button('Try the tangerine hood').click());

    expect(window.localStorage.getItem('kompas.taste.hood')).toBe('tangerine');
    expect(container.textContent).toContain('✓ Tangerine it is');
  });

  it('closes from its buttons and the scrim, not from a click inside', async () => {
    const onClose = await open({});

    container.querySelector<HTMLElement>('.taste-settings')!.click();
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => button('Close').click());
    await act(async () => button('Minimise').click());
    await act(async () =>
      container.querySelector<HTMLElement>('.taste-files-backdrop')!.click(),
    );
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('grows and shrinks from the maximise button', async () => {
    await open({});
    const settings = () =>
      container.querySelector('[role="dialog"][aria-label="Settings"]');
    expect(settings()?.hasAttribute('data-big')).toBe(false);

    await act(async () => button('Maximise').click());
    expect(settings()?.hasAttribute('data-big')).toBe(true);

    await act(async () => button('Restore').click());
    expect(settings()?.hasAttribute('data-big')).toBe(false);
  });
});
