import { Search } from 'lucide-react';
import { JellyButton } from '../JellyButton';
import React from 'react';
import appleMascot from '../assets/apple-mascot.png';
import discoBall from '../assets/disco-ball.png';
import gradCap from '../assets/grad-cap.png';
import highlighter from '../assets/highlighter.png';
import laptop from '../assets/laptop.png';
import caughtAll from '../assets/caught-all.png';
import caughtCaught from '../assets/caught-caught.png';
import caughtP from '../assets/caught-p.png';
import caughtStop from '../assets/caught-stop.png';
import caughtU from '../assets/caught-u.png';
import { Float } from '../Float';
import { Stage } from '../Stage';

/** The chrome letters of "All caught up.", placed as in the design. */
const LETTERS = [
  { src: caughtAll, left: 336, top: 300, width: 351, height: 231 },
  { src: caughtCaught, left: 619, top: 268, width: 777, height: 291 },
  { src: caughtU, left: 619, top: 514, width: 237, height: 216 },
  { src: caughtP, left: 748, top: 522, width: 266, height: 243 },
  { src: caughtStop, left: 884, top: 573, width: 218, height: 146 },
];

/** Shown when every new role has been seen. */
export function CaughtUp({
  onFindRoles,
  problem,
}: {
  onFindRoles: () => void;
  problem: string | null;
}) {
  return (
    <Stage label="All caught up">
      <Float
        src={highlighter}
        left={18}
        top={87}
        width={397}
        height={394}
        duration={8}
      />
      <Float
        src={laptop}
        left={1496}
        top={0}
        width={232}
        height={226}
        duration={9}
        delay={1}
      />
      <Float
        src={discoBall}
        left={1386}
        top={823}
        width={220}
        height={210}
        duration={10}
        delay={2}
      />
      <Float
        src={gradCap}
        left={13}
        top={858}
        width={245}
        height={234}
        duration={8}
        delay={0.7}
      />

      <div className="taste-content">
        <h1 className="taste-caught-up-title">
          <span className="taste-visually-hidden">All caught up.</span>
          {LETTERS.map((letter) => (
            <img
              key={letter.src}
              src={letter.src}
              alt=""
              aria-hidden="true"
              style={{
                left: letter.left,
                top: letter.top,
                width: letter.width,
                height: letter.height,
              }}
            />
          ))}
        </h1>

        <img
          className="taste-caught-up-mascot"
          src={appleMascot}
          alt=""
          aria-hidden="true"
        />

        <p className="taste-caught-up-text">
          You’ve seen all of today’s new roles.
          <br />
          Take a break, and come back tomorrow
        </p>
      </div>

      {/* A row centres the button, so its hover lift never moves it. */}
      <div className="taste-check-again-row">
        <JellyButton size="lg" onClick={onFindRoles}>
          <Search aria-hidden="true" />
          Find new roles
        </JellyButton>
      </div>
      {problem && (
        <p className="taste-caught-up-problem" role="alert">
          {problem}
        </p>
      )}
    </Stage>
  );
}
