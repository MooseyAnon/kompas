import { useState } from 'react';
import { HAND_AT, Opening } from './Opening';
import { Teaser } from './Teaser';
import { useScenes, type Scene } from './useScenes';

/**
 * The teaser takes over once the + has become "job hunting" next to
 * "What if", which its question starts with, in the same place.
 */
const PARTS: readonly Scene<'opening' | 'teaser'>[] = [
  { name: 'opening', at: 0 },
  { name: 'teaser', at: HAND_AT + 1700 },
];

/**
 * Taste's onboarding intro, in two halves. The opening: Kopi jumps up, the
 * roles orbit her and spiral into a tile counting to 8, and the steps
 * write in. Then "What if" writes in, the + turns into the "job hunting"
 * sticker beside it, and the teaser carries on from there: the swipe,
 * Introducing, Kopi and her name, the hood flashes and the filled ask box,
 * where Kopi pops up with the button to start.
 * Clicking skips to that screen.
 */
export function Intro({ onBegin }: { onBegin: () => void }) {
  const { scene, skip } = useScenes(PARTS);
  const [skipped, setSkipped] = useState(false);

  function skipToEnd() {
    setSkipped(true);
    skip();
  }

  return (
    <div className="taste-intro-parts">
      {scene === 'teaser' ? (
        <Teaser onBegin={onBegin} skipped={skipped} />
      ) : (
        <Opening onSkip={skipToEnd} />
      )}
    </div>
  );
}
