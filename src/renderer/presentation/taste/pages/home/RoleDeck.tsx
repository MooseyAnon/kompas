import { FileText } from 'lucide-react';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  OpportunityDetail,
  OpportunitySummary,
} from '../../../../../shared/contracts/job-discovery';
import bookmarkFilled from '../../assets/bookmark-filled.svg';
import bookmark from '../../assets/bookmark.svg';
import highlighter from '../../assets/highlighter.png';
import laptop from '../../assets/laptop.png';
import cardFan from '../../assets/card-fan.png';
import revealPanel from '../../assets/reveal-panel.png';
import { Float } from '../../Float';
import { useKopi } from '../../kopi/GlobalKopi';
import { addToPool } from '../../skills/skillTalk';
import { Stage } from '../../Stage';
import { DeckCorner } from './DeckCorner';
import { FullRole } from './FullRole';
import { RoleCardView } from './RoleCardView';
import { SwipeHint, markSwipeHintSeen, swipeHintSeen } from './SwipeHint';
import { companyName, roleCardOf } from './roleCard';
/** Swiping moves through the deck: on to the next role, or back. */
export type Direction = 'next' | 'back';

/** How far (in design pixels) a card must be dragged to count as a swipe. */
const SWIPE_DISTANCE = 70;
/** A quick flick counts too: pixels per millisecond, past a short drag. */
const FLICK_SPEED = 0.45;
const FLICK_DISTANCE = 24;
/** Movement before a press on the card becomes a drag (not a click). */
const DRAG_SLOP = 6;
/** How long the row takes to slide one card along. */
const FLY_OFF_MS = 460;
/** How long "Generating" shows before the card is filed away. */
const GENERATING_MS = 2200;
/** How long the card takes to shrink into the folder. */
const FILING_MS = 800;
/** After that, how long the role has to leave the row. */
const FILED_GRACE_MS = 4000;

/**
 * The deck is a cover flow: the current card flat in the middle, the
 * roles either side turned away in perspective. One step along the row
 * is FLOW_STEP design pixels, so a dragged card follows the pointer.
 */
const FLOW_STEP = 900;
/** Cards beyond the first neighbour bunch up, this much apart. */
const FLOW_FAR_STEP = 380;
const FLOW_ANGLE = 62;
const FLOW_DEPTH = 640;
const FLOW_FAR_DEPTH = 180;
/** Roles shown either side of the current one. */
const FLOW_SIDE = 2;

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

/** Where a card sits at `place` steps from the middle (fractions too). */
function coverflow(place: number) {
  const reach = Math.min(Math.abs(place), FLOW_SIDE + 1);
  const side = Math.sign(place);
  const near = Math.min(reach, 1);
  const far = Math.max(reach - 1, 0);
  const x = side * (near * FLOW_STEP + far * FLOW_FAR_STEP);
  const z = -(near * FLOW_DEPTH + far * FLOW_FAR_DEPTH);
  return {
    transform: `translate3d(${x.toFixed(1)}px, 0, ${z.toFixed(1)}px) rotateY(${(
      -side *
      near *
      FLOW_ANGLE
    ).toFixed(2)}deg)`,
    // Further cards fade back, and the ones past the row fade out.
    opacity: String(
      reach > FLOW_SIDE
        ? Math.max(0, (FLOW_SIDE + 1 - reach) * 0.55)
        : 1 - far * 0.45,
    ),
    zIndex: String(10 - Math.round(reach * 3)),
  };
}

/** The description and title swap places at this pace. */
const FADE = 'opacity 320ms ease-out';

/** Sliding along: smooth out, settling softly. */
const SETTLE = `transform ${FLY_OFF_MS}ms cubic-bezier(0.22, 1, 0.36, 1), opacity ${FLY_OFF_MS}ms ease-out`;

/**
 * Dragging moves the card directly (once a frame), without re-rendering
 * the deck: only letting go updates React.
 */
