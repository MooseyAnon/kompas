import { Pointer } from 'lucide-react';
import React from 'react';

const STORAGE_KEY = 'kompas.taste.swipeHintSeen';

export function swipeHintSeen(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function markSwipeHintSeen(): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, '1');
  } catch {
    // Without storage the hint simply shows again next time.
  }
}

/**
 * First-time hint: a hand drags the real card left and right (the card's
 * own demo animation runs in step), under the how-to line by the title.
 * Any swipe, key or "Got it" puts it away for good.
 */
export function SwipeHint() {
  return (
    <div className="taste-swipe-hint" aria-hidden="true">
      <Pointer className="taste-swipe-hint-hand" />
    </div>
  );
}
