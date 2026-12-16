/**
 * Which look the app uses after onboarding. "meadow" is the current
 * default; "taste" is the new theme, built area by area (Job discovery
 * first). Kept per computer, like the motion preference.
 */
export type ThemeName = 'meadow' | 'taste';

const STORAGE_KEY = 'kompas.theme';
const CHANGE_EVENT = 'kompas:theme-change';

export function readTheme(): ThemeName {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'taste'
      ? 'taste'
      : 'meadow';
  } catch {
    return 'meadow';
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
