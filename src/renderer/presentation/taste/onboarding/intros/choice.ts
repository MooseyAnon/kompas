import { canSwitchTheme } from '../../theme';

/** The onboarding intros to choose between while we decide on one. */
export const INTROS = [
  { id: 'mix', name: 'Mix' },
  { id: 'cards', name: 'A · Cards' },
  { id: 'teaser', name: 'B · Teaser' },
  { id: 'film', name: 'Original' },
] as const;

export type IntroId = (typeof INTROS)[number]['id'];

const STORAGE_KEY = 'kompas.intro';
const DEFAULT_INTRO: IntroId = 'mix';

function isIntro(value: unknown): value is IntroId {
  return INTROS.some((intro) => intro.id === value);
}

/** Release builds always play the default; dev builds remember a pick. */
export function readIntro(): IntroId {
  if (!canSwitchTheme) return DEFAULT_INTRO;
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return isIntro(saved) ? saved : DEFAULT_INTRO;
  } catch {
    return DEFAULT_INTRO;
  }
}

export function saveIntro(intro: IntroId): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, intro);
  } catch {
    // Not remembered: this start still plays it.
  }
}
