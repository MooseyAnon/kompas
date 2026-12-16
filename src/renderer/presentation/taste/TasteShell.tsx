import React, { useEffect, useState } from 'react';
import { controlWindow } from '../../api';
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
export function TasteShell() {
  const [pages, setPages] = useState<TastePage[]>(['discovery']);
  const page = pages[pages.length - 1];

  const open = (next: TastePage) =>
    setPages((stack) =>
      stack[stack.length - 1] === next ? stack : [...stack, next],
    );
  const back = () => setPages((stack) => stack.slice(0, -1));

  // Taste draws its own traffic lights, so the native ones step aside.
  useEffect(() => {
    void controlWindow('hide-native-buttons').catch(() => undefined);
    return () => {
      void controlWindow('show-native-buttons').catch(() => undefined);
    };
  }, []);

  return (
    <div className="taste-shell" data-testid="taste-shell">
      <Sky area={page === 'profile' ? 'profile' : 'discovery'} />
      <div className="taste-page" hidden={page !== 'discovery'}>
        <JobDiscovery />
      </div>
      {page === 'profile' && (
        <div className="taste-page">
          <Profile />
        </div>
      )}
      <TasteNav onBack={pages.length > 1 ? back : null} />
      <TasteMenu
        profileOpen={page === 'profile'}
        onProfile={() => open('profile')}
      />
    </div>
  );
}
