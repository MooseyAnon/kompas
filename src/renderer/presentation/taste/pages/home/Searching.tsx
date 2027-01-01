import React from 'react';
import type { DiscoveryWorkflowState } from '../../../../../shared/contracts/job-discovery';
import balloonCode from '../../assets/balloon-code.png';
import balloonPenNib from '../../assets/balloon-pen-nib.png';
import balloonTestTube from '../../assets/balloon-test-tube.png';
import discoBall from '../../assets/disco-ball.png';
import gradCap from '../../assets/grad-cap.png';
import highlighter from '../../assets/highlighter.png';
import kompasCup from '../../assets/kompas-cup.png';
import laptop from '../../assets/laptop.png';
import pen from '../../assets/pen.png';
import starCharm from '../../assets/star-charm.png';
import { Float } from '../../Float';
import { Stage } from '../../Stage';

/** The three balloon cards that deal round while searching. */
const BALLOONS = [balloonTestTube, balloonCode, balloonPenNib];

function progressLine(progress: DiscoveryWorkflowState | null): string {
  if (!progress) return 'Starting your search…';

  const { admitted, jdReady } = progress.counts;
  if (!admitted) return 'Scouting the job boards… 🔭';
  if (!jdReady)
    return admitted === 1
      ? 'Spotted a role 👀 Reading the full job post…'
      : `Spotted ${admitted} roles 👀 Reading the full job posts…`;

  return `${jdReady} of ${admitted} roles ready to swipe ✨`;
}

/**
 * While a search runs: three balloon cards deal round in turn, as if being
 * sorted, and
 * the desk objects drift around the sky. Roles that are already read can
 * be opened without waiting for the rest.
 */
export function Searching({
  progress,
  onShowReady,
}: {
  progress: DiscoveryWorkflowState | null;
  onShowReady: () => void;
}) {
  const ready = progress?.counts.jdReady ?? 0;

  return (
    <Stage label="Finding roles">
      <Float
        src={gradCap}
        left={134}
        top={-30}
        width={245}
        height={234}
        duration={8}
        drift={90}
      />
      <Float
        src={discoBall}
        left={1180}
        top={-60}
        width={260}
        height={248}
        duration={10}
        delay={2}
        drift={80}
      />
      <Float
        src={laptop}
        left={1496}
        top={0}
        width={232}
        height={226}
        duration={9}
        delay={1}
        drift={70}
      />
      <Float
        src={highlighter}
        left={0}
        top={143}
        width={397}
        height={394}
        duration={8}
        delay={0.5}
        drift={110}
      />
      <Float
        src={kompasCup}
        left={1500}
        top={430}
        width={176}
        height={199}
        duration={7}
        delay={1.2}
        drift={100}
      />
      <Float
        src={pen}
        left={1341}
        top={746}
        width={387}
        height={371}
        duration={9}
        delay={2.5}
        drift={90}
      />
      <Float
        src={starCharm}
        left={210}
        top={760}
        width={125}
        height={174}
        duration={6}
        delay={1.8}
        drift={120}
      />

      <div className="taste-content">
        <h1 className="taste-reveal-title">Finding roles for you</h1>

        <div className="taste-shuffle" aria-hidden="true">
          {BALLOONS.map((src, card) => (
            <img
              key={src}
              className="taste-shuffle-card"
              src={src}
              alt=""
              style={{ animationDelay: `${-card * 1.2}s` }}
            />
          ))}
        </div>

        <p className="taste-searching-text" role="status">
          {progressLine(progress)}
        </p>

        {ready > 0 && (
          <button
            type="button"
            className="taste-show-ready"
            onClick={onShowReady}
          >
            See the {ready} ready so far
          </button>
        )}
      </div>
    </Stage>
  );
}
