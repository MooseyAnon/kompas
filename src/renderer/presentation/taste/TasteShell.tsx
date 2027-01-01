import React, { useEffect, useState } from 'react';
import { useWaitingCvReader } from './brain/useBrain';
import { KopiProvider } from './kopi/GlobalKopi';
import { JobDiscovery } from './pages/home/JobDiscovery';
import { TasteInterviews } from './pages/interviews/TasteInterviews';
import { Finale } from './pages/onboarding/Finale';
import { TasteOnboarding } from './pages/onboarding/TasteOnboarding';
import { Profile } from './pages/profile/Profile';
import { TasteNav } from './nav/TasteNav';
import { Sky } from './Sky';
import { Stage } from './Stage';
import { finishReplay, isReplayWanted, onReplayOnboarding } from './theme';
import { WindowDrag } from './WindowDrag';
import './fonts.css';
import './nav/TasteNav.css';
import './TasteShell.css';

export type TastePage = 'home' | 'profile' | 'interviews';

/** The welcome card's stage, the same size as onboarding's. */
const WELCOME_WIDTH = 1248;
const WELCOME_HEIGHT = 766;

/**
 * The Taste theme. Until setup is done it shows Taste's onboarding, and
 * again whenever someone replays it; either way the app then opens with a
 * dawn. Started up already set up, their ID card drops in first, then
 * dawn. Pages open on top of each other; the yellow button goes back one,
 * green goes home and red opens Profile, where an application's dialog
 * leads to interview practice. Home (job discovery) stays
 * mounted underneath, so the deck keeps its place while Profile is open.
 * Kopi is one layer above every page, so moving between them never resets
 * the question she's asking.
 */
export function TasteShell({
  setupDone,
  onSetupDone,
  welcome: greet = true,
}: {
  setupDone: boolean;
  onSetupDone: () => void;
  /** Whether their ID card drops in when it opens already set up. */
  welcome?: boolean;
}) {
  const [pages, setPages] = useState<TastePage[]>(['home']);
  const page = pages[pages.length - 1];
  const [celebrating, setCelebrating] = useState(false);

  const [replaying, setReplaying] = useState(isReplayWanted);
  useEffect(() => onReplayOnboarding(() => setReplaying(true)), []);

  // Started up already set up: their ID card drops in first.
  const [welcome, setWelcome] = useState(
    greet && setupDone && !isReplayWanted(),
  );

  // Fresh out of onboarding, which already showed the card: night
  // brightens into the sky, and the deck shows how to swipe.
  const [justOnboarded, setJustOnboarded] = useState(false);
  const [rising, setRising] = useState(false);

  function finishOnboarding() {
    setWelcome(false);
    setJustOnboarded(true);
    setRising(true);
  }

  // A CV dropped in before the brain was ready is read once it is.
  useWaitingCvReader(setupDone && !replaying);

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

      <KopiProvider page={page} away={welcome}>
        <div className="taste-page" hidden={page !== 'home'}>
          <JobDiscovery
            tutorial={justOnboarded}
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
              onPractiseInterview={() => open('interviews')}
            />
          </div>
        )}
        {page === 'interviews' && (
          <div className="taste-page">
            <TasteInterviews />
          </div>
        )}

        <TasteNav
          page={page}
          onBack={pages.length > 1 ? back : null}
          onHome={() => setPages(['home'])}
          onProfile={() => open('profile')}
        />
      </KopiProvider>

      {welcome && (
        <div className="taste-welcome">
          <Sky area="onboarding" />
          <Stage
            label="Welcome back"
            width={WELCOME_WIDTH}
            height={WELCOME_HEIGHT}
          >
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
