import { FileText } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import type {
  OpportunityDetail,
  OpportunitySummary,
} from '../../../../shared/contracts/job-discovery';
import bookmarkFilled from '../assets/bookmark-filled.svg';
import bookmark from '../assets/bookmark.svg';
import highlighter from '../assets/highlighter.png';
import laptop from '../assets/laptop.png';
import cardFan from '../assets/card-fan.png';
import revealPanel from '../assets/reveal-panel.png';
import { Float } from '../Float';
import { Stage } from '../Stage';
import { DeckCorner } from './DeckCorner';
import { SkillChat } from '../skills/SkillChat';
import { addToPool } from '../skills/skillTalk';
import { FullRole } from './FullRole';
import { RoleCardView } from './RoleCardView';
import { SwipeHint, markSwipeHintSeen, swipeHintSeen } from './SwipeHint';
import { roleCardOf } from './roleCard';
/** Swiping moves through the deck: on to the next role, or back. */
export type Direction = 'next' | 'back';

/** How far (in design pixels) a card must be dragged to count as a swipe. */
const SWIPE_DISTANCE = 70;
/** A quick flick counts too: pixels per millisecond, past a short drag. */
const FLICK_SPEED = 0.45;
const FLICK_DISTANCE = 24;
/** Movement before a press on the card becomes a drag (not a click). */
const DRAG_SLOP = 6;
/** How long the card takes to fly off before the next one arrives. */
const FLY_OFF_MS = 320;
/** Going back, the card slides right onto the stack behind. */
const BACK_DISTANCE = 140;
/** A passed card only slides out left, then tucks in behind. */
const TUCK_DISTANCE = 520;
/** How long "Generating" shows before the card is filed away. */
const GENERATING_MS = 2200;
/** How long the card takes to shrink into the folder. */
const FILING_MS = 800;

/** Passed cards peek out on the left, a step further each. */
const MAX_PASSED = 6;
const PASSED_STEP = 42;

/** Cards waiting behind the current one: each a step right and down. */
const MAX_WAITING = 8;
/** How far right the whole stack reaches, in design pixels. */
const WAITING_SPREAD = 520;
const WAITING_DROP = 12;
/** Each card further back tilts a little more, fanning out. */
const WAITING_TILT = 1.6;

/** Two stars that twinkle in turn while a CV is generating. */
function Sparkles() {
  return (
    <svg className="taste-sparkles" viewBox="0 0 32 32" aria-hidden="true">
      <path
        className="taste-sparkle-big"
        d="M13 3c.8 5.6 3.4 8.2 9 9-5.6.8-8.2 3.4-9 9-.8-5.6-3.4-8.2-9-9 5.6-.8 8.2-3.4 9-9z"
      />
      <path
        className="taste-sparkle-small"
        d="M24 18c.4 2.8 1.7 4.1 4.5 4.5-2.8.4-4.1 1.7-4.5 4.5-.4-2.8-1.7-4.1-4.5-4.5 2.8-.4 4.1-1.7 4.5-4.5z"
      />
    </svg>
  );
}

function CompanyMark({ name }: { name: string | null }) {
  const initial = name?.trim().charAt(0).toUpperCase() || '•';

  return (
    <div className="taste-company">
      <span className="taste-company-mark" aria-hidden="true">
        {initial}
      </span>
      {name && <span className="taste-company-name">{name}</span>}
    </div>
  );
}

/** The card at rest, leaning slightly, with `drift` px of drag. */
const restingTransform = (drift: number) =>
  `translateX(${drift}px) rotate(${-1.16 + drift / 60}deg)`;
const SETTLE = `transform ${FLY_OFF_MS}ms cubic-bezier(0.45, 0, 0.3, 1), opacity ${FLY_OFF_MS}ms ease-in`;

/**
 * Dragging moves the card directly (once a frame), without re-rendering
 * the deck: only letting go updates React.
 */
