import React from 'react';

/**
 * A strip along the top of the window that drags it, like a title bar:
 * the window has no title bar of its own (macOS `hiddenInset`). Keep it
 * first in its parent, so controls after it (the page buttons, the brain
 * tag, any window's scrim) mark themselves no-drag and stay clickable.
 */
export function WindowDrag() {
  return <div className="taste-window-drag" aria-hidden="true" />;
}