function useSwipe(
  /** Puts every card in the row at `shift` steps along (with motion). */
  layout: (shift: number, animate: boolean) => void,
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
    // The row follows the pointer; it stops short where there's nothing.
    const shift = Math.max(
      -1.15,
      Math.min(canGoBack ? 1.15 : 0.2, offset / FLOW_STEP),
    );
    layout(shift, false);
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
    layout(0, true);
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
    // The whole row slides one card along, then the deck moves on.
    layout(direction === 'next' ? -1 : 1, true);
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
 * A role either side of the current one: just the glass card, so the row
 * stays quiet; the role's words appear once it reaches the middle.
 */
function Peek() {
  return (
    <div className="taste-role-card taste-peek" aria-hidden="true">
      <div className="taste-role-glass" />
    </div>
  );
}

/**
 * The roles as a cover flow: the current one flat in the middle, the ones
 * either side turned away. Drag the row left (or press →) for the next
 * role, which passes on this one unless it's bookmarked; drag right (or
 * press ←) to bring the last one back. Each card keeps its element as it
 * slides, so the row moves smoothly from place to place.
 */
export function RoleDeck({
  current,
  previous = [],
  upcoming = [],
  detail,
  remaining,
  failure,
  saved,
  busy,
  notice,
  onSwipe,
  canGoBack,
  onToggleSaved,
  onGenerateCv,
  cvBusy = false,
  filedCount = 0,
  cvWriting = false,
  onOpenFolder,
  onRetry,
  onSkip,
  revealing = false,
  tutorial = false,
  onOpenSearch,
  overlay,
}: {
  current: OpportunitySummary;
  /** Roles before this one, oldest first (shown on the left). */
  previous?: OpportunitySummary[];
  /** Roles still to come, next first (shown on the right). */
  upcoming?: OpportunitySummary[];
  detail: OpportunityDetail | null;
  remaining: number;
  failure: string | null;
  saved: boolean;
  busy: boolean;
  notice: string | null;
  /** Next passes on the role (unless it's saved); back brings the last one
   *  back off the pile. */
  onSwipe: (direction: Direction) => void;
  canGoBack: boolean;
  onToggleSaved: () => void;
  /** Writes a CV tailored to the role; without it there's no button. */
  onGenerateCv?: () => void;
  /** Another CV is being written: Generate CV waits for it. */
  cvBusy?: boolean;
  filedCount?: number;
  /** A tailored CV is being written in the background. */
  cvWriting?: boolean;
  onOpenFolder?: () => void;
  onRetry: () => void;
  onSkip: () => void;
  /** Arriving from "Click to reveal": the cover card swipes away first. */
  revealing?: boolean;
  /** First visit after onboarding: show the swipe demo (once). */
  tutorial?: boolean;
  /** Opens the search window; while it's open (`overlay`), keys are its. */
  onOpenSearch: () => void;
  overlay?: React.ReactNode;
}) {
  const [fullRole, setFullRole] = useState(false);
  // The swipe demo: once, on the first visit after onboarding, until the
  // first swipe.
  const [hint, setHint] = useState(() => tutorial && !swipeHintSeen());
  const dismissHint = () => {
    markSwipeHintSeen();
    setHint(false);
  };
  // Generating a CV belongs to one role: when another role comes to the
  // middle it starts idle (it never inherits the filing animation).
  const [cvStep, setCvStep] = useState<{
    id: string;
    step: 'generating' | 'filing';
  } | null>(null);
  const cv =
    cvStep?.id === current.opportunityId ? cvStep.step : ('idle' as const);
  const slot = useRef<HTMLDivElement>(null);
  const stamp = useRef<HTMLSpanElement>(null);

  // The row: every card shown, by its place from the middle.
  const row: { key: string; place: number; role: OpportunitySummary | null }[] =
    [
      ...previous.slice(-FLOW_SIDE).map((role, index, list) => ({
        key: role.opportunityId,
        place: index - list.length,
        role,
      })),
      { key: current.opportunityId, place: 0, role: current },
      ...upcoming.slice(0, FLOW_SIDE).map((role, index) => ({
        key: role.opportunityId,
        place: index + 1,
        role,
      })),
    ];
  // Near the end, the row finishes with "All caught up".
  if (remaining < FLOW_SIDE)
    row.push({ key: 'end', place: remaining + 1, role: null });
  const cards = useRef(new Map<string, HTMLDivElement>());
  const placeOf = useRef(new Map<string, number>());
  placeOf.current = new Map(row.map((item) => [item.key, item.place]));

  const layout = (shift: number, animate: boolean) => {
    for (const [key, element] of cards.current) {
      const place = placeOf.current.get(key);
      if (place === undefined) continue;
      const spot = coverflow(place + shift);
      element.style.transition = animate ? SETTLE : 'none';
      element.style.transform = spot.transform;
      element.style.opacity = spot.opacity;
      element.style.zIndex = spot.zIndex;
      // As a card slides out of the middle its description fades and its
      // title shows; a card with no description yet keeps its title.
      const body = element.querySelector<HTMLElement>(
        ':scope > .taste-flow-body',
      );
      const face = element.querySelector<HTMLElement>(
        ':scope > .taste-flow-face',
      );
      const shown = body ? Math.max(0, 1 - Math.abs(place + shift) * 2.4) : 0;
      for (const [part, opacity] of [
        [body, shown],
        [face, 1 - shown],
      ] as const) {
        if (!part) continue;
        part.style.transition = animate ? FADE : 'none';
        part.style.opacity = String(opacity);
      }
    }
  };

  // Swiping works as soon as the card shows, even before its details load.
  // The first swipe ends the demo for good.
  const swipe = useSwipe(
    layout,
    stamp,
    (direction) => {
      if (hint) dismissHint();
      onSwipe(direction);
    },
    cv !== 'idle',
    canGoBack,
  );

  // A new role in the middle: put the row back to rest (no motion; the
  // slide already happened), and start this role fresh.
  useLayoutEffect(() => {
    // The row is already in place; only the middle card's description
    // fades in over its title.
    layout(0, false);
    const middle = slot.current;
    for (const [part, opacity] of [
      ['.taste-flow-body', '0'],
      ['.taste-flow-face', '1'],
    ] as const) {
      const element = middle?.querySelector<HTMLElement>(`:scope > ${part}`);
      if (element) {
        element.style.transition = 'none';
        element.style.opacity = opacity;
      }
    }
    setFullRole(false);
    setGenie({});
    const frame = window.requestAnimationFrame(() => layout(0, true));
    return () => window.cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current.opportunityId]);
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
    if (cv !== 'idle' || cvBusy || !onGenerateCv) return;
    if (hint) dismissHint();

    const id = current.opportunityId;
    setCvStep({ id, step: 'generating' });
    window.setTimeout(() => {
      measureGenie();
      setCvStep({ id, step: 'filing' });
    }, GENERATING_MS);
    window.setTimeout(onGenerateCv, GENERATING_MS + FILING_MS);
    // The role normally leaves the row once filed; if it somehow stays,
    // it comes back rather than staying hidden in the folder.
    window.setTimeout(
      () => setCvStep((known) => (known?.id === id ? null : known)),
      GENERATING_MS + FILING_MS + FILED_GRACE_MS,
    );
  };
  // Skills the role asks for that you don't have yet, most important
  // first.
  const match = detail?.match ?? null;
  const missing =
    match?.status === 'scored' && (match.coverage ?? 1) < 1
      ? match.unmatched
      : [];
  useEffect(() => {
    if (missing.length) addToPool(missing);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail]);

  // Kopi asks about this role's gaps. She's above the page, so moving to
  // another role changes what she asks next, not what she's asking now.
  useKopi('deck', {
    page: 'home',
    topic: `role:${current.opportunityId}`,
    skills: missing,
    beside: true,
    hidden: Boolean(overlay) || fullRole,
  });

  const card = detail ? roleCardOf(detail) : null;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (overlay || fullRole || cv !== 'idle') return;
      // Typing in a field isn't swiping.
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
      {onGenerateCv && (
        <button
          type="button"
          className="taste-generate"
          data-state={cv}
          disabled={!detail || cv !== 'idle' || cvBusy}
          title={cvBusy ? 'Kompas writes one CV at a time' : undefined}
          onClick={generateCv}
        >
          <Sparkles />
          {cv !== 'idle'
            ? 'Generating…'
            : cvBusy
              ? 'Writing another CV…'
              : 'Generate CV'}
        </button>
      )}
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

      <header
        className="taste-role-header"
        key={`header-${current.opportunityId}`}
      >
        <CompanyMark name={companyName(current.company)} />
        <h1 className="taste-role-title">{current.title}</h1>
      </header>

      <div className="taste-content" data-revealing={revealing || undefined}>
        {revealing && (
          <div className="taste-cover" aria-hidden="true">
            <img className="taste-reveal-panel" src={revealPanel} alt="" />
            <img className="taste-reveal-fan" src={cardFan} alt="" />
            <span>Click to reveal</span>
          </div>
        )}
        {row.map(({ key, place }) => {
          const spot = coverflow(place);
          const style = {
            transform: spot.transform,
            opacity: Number(spot.opacity),
            zIndex: Number(spot.zIndex),
            transition: SETTLE,
          };
          const keep = (element: HTMLDivElement | null) => {
            if (element) cards.current.set(key, element);
            else cards.current.delete(key);
          };
          if (place !== 0)
            return (
              <div
                key={key}
                ref={keep}
                className="taste-flow-card"
                data-place={place}
                style={style}
              >
                <div className="taste-flow-face">
                  <Peek />
                </div>
              </div>
            );
          return (
            <div
              key={key}
              ref={(element) => {
                keep(element);
                slot.current = element;
              }}
              className="taste-flow-card taste-card-slot"
              data-demo={hint && card ? 'swipe' : undefined}
              data-cv={cv}
              style={{ ...style, ...genie }}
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
              <div className="taste-flow-face" style={{ opacity: 1 }}>
                <Peek />
              </div>
              <div className="taste-flow-body" style={{ opacity: 0 }}>
                {card ? (
                  <RoleCardView key={detail?.opportunityId} card={card} />
                ) : failure ? (
                  <div
                    className="taste-role-card taste-role-loading"
                    role="alert"
                  >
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
                  <div
                    className="taste-role-card taste-role-loading"
                    role="status"
                  >
                    <div className="taste-role-glass" aria-hidden="true" />
                    <p>Reading this role…</p>
                  </div>
                )}
              </div>
            </div>
          );
        })}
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
      {overlay}
    </Stage>
  );
}
