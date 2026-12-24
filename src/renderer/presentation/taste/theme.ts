/**
 * Which look the app uses. Taste is the default and the only look in
 * release builds; "meadow" (the classic look) can be switched to only in
 * dev builds, for internal use. Kept per computer.
 */
export type ThemeName = 'meadow' | 'taste';

const STORAGE_KEY = 'kompas.theme';
const CHANGE_EVENT = 'kompas:theme-change';

/** Only dev builds (`npm start`) can switch looks. */
export const canSwitchTheme: boolean = import.meta.env.DEV;

/**
 * Packaged smoke runs still check the classic screens: the main process
 * opens the window with `?theme=classic` for them.
 */
function startsClassic(): boolean {
  try {
    return (
      new URLSearchParams(window.location.search).get('theme') === 'classic'
    );
  } catch {
    return false;
  }
}

export function readTheme(): ThemeName {
  if (startsClassic()) return 'meadow';
  if (!canSwitchTheme) return 'taste';

  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'meadow'
      ? 'meadow'
      : 'taste';
  } catch {
    return 'taste';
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

/**
 * Where the classic view opens when Taste hands over to it. Taste no
 * longer hands over (everything it needs is in Taste itself), so this
 * stays empty; the classic view keeps its own start page.
 */
const classicStart: ClassicPage | null = null;

/** The page the classic view should open on, once. */
export function takeClassicStart(): ClassicPage | null {
  return classicStart;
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
