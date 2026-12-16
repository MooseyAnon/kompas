import React from 'react';
import { controlWindow } from '../../../api';
import { openClassic } from '../theme';

/**
 * Taste's own traffic lights, top left of every page. On a sub-page the
 * yellow jelly bean goes back one page; on a top page it minimises, like
 * the native button it stands in for. Green is full screen; red closes.
 */
export function TasteNav({ onBack }: { onBack: (() => void) | null }) {
  const run = (action: Parameters<typeof controlWindow>[0]) => {
    void controlWindow(action).catch(() => undefined);
  };

  return (
    <nav className="taste-nav" aria-label="Window">
      <button
        type="button"
        className="taste-nav-back"
        aria-label={onBack ? 'Back' : 'Minimise'}
        title={onBack ? 'Back' : 'Minimise'}
        data-back={onBack ? 'true' : undefined}
        onClick={onBack ?? (() => run('minimize'))}
      >
        <span aria-hidden="true" />
      </button>
      <button
        type="button"
        className="taste-nav-full"
        aria-label="Full screen"
        title="Full screen"
        onClick={() => run('toggle-full-screen')}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 4h8.5L4 13.5V5a1 1 0 0 1 1-1zM19 20h-8.5l9.5-9.5V19a1 1 0 0 1-1 1z" />
        </svg>
      </button>
      <button
        type="button"
        className="taste-nav-close"
        aria-label="Close window"
        title="Close window"
        onClick={() => run('close')}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M7 7l10 10M17 7L7 17" />
        </svg>
      </button>
    </nav>
  );
}

/** Profile and Settings, top right of every page. */
export function TasteMenu({
  onProfile,
  profileOpen,
}: {
  onProfile: () => void;
  profileOpen: boolean;
}) {
  return (
    <nav className="taste-menu" aria-label="Taste">
      <button
        type="button"
        aria-current={profileOpen ? 'page' : undefined}
        onClick={onProfile}
      >
        Profile
      </button>
      <button type="button" onClick={() => openClassic('settings')}>
        Settings
      </button>
      <button type="button" onClick={() => openClassic()}>
        Classic view
      </button>
    </nav>
  );
}
