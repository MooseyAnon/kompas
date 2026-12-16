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
 * First-time coach mark over the role card: a finger drags the card one
 * way and the other while the two directions are labelled.
 */
export function SwipeHint({ onDismiss }: { onDismiss: () => void }) {
  return (
    <div className="taste-swipe-hint" role="dialog" aria-label="How to swipe">
      <div className="taste-swipe-hint-panel">
        <div className="taste-swipe-hint-demo" aria-hidden="true">
          <span className="taste-swipe-hint-card" />
          <span className="taste-swipe-hint-finger" />
        </div>
        <div className="taste-swipe-hint-labels">
          <p>
            <strong>← Swipe left</strong> to skip
          </p>
          <p>
            <strong>Swipe right →</strong> to save
          </p>
        </div>
        <p className="taste-swipe-hint-keys">
          Or use the arrow keys. Tap the bookmark to save without moving on.
        </p>
        <button type="button" onClick={onDismiss}>
          Got it
        </button>
      </div>
    </div>
  );
}
