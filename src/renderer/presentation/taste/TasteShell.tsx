import React, { useEffect, useState } from 'react';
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
 * again whenever someone replays it. Then pages open on top of each other;
 * the yellow button goes back one, green goes home and red opens Profile.
 *
 * Each page arrives in its own change; until then it shows a placeholder.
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

  const open = (next: TastePage) =>
    setPages((stack) =>
      stack[stack.length - 1] === next ? stack : [...stack, next],
    );
  const back = () => setPages((stack) => stack.slice(0, -1));

  if (!setupDone) return <TasteOnboarding onComplete={onSetupDone} />;
  if (replaying)
    return (
      <TasteOnboarding
        replay
        onComplete={() => {
          finishReplay();
          setReplaying(false);
        }}
      />
    );

  return (
    <div className="taste-shell" data-testid="taste-shell">
      <WindowDrag />
      <Sky area={page === 'profile' ? 'profile' : 'discovery'} />

      <div className="taste-page">
        {page === 'home' && <Placeholder title="Home" />}
        {page === 'profile' && <Placeholder title="Profile" />}
      </div>

      <TasteNav
        page={page}
        onBack={pages.length > 1 ? back : null}
        onHome={() => setPages(['home'])}
        onProfile={() => open('profile')}
      />
    </div>
  );
}
