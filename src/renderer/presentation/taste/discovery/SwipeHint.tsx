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
 * own demo animation runs in step), with a short label above it. Any
 * swipe, key or click on "Got it" puts it away for good.
 */
export function SwipeHint({ onDismiss }: { onDismiss: () => void }) {
  return (
    <div className="taste-swipe-hint">
      <p className="taste-swipe-hint-label" role="status">
        <strong>Swipe left</strong> for the next role · <strong>right</strong>{' '}
        to go back
        <button type="button" onClick={onDismiss}>
          Got it
        </button>
      </p>
      <Pointer className="taste-swipe-hint-hand" aria-hidden="true" />
    </div>
  );
}
