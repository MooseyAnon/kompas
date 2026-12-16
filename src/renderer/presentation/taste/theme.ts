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

/** Classic pages Taste can hand over to. */
export type ClassicPage = 'settings' | 'profile' | 'jobs';

/** Where the classic view opens when Taste hands over to it. */
let classicStart: ClassicPage | null = null;

/**
 * Leaves Taste for the classic view, optionally on a given page (for
 * editing that Taste doesn't do itself yet).
 */
export function openClassic(at: ClassicPage | null = null): void {
  classicStart = at;
  saveTheme('meadow');
}

/** The page the classic view should open on, once. */
export function takeClassicStart(): ClassicPage | null {
  const start = classicStart;
  classicStart = null;
  return start;
}

const REPLAY_EVENT = 'kompas:taste-onboarding';

/** Runs Taste onboarding again (in Taste) for someone already set up. */
export function replayOnboarding(): void {
  saveTheme('taste');
  window.dispatchEvent(new Event(REPLAY_EVENT));
}

export function onReplayOnboarding(listener: () => void) {
  window.addEventListener(REPLAY_EVENT, listener);
  return () => window.removeEventListener(REPLAY_EVENT, listener);
}
