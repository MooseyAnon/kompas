import React from 'react';
import flower from '../../../assets/flower-03.png';
import heart from '../../../assets/heart.png';
import raisedHand from '../../../assets/raised-hand.png';
import starCharm from '../../../assets/star-charm.png';
import dance from '../../../companion/poses/tomato-dance.gif';
import { MiniRole } from './MiniRole';
import { Sparkle } from './Sparkle';
import { INTRO_ROLES } from './roles';
import { useScenes, type Scene } from './useScenes';
import './intro.css';
import './Opening.css';

type OpeningScene =
  | 'jump'
  | 'scatter'
  | 'wrap'
  | 'tile'
  | 'pill'
  | 'list'
  | 'hand';

/** When the + becomes the question's sticker, after the steps. */
export const HAND_AT = 13400;

const SCENES: readonly Scene<OpeningScene>[] = [
  { name: 'jump', at: 0 },
  { name: 'scatter', at: 1000 },
  { name: 'wrap', at: 3000 },
  { name: 'tile', at: 6000 },
  { name: 'pill', at: 11300 },
  { name: 'list', at: 11800 },
  { name: 'hand', at: HAND_AT },
];

/** The tile counts up through these as Kopi finds roles. */
const COUNT = [1, 2, 3, 4, 5, 6, 7, 8];

/** Where Kopi stands, in the stage's 1248 × 766 design pixels. */
const CENTRE = { x: 624, y: 383 };

/** Where the cards hang about before they gather round her. */
const SCATTER = [
  { x: 170, y: 120, r: -8 },
  { x: 450, y: 78, r: 5 },
  { x: 820, y: 86, r: -4 },
  { x: 1090, y: 140, r: 7 },
  { x: 1120, y: 390, r: -6 },
  { x: 1070, y: 640, r: 5 },
  { x: 800, y: 690, r: -3 },
  { x: 440, y: 684, r: 6 },
  { x: 160, y: 630, r: -7 },
  { x: 120, y: 380, r: 4 },
];

/** How far past the scatter point a card starts: off the stage. */
const FLY_FROM = 2.6;

/**
 * The ring the cards orbit her on, seen from a little above: its centre
 * and its half-width and half-height. The CSS spins them round it.
 */
const RING = { x: 624, y: 378 };

/** The steps, as skills-strip pills with their pixel icons. */
const STEPS = [
  { text: 'FIND ROLES THAT SUIT YOU', icon: heart },
  { text: 'TAILOR YOUR CV', icon: raisedHand },
  { text: 'PREP FOR INTERVIEWS', icon: flower },
  { text: 'LAND THE JOB', icon: starCharm },
];

/** Twinkles round her once the cards have wrapped. */
const SPARKLES = [
  { x: 430, y: 214, size: 34 },
  { x: 792, y: 236, size: 26 },
  { x: 404, y: 470, size: 22 },
  { x: 812, y: 492, size: 30 },
];

/** The vars that place one card in each scene. */
function cardPlaces(index: number): React.CSSProperties {
  const spot = SCATTER[index];
  const fromX = CENTRE.x + (spot.x - CENTRE.x) * FLY_FROM;
  const fromY = CENTRE.y + (spot.y - CENTRE.y) * FLY_FROM;

  // Each card joins the ring on the side it was waiting on, so none cross.
  const ringAngle = Math.atan2(spot.y - RING.y, spot.x - RING.x);

  return {
    '--i': index,
    '--from-x': `${fromX}px`,
    '--from-y': `${fromY}px`,
    '--from-r': `${spot.r * 4}deg`,
    '--spot-x': `${spot.x}px`,
    '--spot-y': `${spot.y}px`,
    '--spot-r': `${spot.r}deg`,
    '--ring-a': `${Math.round((ringAngle * 180) / Math.PI)}deg`,
  } as React.CSSProperties;
}

/**
 * The intro's first half (its classes start `a-`). Kopi jumps up into the
 * middle, job cards fly in from every edge and then orbit round her. She
 * folds into an app tile counting roles, which melts into a + button; the
 * steps write themselves in above it, and the + turns into the "job
 * hunting" sticker beside "What if", where the second half carries on.
 * Clicking anywhere calls `onSkip`.
 */
export function Opening({ onSkip }: { onSkip: () => void }) {
  const { scene, className } = useScenes(SCENES);

  return (
    <div
      className={`taste-intro taste-intro-cards ${className}`}
      data-scene={scene}
      onClick={onSkip}
    >
      <div className="a-light taste-intro-veil" aria-hidden="true" />

      <div className="a-glow" aria-hidden="true" />
      {SPARKLES.map((spot, index) => (
        <span
          key={index}
          className="a-sparkle"
          aria-hidden="true"
          style={
            {
              '--i': index,
              '--x': `${spot.x}px`,
              '--y': `${spot.y}px`,
              width: spot.size,
              height: spot.size,
            } as React.CSSProperties
          }
        >
          <Sparkle />
        </span>
      ))}

      <div className="a-kopi" aria-hidden="true">
        <div className="a-kopi-jump">
          <div className="a-kopi-shadow" />
          <img src={dance} alt="" />
        </div>
      </div>

      {INTRO_ROLES.map((role, index) => (
        <div
          key={role.title}
          className="a-card"
          aria-hidden="true"
          style={cardPlaces(index)}
        >
          <div className="a-orbit">
            <MiniRole role={role} />
          </div>
        </div>
      ))}

      <p className="a-caption a-caption-lost" aria-hidden="true">
        so many roles… where do I even start?
      </p>
      <p className="a-caption-found taste-intro-bubble" aria-hidden="true">
        Leave it to me ✨ I’ll find roles that suit you
      </p>

      <div className="a-bloom" aria-hidden="true" />
      <div className="a-tile" aria-hidden="true">
        <div className="a-tile-count">
          <span className="a-tile-label">Kompas found</span>
          <span className="a-tile-roll">
            {COUNT.map((count) => (
              <span key={count}>{count}</span>
            ))}
          </span>
          <span className="a-tile-unit">
            roles that
            <br />
            suit you
          </span>
        </div>
        <span className="a-tile-plus">+</span>
        <span className="a-tile-sticker taste-intro-sticker-blue">
          job hunting
        </span>
      </div>

      <p className="a-question" aria-hidden="true">
        <span style={{ '--i': 0 } as React.CSSProperties}>What</span>
        <span style={{ '--i': 1 } as React.CSSProperties}>if</span>
        <span className="a-question-gap" />
      </p>

      <ol className="a-steps" aria-hidden="true">
        {STEPS.map((step, index) => (
          <li key={step.text} style={{ '--i': index } as React.CSSProperties}>
            <img src={step.icon} alt="" />
            {step.text}
          </li>
        ))}
      </ol>
    </div>
  );
}
