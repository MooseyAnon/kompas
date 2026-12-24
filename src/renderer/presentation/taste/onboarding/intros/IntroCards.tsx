import { Check, MousePointer2 } from 'lucide-react';
import React from 'react';
import folder from '../../assets/folder-blue.png';
import gradCap from '../../assets/grad-cap.png';
import laptop from '../../assets/laptop.png';
import magnifier from '../../assets/magnifier.png';
import pen from '../../assets/pen.png';
import starCharm from '../../assets/star-charm.png';
import dance from '../../companion/poses/tomato-dance.gif';
import heart from '../../profile/assets/heart.png';
import raisedHand from '../../profile/assets/raised-hand.png';
import flower from '../../profile/assets/flower-03.png';
import wordmark from '../assets/kopi-wordmark.png';
import { Hello } from '../Hello';
import { MiniRole } from './MiniRole';
import { Sparkle } from './Sparkle';
import { INTRO_ROLES } from './roles';
import { useScenes, type Scene } from './useScenes';
import './intros.css';
import './IntroCards.css';

type CardsScene =
  | 'jump'
  | 'scatter'
  | 'wrap'
  | 'tile'
  | 'pill'
  | 'list'
  | 'hand'
  | 'focus'
  | 'tick'
  | 'promise'
  | 'banner'
  | 'begin';

const SCENES: readonly Scene<CardsScene>[] = [
  { name: 'jump', at: 0 },
  { name: 'scatter', at: 1000 },
  { name: 'wrap', at: 3000 },
  { name: 'tile', at: 6000 },
  { name: 'pill', at: 11300 },
  { name: 'list', at: 11800 },
  { name: 'focus', at: 14300 },
  { name: 'tick', at: 15500 },
  { name: 'promise', at: 16500 },
  { name: 'banner', at: 17500 },
  { name: 'begin', at: 18900 },
];

/** When the mix's + becomes the question's sticker, after the steps. */
export const HAND_AT = 13400;

/**
 * The mixed intro plays only the opening, up to the steps, then hands
 * over to the teaser's question.
 */
const OPENING_SCENES: readonly Scene<CardsScene>[] = [
  ...SCENES.slice(
    0,
    SCENES.findIndex((scene) => scene.name === 'focus'),
  ),
  { name: 'hand', at: HAND_AT },
];

type IntroCardsProps = {
  onBegin: () => void;
  /** Stop after the steps, for the mixed intro to carry on from. */
  opening?: boolean;
  /** What a click does instead of skipping to this intro's hello. */
  onSkip?: () => void;
};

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

const PROPS = [laptop, pen, gradCap, folder, magnifier];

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
 * Variation A. Kopi jumps up into the middle, job cards fly in from every
 * edge and then orbit round her. She folds into an app tile counting roles,
 * which melts into a + button; the steps write themselves in above it, one
 * goes dark and gets ticked, and a blue banner brings us to hello.
 * Clicking anywhere skips to hello.
 */
export function IntroCards({ onBegin, opening, onSkip }: IntroCardsProps) {
  const { scene, className, skip } = useScenes(
    opening ? OPENING_SCENES : SCENES,
  );

  return (
    <div
      className={`taste-intro taste-intro-cards ${className}`}
      data-scene={scene}
      onClick={onSkip ?? skip}
    >
      <div className="a-light taste-intro-veil" aria-hidden="true" />
      <div className="a-dark" aria-hidden="true" />
      <div className="a-wash" aria-hidden="true" />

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
          <span className="a-tile-label">Kopi found</span>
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

      <div className="a-focus" aria-hidden="true">
        <p className="a-focus-when">TODAY · STEP 2 OF 4</p>
        <div className="a-focus-row">
          <span className="a-focus-box">
            <Check strokeWidth={3} />
          </span>
          <span className="a-focus-text">Tailor your CV</span>
        </div>
        <p className="a-focus-for">For Product Designer at Pebble 🏢</p>
        <div className="a-focus-actions">
          <span className="a-focus-done">✓ Done</span>
          <span className="a-focus-rewrite">REWRITE</span>
          <span className="a-focus-skip">Skip</span>
        </div>
      </div>
      {PROPS.map((src, index) => (
        <img
          key={src}
          className="a-prop"
          src={src}
          alt=""
          aria-hidden="true"
          style={{ '--i': index } as React.CSSProperties}
        />
      ))}
      <MousePointer2 className="a-cursor" aria-hidden="true" />

      <p className="a-promise" aria-hidden="true">
        {['Your', 'next', 'move', 'starts', 'here'].map((word, index) => (
          <span key={word} style={{ '--i': index } as React.CSSProperties}>
            {word}
          </span>
        ))}
      </p>
      <div className="a-banner" aria-hidden="true">
        <img className="a-banner-wordmark" src={wordmark} alt="" />
        <span className="taste-intro-tag">Your career sidekick</span>
        <img className="a-banner-charm" src={starCharm} alt="" />
      </div>

      {scene === 'begin' && (
        <div className="taste-intro-hello">
          <Hello onBegin={onBegin} />
        </div>
      )}
    </div>
  );
}
