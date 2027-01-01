import React, { useEffect, useState } from 'react';
import { KopiProvider } from './kopi/GlobalKopi';
import { JobDiscovery } from './pages/home/JobDiscovery';
import { TasteOnboarding } from './pages/onboarding/TasteOnboarding';
import { TasteNav } from './nav/TasteNav';
import { Placeholder } from './Placeholder';
import { Sky } from './Sky';
import { finishReplay, isReplayWanted, onReplayOnboarding } from './theme';
import { WindowDrag } from './WindowDrag';
import './fonts.css';
import './nav/TasteNav.css';
import './TasteShell.css';

export type TastePage = 'home' | 'profile';

/**
 * The Taste theme. Until setup is done it shows Taste's onboarding, and
 * again whenever someone replays it; either way the app then opens with a
 * dawn. Pages open on top of each other; the yellow button goes back one,
 * green goes home and red opens Profile. Home (job discovery) stays
 * mounted underneath, so the deck keeps its place while Profile is open.
 * Kopi is one layer above every page, so moving between them never resets
 * the question she's asking.
 *
 * Profile arrives in its own change; until then it shows a placeholder.
 */
export function TasteShell({
  setupDone,
  onSetupDone,
}: {
  setupDone: boolean;
  onSetupDone: () => void;
}) {
  const [pages, setPages] = useState<TastePage[]>(['home']);
  const page = pages[pages.length - 1];

  const [replaying, setReplaying] = useState(isReplayWanted);
  useEffect(() => onReplayOnboarding(() => setReplaying(true)), []);

  // Fresh out of onboarding: night brightens into the sky, and the deck
  // shows how to swipe.
  const [justOnboarded, setJustOnboarded] = useState(false);
  const [rising, setRising] = useState(false);

  function finishOnboarding() {
    setJustOnboarded(true);
    setRising(true);
  }

  const open = (next: TastePage) =>
    setPages((stack) =>
      stack[stack.length - 1] === next ? stack : [...stack, next],
    );
  const back = () => setPages((stack) => stack.slice(0, -1));

  if (!setupDone)
    return (
      <TasteOnboarding
        onComplete={() => {
          finishOnboarding();
          onSetupDone();
        }}
      />
    );
  if (replaying)
    return (
      <TasteOnboarding
        replay
        onComplete={() => {
          finishReplay();
          finishOnboarding();
          setReplaying(false);
        }}
      />
    );

  return (
    <div
      className="taste-shell"
      data-testid="taste-shell"
      data-dawn={rising || undefined}
    >
      <WindowDrag />
      <Sky area={page === 'profile' ? 'profile' : 'discovery'} />

      <KopiProvider page={page}>
        <div className="taste-page" hidden={page !== 'home'}>
          <JobDiscovery
            tutorial={justOnboarded}
            onDoneForDay={() => open('profile')}
          />
        </div>
        {page === 'profile' && (
          <div className="taste-page">
            <Placeholder title="Profile" />
          </div>
        )}

        <TasteNav
          page={page}
          onBack={pages.length > 1 ? back : null}
          onHome={() => setPages(['home'])}
          onProfile={() => open('profile')}
        />
      </KopiProvider>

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
