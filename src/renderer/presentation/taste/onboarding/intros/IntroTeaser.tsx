import { Mic, MousePointer2, Plus, Pointer } from 'lucide-react';
import React from 'react';
import { Companion } from '../../companion/Companion';
import { DEFAULT_HOOD, HOODS } from '../../companion/hoods';
import dance from '../../companion/poses/tomato-dance.gif';
import wordmark from '../assets/kopi-wordmark.png';
import megaphone from '../assets/megaphone.png';
import { Hello } from '../Hello';
import { JellyButton } from '../../JellyButton';
import { MiniRole } from './MiniRole';
import { INTRO_ROLES } from './roles';
import { Sparkle } from './Sparkle';
import { useScenes, type Scene } from './useScenes';
import './intros.css';
import './IntroTeaser.css';

type TeaserScene =
  | 'blank'
  | 'q1'
  | 'q2'
  | 'drag'
  | 'intro'
  | 'settle'
  | 'swirl'
  | 'lockup'
  | 'hoods'
  | 'ask'
  | 'grab'
  | 'fill'
  | 'begin';

/** 13s to hello, so the whole thing is done inside 14s. */
/**
 * Each list starts on a blank beat: a scene's styles on the very first
 * paint don't transition, so the question would just appear.
 */
const SCENES: readonly Scene<TeaserScene>[] = [
  { name: 'blank', at: 0 },
  { name: 'q1', at: 50 },
  { name: 'q2', at: 2200 },
  { name: 'drag', at: 3300 },
  { name: 'intro', at: 4300 },
  { name: 'settle', at: 5400 },
  { name: 'swirl', at: 6300 },
  { name: 'lockup', at: 7000 },
  { name: 'hoods', at: 8300 },
  { name: 'ask', at: 9900 },
  { name: 'grab', at: 10700 },
  { name: 'fill', at: 11500 },
  { name: 'begin', at: 13000 },
];

/**
 * The mixed intro takes its time: longer holds between screens, and the
 * letters spring in as the big word sweeps off, so one flows into the next.
 */
const MIXED_SCENES: readonly Scene<TeaserScene>[] = [
  { name: 'blank', at: 0 },
  { name: 'q1', at: 50 },
  { name: 'q2', at: 1600 },
  { name: 'drag', at: 4400 },
  { name: 'intro', at: 5700 },
  { name: 'settle', at: 6650 },
  { name: 'swirl', at: 8200 },
  { name: 'lockup', at: 12100 },
  { name: 'hoods', at: 14600 },
  { name: 'ask', at: 16600 },
  { name: 'grab', at: 17700 },
  { name: 'fill', at: 18700 },
  { name: 'begin', at: 20700 },
];

type IntroTeaserProps = {
  onBegin: () => void;
  /** The mixed intro: slower, and it ends on Kopi by the ask box. */
  mixed?: boolean;
  /** Start at the end: the intro before it was skipped. */
  skipped?: boolean;
};

const LINE_ONE = ['What', 'if'];
const LINE_TWO = ['was', 'just', 'a'];
const INTRODUCING = [...'INTRODUCING'];

/** Each headpiece gets a flash on its own colour. */
const CUT_COLOURS: Record<string, string> = {
  tomato: '#ff5a4a',
  tangerine: '#ffa52e',
  squid: '#ff9c9c',
  octopus: '#a487ff',
  bunny: '#ffc6dd',
  alpaca: '#f1e2bf',
};

/** The cards that float in round the ask, and where from. */
const ASK_CARDS = [
  { role: INTRO_ROLES[0], x: 170, y: 250, r: -8 },
  { role: INTRO_ROLES[1], x: 1080, y: 236, r: 7 },
  { role: INTRO_ROLES[3], x: 190, y: 600, r: 6 },
  { role: INTRO_ROLES[5], x: 1060, y: 610, r: -5 },
];

function word(index: number): React.CSSProperties {
  return { '--i': index } as React.CSSProperties;
}

/**
 * Variation B, a 14-second teaser. "What if job hunting / was just a
 * swipe?" writes itself in line by line (a sticker each, and a cursor
 * swiping "swipe?"), "Introducing" streaks past and its letters
 * swirl into Kopi, her logo locks up and flashes through every headpiece,
 * then cards fly into an ask box and hello follows. Clicking skips.
 */
