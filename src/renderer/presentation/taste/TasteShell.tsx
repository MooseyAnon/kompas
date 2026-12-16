import React from 'react';
import { JobDiscovery } from './discovery/JobDiscovery';
import { Sky } from './Sky';
import { saveTheme } from './theme';
import './fonts.css';
import './TasteShell.css';

/**
 * The Taste theme. Job discovery is the first area built; Onboarding and
 * Profile follow. Until then the classic look stays one click away.
 */
export function TasteShell() {
  return (
    <div className="taste-shell" data-testid="taste-shell">
      <Sky area="discovery" />
      <JobDiscovery />
      <button
        type="button"
        className="taste-classic-link"
        onClick={() => saveTheme('meadow')}
      >
        Classic view
      </button>
    </div>
  );
}
