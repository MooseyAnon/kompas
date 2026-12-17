import React, { useEffect, useRef, useState } from 'react';
import { IdCard } from '../profile/Profile';
import { loadProfileData, type ProfileData } from '../profile/useProfileData';
import '../profile/Profile.css';

/** How long the new ID card hangs there before the app opens. */
const SHOW_MS = 4200;

/**
 * The end of onboarding: their new ID card drops in on its strap and
 * bounces, showing their name, dream role and character, then the app
 * opens (or straight away on a click).
 */
export function Finale({ onDone }: { onDone: () => void }) {
  const [data, setData] = useState<ProfileData | null>(null);
  const finish = useRef(onDone);
  finish.current = onDone;

  useEffect(() => {
    let current = true;
    loadProfileData().then(
      (loaded) => current && setData(loaded),
      () => finish.current(),
    );
    return () => {
      current = false;
    };
  }, []);

  useEffect(() => {
    if (!data) return;
    const timer = window.setTimeout(() => finish.current(), SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [data]);

  return (
    <div
      className="taste-ob-finale"
      role="status"
      aria-label="You're all set"
      onClick={() => finish.current()}
    >
      {data && (
        <div className="taste-ob-finale-board">
          <div className="taste-profile">
            <IdCard data={data} now={new Date()} />
          </div>
        </div>
      )}
      <p className="taste-ob-finale-line">You’re in ✨</p>
    </div>
  );
}