export function IntroTeaser({ onBegin, mixed, skipped }: IntroTeaserProps) {
  const { scene, className, skip } = useScenes(
    mixed ? MIXED_SCENES : SCENES,
    skipped,
  );
  const ends = scene === 'begin';
  const middle = (INTRODUCING.length - 1) / 2;

  return (
    <div
      className={`taste-intro taste-intro-teaser ${mixed ? 'b-mixed' : ''} ${className}`}
      data-scene={scene}
      onClick={skip}
    >
      <div className="b-paper" aria-hidden="true" />
      <div className="b-aurora" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>

      <p className="b-line b-line-one" aria-hidden="true">
        {LINE_ONE.map((text, index) => (
          <span key={text} className="b-word" style={word(index)}>
            {text}
          </span>
        ))}
        <span className="b-word" style={word(LINE_ONE.length)}>
          <span className="taste-intro-sticker-blue">job hunting</span>
        </span>
      </p>
      <p className="b-line b-line-two" aria-hidden="true">
        {LINE_TWO.map((text, index) => (
          <span key={text} className="b-word" style={word(index)}>
            {text}
          </span>
        ))}
        <span className="b-word b-swipe" style={word(LINE_TWO.length)}>
          <span className="taste-intro-sticker-pink">
            <MousePointer2 />
            swipe?
          </span>
        </span>
      </p>
      <span className="b-heart" aria-hidden="true">
        💚
      </span>

      <p className="b-big" aria-hidden="true">
        INTRODUCING
      </p>
      <p className="b-introducing" aria-hidden="true">
        {INTRODUCING.map((letter, index) => (
          <span
            key={index}
            style={
              {
                '--i': index,
                '--dx': `${(middle - index) * 58}px`,
                '--edge': Math.abs(middle - index),
                '--spin': index % 2 ? '1' : '-1',
              } as React.CSSProperties
            }
          >
            {letter}
          </span>
        ))}
      </p>

      <div className="b-kopi" aria-hidden="true">
        <img src={dance} alt="" />
      </div>
      <div className="b-logo" aria-hidden="true">
        <Companion hood={DEFAULT_HOOD} framing="head" still />
      </div>
      <p className="b-wordmark" aria-hidden="true">
        <img src={wordmark} alt="" />
        <span className="taste-intro-tag">Your career sidekick</span>
      </p>

      {HOODS.map((hood, index) => (
        <div
          key={hood.id}
          className="b-cut"
          aria-hidden="true"
          style={
            {
              '--i': index,
              background: CUT_COLOURS[hood.id],
            } as React.CSSProperties
          }
        >
          <Companion hood={hood.id} framing="head" still />
        </div>
      ))}

      <div className="b-ask taste-intro-bubble" aria-hidden="true">
        <p className="b-ask-label">Tell Kopi what you’re after</p>
        <p className="b-ask-text">
          <span className="b-ask-typed">
            Design roles in London, grad level
          </span>
        </p>
        <p className="b-ask-found taste-intro-match">
          <Sparkle /> 8 roles that suit you
        </p>
        <div className="b-ask-bar">
          <Plus />
          <span className="taste-intro-sticker-pink b-ask-chip">
            <MousePointer2 />
            Product designer
          </span>
          <span className="taste-mini-where">London</span>
          <span className="taste-mini-kind">Grad</span>
          <Mic />
        </div>
      </div>
      {ASK_CARDS.map((card, index) => (
        <div
          key={card.role.title}
          className={index === 0 ? 'b-card b-card-grabbed' : 'b-card'}
          aria-hidden="true"
          style={
            {
              '--i': index,
              '--x': `${card.x}px`,
              '--y': `${card.y}px`,
              '--r': `${card.r}deg`,
              '--from-x': `${624 + (card.x - 624) * 2.4}px`,
              '--from-y': `${383 + (card.y - 383) * 2.4}px`,
              '--slot-x': `${396 + index * 108}px`,
            } as React.CSSProperties
          }
        >
          <MiniRole role={card.role} />
        </div>
      ))}
      <Pointer className="b-hand" aria-hidden="true" />

      {ends && mixed && <KopiEnding onBegin={onBegin} />}
      {ends && !mixed && (
        <div className="taste-intro-hello">
          <Hello onBegin={onBegin} />
        </div>
      )}
    </div>
  );
}

/**
 * The mixed intro's last screen: the ask box keeps its roles, Kopi pops
 * up beside it, and the button to start sits underneath.
 */
function KopiEnding({ onBegin }: { onBegin: () => void }) {
  return (
    <div className="b-end">
      <div className="b-end-kopi" aria-hidden="true">
        <img src={dance} alt="" />
      </div>
      <div className="b-end-go">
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
    </div>
  );
}
