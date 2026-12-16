import React, { useEffect, useRef, useState } from 'react';
import type {
  OpportunityDetail,
  OpportunitySummary,
} from '../../../../shared/contracts/job-discovery';
import bookmarkFilled from '../assets/bookmark-filled.svg';
import bookmark from '../assets/bookmark.svg';
import highlighter from '../assets/highlighter.png';
import laptop from '../assets/laptop.png';
import sparkle from '../assets/sparkle.svg';
import { Float } from '../Float';
import { Stage } from '../Stage';
import { FullRole } from './FullRole';
import { RoleCardView } from './RoleCardView';
import { SwipeHint, markSwipeHintSeen, swipeHintSeen } from './SwipeHint';
import { roleCardOf } from './roleCard';
import type { Decision } from './useDiscoveryDeck';

/** How far a card must be dragged before letting go counts as a swipe. */
const SWIPE_DISTANCE = 160;
/** How long the card takes to fly off before the next one arrives. */
const FLY_OFF_MS = 320;

/** Cards waiting behind the current one: each a step right and down. */
const MAX_WAITING = 8;
/** How far right the whole stack reaches, in design pixels. */
const WAITING_SPREAD = 520;
const WAITING_DROP = 12;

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

function useSwipe(onSwipe: (decision: Decision) => void, disabled: boolean) {
  const [offset, setOffset] = useState(0);
  const [leaving, setLeaving] = useState<Decision | null>(null);
  const start = useRef<number | null>(null);

  const fling = (decision: Decision) => {
    setLeaving(decision);
    window.setTimeout(() => {
      onSwipe(decision);
      setLeaving(null);
      setOffset(0);
    }, FLY_OFF_MS);
  };

  const handlers = {
    onPointerDown: (event: React.PointerEvent) => {
      const target = event.target as HTMLElement;
      const onTextOrButton = target.closest('button, p, li, h3, .taste-tag');
      if (disabled || onTextOrButton) return;
      start.current = event.clientX;
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: React.PointerEvent) => {
      if (start.current === null) return;
      setOffset(event.clientX - start.current);
    },
    onPointerUp: () => {
      if (start.current === null) return;
      start.current = null;

      if (offset > SWIPE_DISTANCE) fling('saved');
      else if (offset < -SWIPE_DISTANCE) fling('dismissed');
      else setOffset(0);
    },
  };

  return { offset, leaving, fling, handlers };
}

/**
 * One role at a time. Drag the card (or use the arrow keys) right to save
 * it, left to pass; the bookmark saves it too.
 */
export function RoleDeck({
  current,
  detail,
  remaining,
  failure,
  saved,
  busy,
  notice,
  onDecide,
  onToggleSaved,
  onGenerateCv,
  onRetry,
  onSkip,
}: {
  current: OpportunitySummary;
  detail: OpportunityDetail | null;
  remaining: number;
  failure: string | null;
  saved: boolean;
  busy: boolean;
  notice: string | null;
  onDecide: (decision: Decision) => void;
  onToggleSaved: () => void;
  onGenerateCv: () => void;
  onRetry: () => void;
  onSkip: () => void;
}) {
  const [fullRole, setFullRole] = useState(false);
  const [hint, setHint] = useState(() => !swipeHintSeen());
  const dismissHint = () => {
    markSwipeHintSeen();
    setHint(false);
  };
  const swipe = useSwipe(onDecide, busy || !detail);
  const card = detail ? roleCardOf(detail) : null;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (fullRole || busy || !detail) return;
      if (hint) dismissHint();
      if (event.key === 'ArrowRight') swipe.fling('saved');
      if (event.key === 'ArrowLeft') swipe.fling('dismissed');
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullRole, busy, detail, swipe, hint]);

  // One glass card behind for each role still to come, spread to the right.
  const waitingCount = Math.min(Math.max(remaining, 1), MAX_WAITING);
  const waitingStep = Math.min(90, WAITING_SPREAD / waitingCount);

  const actionRail = (
    <div className="taste-action-rail">
      <button
        type="button"
        className="taste-generate"
        disabled={!detail}
        onClick={onGenerateCv}
      >
        <img src={sparkle} alt="" aria-hidden="true" />
        Generate CV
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
        disabled={busy || !detail}
        onClick={() => swipe.fling('dismissed')}
      >
        Pass on this role
      </button>
    </div>
  );

  const drift = swipe.leaving
    ? swipe.leaving === 'saved'
      ? 1400
      : -1400
    : swipe.offset;
  const cardStyle = {
    transform: `translateX(${drift}px) rotate(${-1.16 + drift / 60}deg)`,
    transition:
      swipe.offset && !swipe.leaving ? 'none' : `transform ${FLY_OFF_MS}ms`,
  };

  return (
    <Stage label="Job discovery" docked={actionRail}>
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
      </header>

      <div className="taste-content">
        {Array.from(
          { length: waitingCount },
          (_, index) => waitingCount - index,
        ).map((depth) => (
          <div
            key={depth}
            className="taste-waiting-card"
            aria-hidden="true"
            style={{
              translate: `${depth * waitingStep}px ${depth * WAITING_DROP}px`,
              opacity: 1 - (depth / (waitingCount + 1)) * 0.6,
            }}
          />
        ))}

        <div
          className="taste-card-slot"
          style={cardStyle}
          data-testid="taste-role-card"
          {...swipe.handlers}
        >
          {card ? (
            <RoleCardView card={card} onViewFull={() => setFullRole(true)} />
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

      {hint && card && <SwipeHint onDismiss={dismissHint} />}

      {fullRole && detail && (
        <FullRole role={detail} onClose={() => setFullRole(false)} />
      )}
    </Stage>
  );
}
