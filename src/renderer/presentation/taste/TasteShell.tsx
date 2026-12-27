import React, { useState } from 'react';
import { JobDiscovery } from './discovery/JobDiscovery';
import { KopiProvider } from './kopi/GlobalKopi';
import { TasteNav } from './nav/TasteNav';
import { Profile } from './profile/Profile';
import { Finale } from './onboarding/Finale';
import { useWaitingCvReader } from './onboarding/useBrain';
import { Sky } from './Sky';
import { Stage } from './Stage';
import { WindowDrag } from './WindowDrag';
import './fonts.css';
import './nav/TasteNav.css';
import './TasteShell.css';

type TastePage = 'discovery' | 'profile';

/**
 * The Taste theme. Pages open on top of each other; the yellow button
 * goes back one. Job discovery stays mounted underneath so the deck keeps
 * its place while Profile is open.
 */
export function TasteShell({
  opening = null,
}: {
  /**
   * How the app opens: `welcome` (their ID card drops in, then dawn) when
   * it starts up; `dawn` straight after onboarding, which already showed
   * the card.
   */
  opening?: 'welcome' | 'dawn' | null;
}) {
  const [welcome, setWelcome] = useState(opening === 'welcome');
  // Night brightens into the sky, on the first job found.
  const [rising, setRising] = useState(opening === 'dawn');
  const [pages, setPages] = useState<TastePage[]>(['discovery']);
  const page = pages[pages.length - 1];
  const [celebrating, setCelebrating] = useState(false);
  useWaitingCvReader();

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
      <WindowDrag />
      <Sky area={page === 'profile' ? 'profile' : 'discovery'} />
      <KopiProvider page={page} away={welcome}>
        <div className="taste-page" hidden={page !== 'discovery'}>
          <JobDiscovery
            tutorial={opening === 'dawn'}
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
      </KopiProvider>
      {welcome && (
        <div className="taste-welcome">
          <Sky area="onboarding" />
          <Stage label="Welcome back" width={1248} height={766}>
            <Finale
              auto
              onDone={() => {
                setWelcome(false);
                setRising(true);
              }}
            />
          </Stage>
        </div>
      )}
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