function useSwipe(
  card: React.RefObject<HTMLDivElement | null>,
  stamp: React.RefObject<HTMLSpanElement | null>,
  onSwipe: (direction: Direction) => void,
  disabled: boolean,
  canGoBack: boolean,
) {
  const [leaving, setLeaving] = useState<Direction | null>(null);
  // Where the press began, the stage's scale, the drag so far, and the
  // last move (for speed).
  const press = useRef<{
    x: number;
    y: number;
    scale: number;
    dragging: boolean;
    offset: number;
    lastX: number;
    lastAt: number;
    speed: number;
  } | null>(null);
  const frame = useRef(0);

  const paint = (offset: number) => {
    const element = card.current;
    if (!element) return;
    element.style.transition = 'none';
    element.style.transform = restingTransform(offset);
    // While dragging, a stamp says what letting go will do.
    const pull = Math.max(
      -1,
      Math.min(canGoBack ? 1 : 0, offset / SWIPE_DISTANCE),
    );
    const label = stamp.current;
    if (label) {
      label.style.opacity = String(Math.abs(pull));
      label.dataset.kind = pull > 0 ? 'back' : 'next';
      label.textContent = pull > 0 ? '↩ BACK' : 'NEXT →';
    }
  };

  const settle = () => {
    window.cancelAnimationFrame(frame.current);
    const element = card.current;
    if (element) {
      element.style.transition = SETTLE;
      element.style.transform = restingTransform(0);
    }
    if (stamp.current) stamp.current.style.opacity = '0';
  };

  useEffect(() => () => window.cancelAnimationFrame(frame.current), []);

  const flying = useRef(false);
  const fling = (direction: Direction) => {
    if (flying.current) return;
    window.cancelAnimationFrame(frame.current);
    if (direction === 'back' && !canGoBack) {
      settle();
      return;
    }
    if (stamp.current) {
      stamp.current.style.opacity = '1';
      stamp.current.dataset.kind = direction === 'back' ? 'back' : 'next';
      stamp.current.textContent = direction === 'back' ? '↩ BACK' : 'NEXT →';
    }
    // React takes the card from here (the fly-off transform).
    if (card.current) card.current.style.transition = SETTLE;
    flying.current = true;
    setLeaving(direction);
    window.setTimeout(() => {
      flying.current = false;
      onSwipe(direction);
      setLeaving(null);
      if (stamp.current) stamp.current.style.opacity = '0';
    }, FLY_OFF_MS);
  };

  const handlers = {
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      const target = event.target as HTMLElement;
      if (disabled || target.closest('button, a, input')) return;
      const box = event.currentTarget.getBoundingClientRect();
      press.current = {
        x: event.clientX,
        y: event.clientY,
        scale: box.width / (event.currentTarget.offsetWidth || box.width) || 1,
        dragging: false,
        offset: 0,
        lastX: event.clientX,
        lastAt: event.timeStamp,
        speed: 0,
      };
    },
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
      const now = press.current;
      if (!now) return;
      // The button came up without a pointerup reaching us.
      if (event.buttons === 0) {
        end();
        return;
      }
      const dx = event.clientX - now.x;
      const dy = event.clientY - now.y;

      // Only a sideways movement drags the card; up and down scrolls it.
      if (!now.dragging) {
        if (Math.abs(dy) > DRAG_SLOP && Math.abs(dy) > Math.abs(dx)) {
          press.current = null;
          return;
        }
        if (Math.abs(dx) < DRAG_SLOP) return;
        now.dragging = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        window.getSelection()?.removeAllRanges();
      }

      const elapsed = event.timeStamp - now.lastAt;
      if (elapsed > 0) now.speed = (event.clientX - now.lastX) / elapsed;
      now.lastX = event.clientX;
      now.lastAt = event.timeStamp;
      now.offset = dx / now.scale;
      window.cancelAnimationFrame(frame.current);
      frame.current = window.requestAnimationFrame(() => paint(now.offset));
    },
    onPointerUp: () => end(),
    // Letting go outside the window, or losing the pointer, still lets go.
    onLostPointerCapture: () => end(),
    onPointerCancel: () => {
      press.current = null;
      settle();
    },
  };

  function end() {
    const now = press.current;
    press.current = null;
    if (!now?.dragging) return;

    const { offset } = now;
    const flicked =
      Math.abs(now.speed) > FLICK_SPEED &&
      Math.abs(offset) > FLICK_DISTANCE &&
      Math.sign(now.speed) === Math.sign(offset);
    if (offset < -SWIPE_DISTANCE || (flicked && offset < 0)) fling('next');
    else if (offset > SWIPE_DISTANCE || (flicked && offset > 0)) fling('back');
    else settle();
  }

  return { leaving, fling, handlers };
}

