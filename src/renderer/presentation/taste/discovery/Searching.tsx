import React from 'react';
import type { DiscoveryWorkflowState } from '../../../../shared/contracts/job-discovery';
import cardFan from '../assets/card-fan.png';
import highlighter from '../assets/highlighter.png';
import laptop from '../assets/laptop.png';
import { Float } from '../Float';
import { Stage } from '../Stage';

function progressLine(progress: DiscoveryWorkflowState | null): string {
  if (!progress) return 'Starting your search…';

  const { admitted, jdReady } = progress.counts;
  if (!admitted) return 'Looking across job boards…';
  if (!jdReady)
    return `Found ${admitted} ${admitted === 1 ? 'role' : 'roles'}. Reading the listings…`;

  return `${jdReady} of ${admitted} roles read so far…`;
}

/** While a search runs: the card fan shuffles until roles are ready. */
export function Searching({
  progress,
}: {
  progress: DiscoveryWorkflowState | null;
}) {
  return (
    <Stage label="Finding roles">
      <Float
        src={highlighter}
        left={0}
        top={143}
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

      <div className="taste-content">
        <h1 className="taste-reveal-title">Finding roles for you</h1>
        <img
          className="taste-searching-fan"
          src={cardFan}
          alt=""
          aria-hidden="true"
        />
        <p className="taste-searching-text" role="status">
          {progressLine(progress)}
        </p>
      </div>
    </Stage>
  );
}
