/** The headpieces the companion can wear. She's the same underneath. */
export type HoodId =
  | 'tomato'
  | 'tangerine'
  | 'squid'
  | 'octopus'
  | 'bunny'
  | 'alpaca';

export const HOODS: { id: HoodId; name: string; line: string }[] = [
  { id: 'tomato', name: 'Tomato', line: 'Ripe for opportunities 🍅' },
  { id: 'tangerine', name: 'Tangerine', line: 'Zesty. Slightly extra 🍊' },
  { id: 'squid', name: 'Squid', line: 'Eight arms, zero chill 🦑' },
  { id: 'octopus', name: 'Octopus', line: 'Multitasks like a pro 🐙' },
  { id: 'bunny', name: 'Bunny', line: 'Hops between interviews 🐰' },
  { id: 'alpaca', name: 'Alpaca', line: 'Fluffy but focused 🦙' },
];

export const DEFAULT_HOOD: HoodId = 'tomato';

const KEY = 'kompas.taste.hood';

export function isHood(value: unknown): value is HoodId {
  return HOODS.some((hood) => hood.id === value);
}

export function readHood(): HoodId {
  try {
    const saved = window.localStorage.getItem(KEY);
    return isHood(saved) ? saved : DEFAULT_HOOD;
  } catch {
    return DEFAULT_HOOD;
  }
}

export function saveHood(id: HoodId): void {
  try {
    window.localStorage.setItem(KEY, id);
  } catch {
    // Storage can be unavailable; the pick then lasts this session.
  }
}
