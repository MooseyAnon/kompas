import { useState } from 'react';
import { HAND_AT, IntroCards } from './IntroCards';
import { IntroTeaser } from './IntroTeaser';
import { useScenes, type Scene } from './useScenes';

/**
 * The teaser takes over once the + has become "job hunting" next to
 * "What if", which its question starts with, in the same place.
 */
const PARTS: readonly Scene<'cards' | 'teaser'>[] = [
  { name: 'cards', at: 0 },
  { name: 'teaser', at: HAND_AT + 1700 },
];

/**
 * The mixed intro: A's opening (Kopi jumps up, the roles orbit her and
 * spiral into a tile counting to 8, the steps write in), then "What if"
 * writes in and the + turns into the "job hunting" sticker beside it, and
 * the teaser carries on from there: the swipe, Introducing, Kopi and her
 * name, the hood flashes and the filled ask box, where Kopi pops up with
 * the button to start.
 * Clicking skips to that screen.
 */
export function IntroMix({ onBegin }: { onBegin: () => void }) {
  const { scene, skip } = useScenes(PARTS);
  const [skipped, setSkipped] = useState(false);

  function skipToEnd() {
    setSkipped(true);
    skip();
  }

  return (
    <div className="taste-intro-mix">
      {scene === 'teaser' ? (
        <IntroTeaser onBegin={onBegin} mixed skipped={skipped} />
      ) : (
        <IntroCards onBegin={onBegin} opening onSkip={skipToEnd} />
      )}
    </div>
  );
}
