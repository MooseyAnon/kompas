import React from 'react';
import discoBall from '../assets/disco-ball.png';
import gradCap from '../assets/grad-cap.png';
import highlighter from '../assets/highlighter.png';
import kopiCup from '../assets/kopi-cup.png';
import laptop from '../assets/laptop.png';
import pen from '../assets/pen.png';
import starCharm from '../assets/star-charm.png';
import { JellyButton } from '../JellyButton';
import { Companion } from '../companion/Companion';
import { DEFAULT_HOOD } from '../companion/hoods';
import megaphone from './assets/megaphone.png';
import wordmark from './assets/kopi-wordmark.png';

const HEADLINE = ['Oh,', 'hey.', 'You', 'made', 'it.'];

/** What bursts out around Kopi at the end, and where it lands. */
const BURST = [
  { src: gradCap, left: 150, top: 270, size: 140 },
  { src: highlighter, left: 110, top: 470, size: 110 },
  { src: pen, left: 300, top: 600, size: 110 },
  { src: starCharm, left: 770, top: 610, size: 90 },
  { src: laptop, left: 930, top: 240, size: 150 },
  { src: discoBall, left: 1050, top: 430, size: 110 },
  { src: kopiCup, left: 950, top: 590, size: 120 },
];
const CENTRE = { x: 624, y: 450 };

/**
 * The begin screen every intro ends on: Kopi pointing, props bursting out
 * around her, hello, and Let's go. It plays from `--hello`, which the
 * intro around it sets (0s when it's mounted at the end of an intro).
 */
export function Hello({ onBegin }: { onBegin: () => void }) {
  return (
    <>
      <img className="taste-ob-intro-wordmark" src={wordmark} alt="Kopi" />
      <div className="taste-ob-intro-pointing">
        <Companion hood={DEFAULT_HOOD} label="Your new companion" />
      </div>
      {BURST.map((item, index) => (
        <img
          key={index}
          className="taste-ob-burst"
          src={item.src}
          alt=""
          aria-hidden="true"
          style={
            {
              left: item.left,
              top: item.top,
              width: item.size,
              height: item.size,
              '--from-x': `${CENTRE.x - item.left - item.size / 2}px`,
              '--from-y': `${CENTRE.y - item.top - item.size / 2}px`,
              '--burst': index,
            } as React.CSSProperties
          }
        />
      ))}

      <h1 className="taste-ob-intro-title">
        {HEADLINE.map((word, index) => (
          <span key={index} style={{ '--word': index } as React.CSSProperties}>
            {word}
          </span>
        ))}
      </h1>
      <p className="taste-ob-intro-sub">Let’s figure out your next move ✨</p>

      <div className="taste-ob-intro-go">
        <JellyButton
          size="lg"
          onClick={(event) => {
            event.stopPropagation();
            onBegin();
          }}
        >
          <img src={megaphone} alt="" />
          Let’s go!
        </JellyButton>
      </div>
    </>
  );
}
