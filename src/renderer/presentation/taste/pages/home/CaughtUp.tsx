import { Search } from 'lucide-react';
import React from 'react';
import { Pose } from '../../companion/Pose';
import discoBall from '../../assets/disco-ball.png';
import gradCap from '../../assets/grad-cap.png';
import highlighter from '../../assets/highlighter.png';
import laptop from '../../assets/laptop.png';
import caughtAll from '../../assets/caught-all.png';
import caughtCaught from '../../assets/caught-caught.png';
import caughtP from '../../assets/caught-p.png';
import caughtStop from '../../assets/caught-stop.png';
import caughtU from '../../assets/caught-u.png';
import { Float } from '../../Float';
import { Stage } from '../../Stage';
import { DeckCorner } from './DeckCorner';

/** The chrome letters of "All caught up.", placed as in the design. */
const LETTERS = [
  { src: caughtAll, left: 336, top: 300, width: 351, height: 231 },
  { src: caughtCaught, left: 619, top: 268, width: 777, height: 291 },
  { src: caughtU, left: 619, top: 514, width: 237, height: 216 },
  { src: caughtP, left: 748, top: 522, width: 266, height: 243 },
  { src: caughtStop, left: 884, top: 573, width: 218, height: 146 },
];

/** Done cards peek out on the left of the caught-up card. */
const MAX_DONE = 6;
const DONE_STEP = 42;

/**
 * Every new role has been swiped: the last card in the pile says so.
 * The action bar under it (where Generate CV sits on a role) offers more
 * roles, or calling it a day.
 */
export function CaughtUp({
  onGrow,
  onDone,
  problem,
  doneCount,
  filedCount = 0,
  cvWriting = false,
  onOpenSearch,
  onOpenFolder,
  overlay,
}: {
  /** "Grow my pool of roles": open the search to cast a wider net. */
  onGrow: () => void;
  /** "Done for the day": off to Profile for a little celebration. */
  onDone: () => void;
  problem: string | null;
  doneCount: number;
  filedCount?: number;
  cvWriting?: boolean;
  onOpenSearch: () => void;
  onOpenFolder?: () => void;
  overlay?: React.ReactNode;
}) {
  const done = Math.min(doneCount, MAX_DONE);

  return (
    <Stage
      label="All caught up"
      corner={
        <DeckCorner
          filedCount={filedCount}
          writing={cvWriting}
          onOpenSearch={onOpenSearch}
          onOpenFolder={onOpenFolder}
        />
      }
      docked={
        <div className="taste-action-rail taste-caught-rail">
          <div>
            <button type="button" className="taste-rail-quiet" onClick={onGrow}>
              <Search aria-hidden="true" />
              Grow my pool of roles
            </button>
            <button type="button" className="taste-rail-main" onClick={onDone}>
              Done for the day 🫶
            </button>
          </div>
        </div>
      }
    >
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
        {Array.from({ length: done }, (_, index) => done - index).map(
          (depth) => (
            <div
              key={depth}
              className="taste-waiting-card taste-passed-card"
              aria-hidden="true"
              style={{
                translate: `${-depth * DONE_STEP}px ${depth * 12}px`,
                rotate: `${-1.16 - depth * 1.6}deg`,
                opacity: 1 - (depth / (done + 1)) * 0.6,
              }}
            />
          ),
        )}

        <article className="taste-role-card taste-caught-card">
          <div className="taste-role-glass" aria-hidden="true" />
          <div className="taste-caught-inner">
            <Pose pose="tomato-cheek" className="taste-caught-buddy" />
            <h1 className="taste-caught-up-title">
              <span className="taste-visually-hidden">All caught up.</span>
              <span className="taste-caught-letters" aria-hidden="true">
                {LETTERS.map((letter) => (
                  <img
                    key={letter.src}
                    src={letter.src}
                    alt=""
                    style={{
                      left: letter.left - 336,
                      top: letter.top - 268,
                      width: letter.width,
                      height: letter.height,
                    }}
                  />
                ))}
              </span>
            </h1>
            <p className="taste-caught-up-line">
              You’ve swiped through every new role ✨
            </p>
            {problem && (
              <p className="taste-caught-up-problem" role="alert">
                {problem}
              </p>
            )}
          </div>
        </article>
      </div>
      {overlay}
    </Stage>
  );
}
