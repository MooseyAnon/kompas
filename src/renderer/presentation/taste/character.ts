import apple from './assets/apple-mascot.png';
import kopi from './onboarding/assets/kopi-front.png';
import helmet from './profile/assets/avatar.png';
import bunny from './profile/assets/bunny.png';

/** The sidekick picked at the end of onboarding, shown on the ID card. */
export type CharacterId = 'kopi' | 'bunny' | 'helmet' | 'apple';

export const CHARACTERS: {
  id: CharacterId;
  name: string;
  line: string;
  image: string;
  pixelated?: boolean;
}[] = [
  {
    id: 'kopi',
    name: 'Kopi',
    line: 'Fluffy. Loyal. Slightly nosy.',
    image: kopi,
  },
  {
    id: 'bunny',
    name: 'Jelly',
    line: 'Grumpy face, soft heart.',
    image: bunny,
    pixelated: true,
  },
  {
    id: 'helmet',
    name: 'Beats',
    line: 'Headphones on, eyes closed.',
    image: helmet,
  },
  {
    id: 'apple',
    name: 'Pip',
    line: 'Brings snacks to interviews.',
    image: apple,
  },
];

const KEY = 'kompas.taste.character';

export function readCharacter(): CharacterId {
  try {
    const saved = window.localStorage.getItem(KEY);
    return CHARACTERS.some((item) => item.id === saved)
      ? (saved as CharacterId)
      : 'bunny';
  } catch {
    return 'bunny';
  }
}

export function saveCharacter(id: CharacterId): void {
  try {
    window.localStorage.setItem(KEY, id);
  } catch {
    // Storage can be unavailable; the pick then lasts this session.
  }
}

export function characterImage(id: CharacterId) {
  return CHARACTERS.find((item) => item.id === id) ?? CHARACTERS[1];
}
