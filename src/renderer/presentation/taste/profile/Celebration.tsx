import React, { useEffect, useRef } from 'react';
import { Companion } from '../companion/Companion';
import { readHood } from '../companion/hoods';
import './Celebration.css';

const WORDS = ['PROUD', 'OF', 'YOU', '🫶'];
const BALLOON_COLOURS = ['#ff6fae', '#0565f7', '#ffd23f', '#7a4dff', '#12b76a'];
const CONFETTI = 70;
const CONFETTI_COLOURS = [
  '#ff6fae',
  '#0565f7',
  '#ffd23f',
  '#12b76a',
  '#ff8a00',
];
/** How long the party lasts before it tidies itself away. */
const PARTY_MS = 9000;

/**
 * "Done for the day": confetti, helium balloons spelling PROUD OF YOU 🫶,
 * and the companion floating by to say go touch grass. Click to finish.
 */
export function Celebration({ onDone }: { onDone: () => void }) {
  const finish = useRef(onDone);
  finish.current = onDone;
  useEffect(() => {
    const timer = window.setTimeout(() => finish.current(), PARTY_MS);
    return () => window.clearTimeout(timer);
  }, []);

  let balloon = 0;
  return (
    <div
      className="taste-party"
      role="status"
      aria-label="Proud of you. Go touch grass: new roles will be waiting for you tomorrow."
      onClick={onDone}
    >
      <div className="taste-party-confetti" aria-hidden="true">
        {Array.from({ length: CONFETTI }, (_, index) => (
          <i
            key={index}
            style={
              {
                '--x': `${(index * 53) % 100}%`,
                '--delay': `${((index * 37) % 20) / 10}s`,
                '--spin': `${(index % 2 ? 1 : -1) * (360 + index * 7)}deg`,
                '--drift': `${((index * 29) % 120) - 60}px`,
                background: CONFETTI_COLOURS[index % CONFETTI_COLOURS.length],
              } as React.CSSProperties
            }
          />
        ))}
      </div>

      <div className="taste-party-balloons" aria-hidden="true">
        {WORDS.map((word) => (
          <div key={word} className="taste-party-word">
            {[...word].map((letter) => {
              const at = balloon++;
              return (
                <span
                  key={at}
                  className="taste-party-balloon"
                  style={
                    {
                      '--colour': BALLOON_COLOURS[at % BALLOON_COLOURS.length],
                      '--delay': `${at * 0.12}s`,
                      '--sway': `${2.6 + (at % 3) * 0.5}s`,
                    } as React.CSSProperties
                  }
                >
                  {letter}
                </span>
              );
            })}
          </div>
        ))}
      </div>

      <div className="taste-party-buddy" aria-hidden="true">
        <p>
          Go touch grass 🌱
          <br />
          New roles will be waiting for you tomorrow.
        </p>
        <Companion hood={readHood()} segment="walk" />
      </div>
    </div>
  );
}
