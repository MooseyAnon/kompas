// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  onThemeChange,
  readTheme,
  saveTheme,
} from '../src/renderer/presentation/taste/theme';

afterEach(() => {
  window.localStorage.clear();
});

describe('the app look', () => {
  it('is classic until someone picks Taste, and remembers the choice', () => {
    expect(readTheme()).toBe('meadow');

    saveTheme('taste');
    expect(readTheme()).toBe('taste');

    saveTheme('meadow');
    expect(readTheme()).toBe('meadow');
  });

  it('ignores a saved value it does not know', () => {
    window.localStorage.setItem('kompas.theme', 'neon');

    expect(readTheme()).toBe('meadow');
  });

  it('tells listeners when the look changes, until they stop listening', () => {
    const listener = vi.fn();
    const stop = onThemeChange(listener);

    saveTheme('taste');
    stop();
    saveTheme('meadow');

    expect(listener.mock.calls).toEqual([['taste']]);
  });
});
