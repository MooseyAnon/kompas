import React, { useState } from 'react';
import { JobDiscovery } from './discovery/JobDiscovery';
import { TasteMenu, TasteNav } from './nav/TasteNav';
import { Profile } from './profile/Profile';
import { Sky } from './Sky';
import './fonts.css';
import './nav/TasteNav.css';
import './TasteShell.css';

type TastePage = 'discovery' | 'profile';

/**
 * The Taste theme. Pages open on top of each other; the yellow button
 * goes back one. Job discovery stays mounted underneath so the deck keeps
 * its place while Profile is open.
 */
export function TasteShell({ dawn = false }: { dawn?: boolean }) {
  // Straight after onboarding the app opens at night and brightens into
  // the sky, on the first job found.
  const [rising, setRising] = useState(dawn);
  const [pages, setPages] = useState<TastePage[]>(['discovery']);
  const page = pages[pages.length - 1];
  const [celebrating, setCelebrating] = useState(false);

  const open = (next: TastePage) =>
    setPages((stack) =>
      stack[stack.length - 1] === next ? stack : [...stack, next],
    );
  const back = () => setPages((stack) => stack.slice(0, -1));

  return (
    <div
      className="taste-shell"
      data-testid="taste-shell"
      data-dawn={rising || undefined}
    >
      <Sky area={page === 'profile' ? 'profile' : 'discovery'} />
      <div className="taste-page" hidden={page !== 'discovery'}>
        <JobDiscovery
          onDoneForDay={() => {
            setCelebrating(true);
            open('profile');
          }}
        />
      </div>
      {page === 'profile' && (
        <div className="taste-page">
          <Profile
            celebrate={celebrating}
            onCelebrated={() => setCelebrating(false)}
          />
        </div>
      )}
      <TasteNav
        page={page}
        onBack={pages.length > 1 ? back : null}
        onHome={() => setPages(['discovery'])}
        onProfile={() => open('profile')}
      />
      <TasteMenu />
      {rising && (
        <div
          className="taste-dawn"
          aria-hidden="true"
          onAnimationEnd={() => setRising(false)}
        />
      )}
    </div>
  );
}