/**
 * One role at a time, like flicking through a pile: drag the card left
 * (or press →) for the next role, which passes on this one unless it's
 * bookmarked; drag right (or press ←) to bring the last one back.
 */
export function RoleDeck({
  current,
  detail,
  remaining,
  failure,
  saved,
  busy,
  notice,
  onSwipe,
  onSkillLearned,
  canGoBack,
  arrival = 'front',
  onToggleSaved,
  onGenerateCv,
  filedCount,
  cvWriting = false,
  onOpenFolder,
  quietChat = false,
  aside,
  onRetry,
  onSkip,
  doneCount,
  revealing = false,
  onOpenSearch,
  overlay,
}: {
  current: OpportunitySummary;
  detail: OpportunityDetail | null;
  remaining: number;
  failure: string | null;
  saved: boolean;
  busy: boolean;
  notice: string | null;
  /** Next passes on the role (unless it's saved); back brings the last one
   *  back off the pile. */
  onSwipe: (direction: Direction) => void;
  /** You told the companion about a skill: re-score (and re-tailor). */
  onSkillLearned: () => void;
  canGoBack: boolean;
  /** Came back off the pile on the left, rather than up from the stack. */
  arrival?: 'front' | 'back';
  onToggleSaved: () => void;
  onGenerateCv: () => void;
  filedCount: number;
  /** A tailored CV is being written in the background. */
  cvWriting?: boolean;
  onOpenFolder?: () => void;
  /** Another chat (about a role just filed) is in progress. */
  quietChat?: boolean;
  /** Shown over the stage without pausing swipes (a follow-up chat). */
  aside?: React.ReactNode;
  onRetry: () => void;
  onSkip: () => void;
  /** Roles already swiped this deck (passed or saved): the pile on the left. */
  doneCount: number;
  /** Arriving from "Click to reveal": the cover card swipes away first. */
  revealing?: boolean;
  /** Opens the search window; while it's open (`overlay`), keys are its. */
  onOpenSearch: () => void;
  overlay?: React.ReactNode;
}) {
  const [fullRole, setFullRole] = useState(false);
  const [hint, setHint] = useState(() => !swipeHintSeen());
  const dismissHint = () => {
    markSwipeHintSeen();
    setHint(false);
  };
  const [cv, setCv] = useState<'idle' | 'generating' | 'filing'>('idle');
  const slot = useRef<HTMLDivElement>(null);
  const stamp = useRef<HTMLSpanElement>(null);
  // Swiping works as soon as the card shows, even before its details load.
  const swipe = useSwipe(slot, stamp, onSwipe, cv !== 'idle', canGoBack);
  const folderImage = useRef<HTMLImageElement>(null);
  const [genie, setGenie] = useState<React.CSSProperties>({});

  // Where the folder sits relative to the card, in the card's own units.
  const measureGenie = () => {
    const card = slot.current;
    const target = folderImage.current;
    if (!card || !target || !card.offsetWidth) return;

    const from = card.getBoundingClientRect();
    const to = target.getBoundingClientRect();
    const ratio = from.width / card.offsetWidth || 1;
    const x = (to.left + to.width / 2 - (from.left + from.width * 0.3)) / ratio;
    const y = (to.top + to.height / 2 - from.bottom) / ratio;

    setGenie({
      '--genie-x': `${x}px`,
      '--genie-y': `${y}px`,
    } as React.CSSProperties);
  };

  // "Generating", then the card pours into the folder bottom left.
  const generateCv = () => {
    if (cv !== 'idle') return;
    if (hint) dismissHint();

    setCv('generating');
    window.setTimeout(() => {
      measureGenie();
      setCv('filing');
    }, GENERATING_MS);
    window.setTimeout(onGenerateCv, GENERATING_MS + FILING_MS);
  };
  // Skills the role asks for that you don't have yet, most important
  // first; each one you tell the companion about nudges the match up.
  const match = detail?.match ?? null;
  const missing =
    match?.status === 'scored' && (match.coverage ?? 1) < 1
      ? match.unmatched
      : [];
  useEffect(() => {
    if (missing.length) addToPool(missing);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail]);
  const card = detail ? roleCardOf(detail) : null;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (overlay || fullRole || cv !== 'idle') return;
      // Typing an answer to the companion isn't swiping.
      if (
        event.target instanceof HTMLElement &&
        event.target.closest('input, textarea')
      )
        return;
      if (hint) dismissHint();
      if (event.key === 'ArrowRight') swipe.fling('next');
      if (event.key === 'ArrowLeft') swipe.fling('back');
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlay, fullRole, swipe, hint, cv]);

  // One glass card behind for each role still to come, spread to the right.
  // The roles still to come, plus the card that always ends the pile
  // ("All caught up", or new roles to reveal).
  const waitingCount = Math.min(remaining + 1, MAX_WAITING);
  const waitingStep = Math.min(90, WAITING_SPREAD / Math.max(waitingCount, 1));

  const actionRail = (
    <div className="taste-action-rail">
      <button
        type="button"
        className="taste-view-role"
        aria-label="View the full role"
        title="View the full role"
        disabled={!detail}
        onClick={() => setFullRole(true)}
      >
        <FileText aria-hidden="true" />
      </button>
      <button
        type="button"
        className="taste-generate"
        data-state={cv}
        disabled={!detail || cv !== 'idle'}
        onClick={generateCv}
      >
        <Sparkles />
        {cv === 'idle' ? 'Generate CV' : 'Generating…'}
      </button>
      <button
        type="button"
        className="taste-save"
        aria-label={saved ? 'Saved to your roles' : 'Save this role'}
        aria-pressed={saved}
        disabled={busy || !detail}
        onClick={onToggleSaved}
      >
        <img
          src={saved ? bookmarkFilled : bookmark}
          alt=""
          aria-hidden="true"
        />
      </button>
      <button
        type="button"
        className="taste-visually-hidden"
        onClick={() => swipe.fling('next')}
      >
        Next role
      </button>
    </div>
  );

  // Next: the card swings left onto the pile. Back: it slides right, back
  // onto the stack, for the last one to come off the pile.
  const drift = swipe.leaving
    ? swipe.leaving === 'back'
      ? BACK_DISTANCE
      : -TUCK_DISTANCE
    : 0;
  const passedShown = Math.min(doneCount, MAX_PASSED);
  // Passing swings the card out to the left and shrinks it, ready to tuck
  // in behind; saving flings it off to the right.
  const tucking = swipe.leaving === 'next';
  const returning = swipe.leaving === 'back';
  const cardStyle = {
    ...genie,
    transform: tucking
      ? `translateX(${drift}px) rotate(-10deg) scale(0.92)`
      : returning
        ? `translate(${drift}px, 28px) rotate(3deg) scale(0.94)`
        : restingTransform(drift),
    opacity: returning ? 0 : 1,
    transition: SETTLE,
  };

  return (
    <Stage
      label="Job discovery"
      docked={actionRail}
      corner={
        <DeckCorner
          filedCount={filedCount}
          filing={cv === 'filing'}
          showFolder={cv !== 'idle'}
          writing={cvWriting}
          onOpenFolder={onOpenFolder}
          folderRef={folderImage}
          onOpenSearch={onOpenSearch}
        />
      }
    >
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
        delay={1.5}
      />

      <header className="taste-role-header">
        <CompanyMark name={current.company} />
        <h1 className="taste-role-title">{current.title}</h1>
        <p className="taste-swipe-how">
          <span>
            <kbd aria-hidden="true">←</kbd> Swipe left for the next role
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Swipe right to go back <kbd aria-hidden="true">→</kbd>
          </span>
          {hint && card && (
            <button type="button" onClick={dismissHint}>
              Got it
            </button>
          )}
        </p>
      </header>

      <div className="taste-content" data-revealing={revealing || undefined}>
        {revealing && (
          <div className="taste-cover" aria-hidden="true">
            <img className="taste-reveal-panel" src={revealPanel} alt="" />
            <img className="taste-reveal-fan" src={cardFan} alt="" />
            <span>Click to reveal</span>
          </div>
        )}
        {Array.from(
          { length: waitingCount },
          (_, index) => waitingCount - index,
        ).map((depth) => (
          <div
            key={depth}
            className="taste-waiting-card"
            aria-hidden="true"
            style={{
              animationDelay: revealing
                ? `${0.08 * (waitingCount - depth)}s`
                : undefined,
              translate: `${depth * waitingStep}px ${depth * WAITING_DROP}px`,
              rotate: `${-1.16 + depth * WAITING_TILT}deg`,
              opacity: 1 - (depth / (waitingCount + 1)) * 0.6,
            }}
          />
        ))}

        {Array.from(
          { length: passedShown },
          (_, index) => passedShown - index,
        ).map((depth) => (
          <div
            key={doneCount - depth}
            className="taste-waiting-card taste-passed-card"
            aria-hidden="true"
            style={{
              translate: `${-depth * PASSED_STEP}px ${depth * WAITING_DROP}px`,
              rotate: `${-1.16 - depth * WAITING_TILT}deg`,
              opacity: 1 - (depth / (passedShown + 1)) * 0.6,
            }}
          />
        ))}

        <div
          ref={slot}
          className="taste-card-slot"
          data-demo={hint && card ? 'swipe' : undefined}
          data-arrival={arrival}
          data-cv={cv}
          style={cardStyle}
          data-testid="taste-role-card"
          {...swipe.handlers}
        >
          <span
            ref={stamp}
            className="taste-swipe-stamp"
            data-kind="next"
            aria-hidden="true"
            style={{ opacity: 0 }}
          />
          {card ? (
            <RoleCardView card={card} />
          ) : failure ? (
            <div className="taste-role-card taste-role-loading" role="alert">
              <div className="taste-role-glass" aria-hidden="true" />
              <p>This role couldn’t be opened.</p>
              <small>{failure}</small>
              <div className="taste-role-loading-actions">
                <button type="button" onClick={onRetry}>
                  Try again
                </button>
                <button type="button" onClick={onSkip}>
                  Skip it
                </button>
              </div>
            </div>
          ) : (
            <div className="taste-role-card taste-role-loading" role="status">
              <div className="taste-role-glass" aria-hidden="true" />
              <p>Reading this role…</p>
            </div>
          )}
        </div>
      </div>

      {notice && (
        <p className="taste-notice" role="alert">
          {notice}
        </p>
      )}

      {hint && card && <SwipeHint />}

      {fullRole && detail && (
        <FullRole role={detail} onClose={() => setFullRole(false)} />
      )}
      {missing.length > 0 && !overlay && !fullRole && !quietChat && (
        <SkillChat
          skills={missing}
          roleTitle={detail?.title ?? null}
          onLearned={() => onSkillLearned()}
        />
      )}
      {aside}
      {overlay}
    </Stage>
  );
}
