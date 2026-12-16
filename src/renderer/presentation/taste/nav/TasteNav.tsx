import { House, UserRound } from 'lucide-react';
import React from 'react';
import { openClassic } from '../theme';

/**
 * Taste's page buttons, top left beside the window's own traffic lights:
 * the yellow jelly bean goes back a page, green goes home to job
 * discovery and red opens Profile.
 */
export function TasteNav({
  onBack,
  onHome,
  onProfile,
  page,
}: {
  onBack: (() => void) | null;
  onHome: () => void;
  onProfile: () => void;
  page: string;
}) {
  return (
    <nav className="taste-nav" aria-label="Pages">
      <button
        type="button"
        className="taste-nav-back"
        aria-label="Back"
        title="Back"
        disabled={!onBack}
        onClick={onBack ?? undefined}
      >
        <span aria-hidden="true" />
      </button>
      <button
        type="button"
        className="taste-nav-home"
        aria-label="Home"
        title="Home"
        aria-current={page === 'discovery' ? 'page' : undefined}
        onClick={onHome}
      >
        <House aria-hidden="true" />
      </button>
      <button
        type="button"
        className="taste-nav-profile"
        aria-label="Profile"
        title="Profile"
        aria-current={page === 'profile' ? 'page' : undefined}
        onClick={onProfile}
      >
        <UserRound aria-hidden="true" />
      </button>
    </nav>
  );
}

/** Settings and the way back to the classic look, top right. */
export function TasteMenu() {
  return (
    <nav className="taste-menu" aria-label="Taste">
      <button type="button" onClick={() => openClassic('settings')}>
        Settings
      </button>
      <button type="button" onClick={() => openClassic()}>
        Classic view
      </button>
    </nav>
  );
}
