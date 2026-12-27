import React from 'react';
import { Companion } from '../companion/Companion';
import { readHood } from '../companion/hoods';
import type { StepAction, TimelineStep } from './applicationView';

/** The words on each action's button. */
export const ACTION_LABEL: Record<StepAction, (company: string) => string> = {
  downloadCv: () => 'Download CV',
  applyOnSite: (company) => `Apply on ${company} ↗`,
  trackAutomatically: () => 'Track automatically',
  heardBack: () => 'I’ve heard back',
  openEmail: () => 'Open the email',
  draftReply: () => 'Draft a reply with Kopi',
  practiseInterview: () => 'Practise a mock interview',
  addToCalendar: () => 'Add to calendar',
  talkItThrough: () => 'Talk it through with Kopi',
  askForFeedback: () => 'Ask for feedback',
  seeSimilarRoles: () => 'See similar roles',
};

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
  return (
    <section className="taste-timeline" aria-label="Timeline">
      <h3>TIMELINE</h3>
      <ol>
        {steps.map((step) => (
          <li
            key={step.key}
            data-status={step.status}
            data-state={step.state}
            aria-current={step.state === 'current' ? 'step' : undefined}
          >
            <span className="taste-timeline-rail" aria-hidden="true">
              {step.state === 'current' && (
                <span className="taste-timeline-kopi">
                  <Companion hood={readHood()} still label="" />
                </span>
              )}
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
