import React from 'react';
import cardFan from '../assets/card-fan.png';
import discoBall from '../assets/disco-ball.png';
import gradCap from '../assets/grad-cap.png';
import highlighter from '../assets/highlighter.png';
import kopiCup from '../assets/kopi-cup.png';
import laptop from '../assets/laptop.png';
import pen from '../assets/pen.png';
import revealPanel from '../assets/reveal-panel.png';
import stackCard from '../assets/stack-card.png';
import { Float } from '../Float';
import { Stage } from '../Stage';

/** The stack of cards waiting on the left, back to front. */
const STACK = [
  { left: 2, top: 378 },
  { left: 62, top: 367 },
  { left: 119, top: 349 },
];

/** "We've picked +N jobs for you": the deck, face down, until clicked. */
export function RevealScreen({
  count,
  onReveal,
}: {
  count: number;
  onReveal: () => void;
}) {
  return (
    <Stage label="New roles">
      <Float
        src={gradCap}
        left={134}
        top={-58}
        width={245}
        height={234}
        duration={8}
      />
      <Float
        src={discoBall}
        left={1047}
        top={-216}
        width={405}
        height={386}
        duration={10}
        delay={2}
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
        src={highlighter}
        left={-177}
        top={184}
        width={397}
        height={394}
        duration={8}
        delay={0.5}
      />
      <Float
        src={kopiCup}
        left={1552}
        top={377}
        width={176}
        height={199}
        duration={7}
        delay={1.2}
      />
      <Float
        src={pen}
        left={1341}
        top={746}
        width={387}
        height={371}
        duration={9}
        delay={2.5}
      />

      <div className="taste-content">
        <h1 className="taste-reveal-title">
          We’ve picked <span>+{count}</span> {count === 1 ? 'job' : 'jobs'} for
          you
        </h1>

        {STACK.map((spot) => (
          <img
            key={spot.left}
            className="taste-stack-card"
            src={stackCard}
            alt=""
            aria-hidden="true"
            style={{ left: spot.left, top: spot.top }}
          />
        ))}

        <div className="taste-reveal-card" aria-hidden="true">
          <div className="taste-role-glass" />
        </div>

        <button
          type="button"
          className="taste-reveal-button"
          onClick={onReveal}
          data-testid="taste-reveal"
        >
          <img className="taste-reveal-panel" src={revealPanel} alt="" />
          <img className="taste-reveal-fan" src={cardFan} alt="" />
          <span>Click to reveal</span>
        </button>
      </div>
    </Stage>
  );
}
