/**
 * Which look the app uses. Meadow (the classic look) and Taste run side
 * by side; Settings switches between them. Kept per computer.
 *
 * Meadow stays the default until Taste has all of its pages.
 */
export type ThemeName = 'meadow' | 'taste';

const STORAGE_KEY = 'kompas.theme';
const CHANGE_EVENT = 'kompas:theme-change';
const DEFAULT_THEME: ThemeName = 'meadow';

export function readTheme(): ThemeName {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);

    return saved === 'taste' || saved === 'meadow' ? saved : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

export function saveTheme(theme: ThemeName): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // Storage can be unavailable; the choice then lasts this session.
  }

  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: theme }));
}

/** Calls `listener` with the new theme whenever it is switched. */
export function onThemeChange(listener: (theme: ThemeName) => void) {
  const handle = (event: Event) =>
    listener((event as CustomEvent<ThemeName>).detail);

  window.addEventListener(CHANGE_EVENT, handle);
  return () => window.removeEventListener(CHANGE_EVENT, handle);
}
