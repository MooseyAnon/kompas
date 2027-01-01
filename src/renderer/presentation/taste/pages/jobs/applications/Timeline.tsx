import React, { useLayoutEffect, useRef, useState } from 'react';
import { Companion } from '../../../companion/Companion';
import { readHood } from '../../../companion/hoods';
import type { StepAction, TimelineStep } from './applicationView';

/** The words on each action's button. */
export const ACTION_LABEL: Record<StepAction, (company: string) => string> = {
  downloadCv: () => 'Download CV',
  applyOnSite: (company) => `Apply on ${company} ↗`,
  trackAutomatically: () => 'Track automatically',
  heardBack: () => 'I’ve heard back',
  openEmail: () => 'Open the email',
  draftReply: () => 'Draft a reply with Kompas',
  practiseInterview: () => 'Practise a mock interview',
  addToCalendar: () => 'Add to calendar',
  talkItThrough: () => 'Talk it through with Kompas',
  askForFeedback: () => 'Ask for feedback',
  seeSimilarRoles: () => 'See similar roles',
};

/** How long Kopi takes to walk from one step to another. */
const WALK_MS = 900;

/**
 * Where Kopi stands: on the current step. She walks there along the line
 * when the status moves; when the steps only shift (the CV loading, the
 * window resizing) she's simply put back on her step.
 */
function useKopiSpot(
  list: React.RefObject<HTMLOListElement | null>,
  layout: string,
  status: string,
) {
  const [top, setTop] = useState<number | null>(null);
  const [walking, setWalking] = useState(false);
  const lastStatus = useRef<string | null>(null);

  const measure = () => {
    const current = list.current?.querySelector<HTMLElement>(
      '[aria-current="step"]',
    );
    if (current) setTop(current.offsetTop);
  };

  useLayoutEffect(() => {
    measure();
    const moved = lastStatus.current !== null && lastStatus.current !== status;
    lastStatus.current = status;
    if (!moved) return;

    setWalking(true);
    const timer = window.setTimeout(() => setWalking(false), WALK_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, status]);

  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;

    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { top, walking };
}

/**
 * The application's steps in the pixel style: square nodes with a hard
 * shadow, joined by a dotted line in each step's colour. Kopi stands on
 * the current step, which carries its buttons; one with no way to do it
 * yet isn't shown.
 */
export function Timeline({
  steps,
  company,
  available,
  busy,
  onAction,
}: {
  steps: TimelineStep[];
  company: string;
  /** The actions that can be done here. */
  available: (action: StepAction) => boolean;
  busy: boolean;
  onAction: (action: StepAction) => void;
}) {
  const list = useRef<HTMLOListElement>(null);
  // Which steps are shown and which is current: a change moves her.
  const layout = steps.map((step) => `${step.key}:${step.state}`).join(',');
  const current = steps.find((step) => step.state === 'current');
  const kopi = useKopiSpot(list, layout, current?.status ?? '');

  return (
    <section className="taste-timeline" aria-label="Timeline">
      <h3>TIMELINE</h3>
      <div className="taste-timeline-track">
        {kopi.top !== null && (
          <span
            className="taste-timeline-kopi"
            data-walking={kopi.walking || undefined}
            style={{ translate: `0 ${kopi.top}px` }}
            aria-hidden="true"
          >
            <Companion
              hood={readHood()}
              segment={kopi.walking ? 'walk' : 'idle'}
              still={!kopi.walking}
              label=""
            />
          </span>
        )}
        <ol ref={list}>
          {steps.map((step) => (
            <li
              key={step.key}
              data-status={step.status}
              data-state={step.state}
              aria-current={step.state === 'current' ? 'step' : undefined}
            >
              <span className="taste-timeline-rail" aria-hidden="true">
                <span className="taste-timeline-node">
                  {step.state === 'done'
                    ? '✓'
                    : step.state === 'current'
                      ? '!'
                      : ''}
                </span>
              </span>

              <div className="taste-timeline-body">
                {step.label && (
                  <p className="taste-timeline-label">{step.label}</p>
                )}
                <p className="taste-timeline-title">
                  {step.title}
                  {step.fromEmail && (
                    <span className="taste-timeline-email">FROM EMAIL</span>
                  )}
                </p>
                {step.detail && (
                  <p className="taste-timeline-detail">{step.detail}</p>
                )}

                <StepButtons
                  actions={step.actions.filter(available)}
                  company={company}
                  busy={busy}
                  onAction={onAction}
                />
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function StepButtons({
  actions,
  company,
  busy,
  onAction,
}: {
  actions: StepAction[];
  company: string;
  busy: boolean;
  onAction: (action: StepAction) => void;
}) {
  if (actions.length === 0) return null;

  return (
    <div className="taste-timeline-actions">
      {actions.map((action, index) => (
        <button
          key={action}
          type="button"
          data-main={(index === 0 && actions.length > 1) || undefined}
          disabled={busy}
          onClick={() => onAction(action)}
        >
          {ACTION_LABEL[action](company)}
        </button>
      ))}
    </div>
  );
}
