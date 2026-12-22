// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  canSwitchTheme,
  readTheme,
  saveTheme,
} from '../src/renderer/presentation/taste/theme';

afterEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('the app look', () => {
  it('is Taste by default, and dev builds can switch to classic', () => {
    expect(canSwitchTheme).toBe(true);
    expect(readTheme()).toBe('taste');

    saveTheme('meadow');
    expect(readTheme()).toBe('meadow');
    saveTheme('taste');
    expect(readTheme()).toBe('taste');
  });

  it('opens on classic when the window asks (packaged smoke runs)', () => {
    window.history.replaceState(null, '', '/?theme=classic');
    expect(readTheme()).toBe('meadow');
  });
});
