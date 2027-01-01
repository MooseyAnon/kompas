import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { JellyButton } from '../../JellyButton';
import { IdCard } from '../profile/Profile';
import { loadProfileData, type ProfileData } from '../profile/useProfileData';
import '../profile/Profile.css';
import './Finale.css';

/** How long the dusk takes before the app opens. */
const DUSK_MS = 800;
/** On the way in (`auto`), how long the card hangs there first. */
const HANG_MS = 2600;

/** A padlock whose shackle swings open once the button lands. */
function Padlock() {
  return (
    <svg
      className="taste-ob-padlock"
      viewBox="0 0 24 24"
      width="20"
      height="20"
      aria-hidden="true"
    >
      <path
        className="taste-ob-padlock-shackle"
        d="M7.5 11V7.5a4.5 4.5 0 0 1 9 0V11"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <rect
        x="4.5"
        y="10.5"
        width="15"
        height="11"
        rx="3"
        fill="currentColor"
      />
      <circle cx="12" cy="16" r="1.6" fill="#0565f7" />
    </svg>
  );
}

/**
 * The end of onboarding: their new ID card drops in on its strap and
 * bounces, showing their name, dream role and character. Then a button
 * unlocks; pressing it dims everything to night before the app opens.
 * With `auto` (opening the app again), night falls by itself once the
 * card has settled, or straight away on a click.
 */
export function Finale({
  onDone,
  auto = false,
}: {
  onDone: () => void;
  auto?: boolean;
}) {
  const [data, setData] = useState<ProfileData | null>(null);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    let current = true;
    loadProfileData().then(
      (loaded) => current && setData(loaded),
      () => current && setLeaving(true),
    );
    return () => {
      current = false;
    };
  }, []);

  useEffect(() => {
    if (!auto || !data) return;
    const timer = window.setTimeout(() => setLeaving(true), HANG_MS);
    return () => window.clearTimeout(timer);
  }, [auto, data]);

  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(onDone, DUSK_MS);
    return () => window.clearTimeout(timer);
  }, [leaving, onDone]);

  return (
    <div
      className="taste-ob-finale"
      role="status"
      aria-label={auto ? 'Welcome back' : 'You’re all set'}
      onClick={auto ? () => setLeaving(true) : undefined}
    >
      {data && (
        <div className="taste-ob-finale-board">
          <div className="taste-profile">
            <IdCard data={data} now={new Date()} />
          </div>
        </div>
      )}
      {data && !auto && (
        <div className="taste-ob-actions taste-ob-unlock">
          <div className="taste-ob-primary">
            <JellyButton
              size="lg"
              disabled={leaving}
              onClick={() => setLeaving(true)}
            >
              <Padlock /> See my first job
            </JellyButton>
          </div>
        </div>
      )}
      {leaving &&
        createPortal(
          <div className="taste-dusk" aria-hidden="true" />,
          document.body,
        )}
    </div>
  );
}
