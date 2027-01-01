import React, { useEffect, useRef } from 'react';
import { Companion } from '../../companion/Companion';
import { readHood } from '../../companion/hoods';
import './Celebration.css';

const WORDS = ['PROUD', 'OF', 'YOU', '🫶'];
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

/** Width of one balloon letter, for flying letters out from the middle. */
const LETTER_STEP = 118;

/**
 * Silver foil-balloon letters, like the "All caught up." ones: puffy
 * chrome drawn with an SVG lighting filter. They burst out from the middle
 * of the page into place, bob for a few seconds, then float away.
 */
function ChromeWords({ words }: { words: string[] }) {
  const letters = words.flatMap((word, wordIndex) => [
    ...(wordIndex ? [' '] : []),
    ...word,
  ]);
  const middle = (letters.length - 1) / 2;

  return (
    <div className="taste-party-words" aria-hidden="true">
      <svg width="0" height="0" className="taste-party-defs">
        <defs>
          <linearGradient id="taste-chrome-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ffffff" />
            <stop offset="0.3" stopColor="#dfe3ec" />
            <stop offset="0.52" stopColor="#8e97ad" />
            <stop offset="0.7" stopColor="#f2f4f9" />
            <stop offset="1" stopColor="#a9b2c7" />
          </linearGradient>
          <filter
            id="taste-chrome-puff"
            x="-20%"
            y="-20%"
            width="140%"
            height="140%"
          >
            <feGaussianBlur in="SourceAlpha" stdDeviation="7" result="soft" />
            <feSpecularLighting
              in="soft"
              surfaceScale="7"
              specularConstant="1.2"
              specularExponent="22"
              lightingColor="#ffffff"
              result="shine"
            >
              <fePointLight x="-120" y="-180" z="260" />
            </feSpecularLighting>
            <feComposite
              in="shine"
              in2="SourceAlpha"
              operator="in"
              result="shineInside"
            />
            <feComposite
              in="SourceGraphic"
              in2="shineInside"
              operator="arithmetic"
              k1="0"
              k2="1"
              k3="1"
              k4="0"
            />
          </filter>
        </defs>
      </svg>
      {letters.map((letter, index) => (
        <span
          key={index}
          className="taste-party-letter"
          data-space={letter === ' ' || undefined}
          style={
            {
              '--from-x': `${(middle - index) * LETTER_STEP}px`,
              '--delay': `${0.25 + Math.abs(index - middle) * 0.05}s`,
              '--sway': `${2.4 + (index % 3) * 0.4}s`,
            } as React.CSSProperties
          }
        >
          {letter === ' ' ? null : /\p{L}/u.test(letter) ? (
            <svg viewBox="0 0 120 150" width="120" height="150">
              {/* A darker rim, so the foil reads on any background. */}
              <text
                x="60"
                y="122"
                textAnchor="middle"
                fill="#6f7890"
                stroke="#6f7890"
                strokeWidth="24"
                strokeLinejoin="round"
              >
                {letter}
              </text>
              <text
                x="60"
                y="122"
                textAnchor="middle"
                fill="url(#taste-chrome-fill)"
                stroke="url(#taste-chrome-fill)"
                strokeWidth="16"
                strokeLinejoin="round"
                paintOrder="stroke"
                filter="url(#taste-chrome-puff)"
              >
                {letter}
              </text>
            </svg>
          ) : (
            <span className="taste-party-emoji">{letter}</span>
          )}
        </span>
      ))}
    </div>
  );
}

/**
 * "Done for the day": confetti, silver balloon letters spelling PROUD OF
 * YOU 🫶,
 * and the companion floating by to say go touch grass. Click to finish.
 */
export function Celebration({ onDone }: { onDone: () => void }) {
  const finish = useRef(onDone);
  finish.current = onDone;
  useEffect(() => {
    const timer = window.setTimeout(() => finish.current(), PARTY_MS);
    return () => window.clearTimeout(timer);
  }, []);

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

      <ChromeWords words={WORDS} />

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
