import type { TailoredCv } from '../../../../shared/contracts';
import type {
  Application,
  StageEvent,
} from '../../../../shared/contracts/applications';
import type { OpportunityDetail } from '../../../../shared/contracts/job-discovery';
import { showsRequirement } from '../../../../shared/contracts';
import { salaryTag } from '../discovery/roleCard';
import { statusOf, type TrackerStatus } from './status';

// What the application dialog shows, worked out from what Kompas stores:
// the application and its stages, the role it came from and its tailored
// CV. Nothing here is guessed: a fact the job ad doesn't give is left out.

/** One tile at the top of the dialog ("SALARY £85–95k"). */
export type Highlight = { label: string; value: string };

/** One of the job ad's asks, and whether the tailored CV shows it. */
export type Requirement = { text: string; shown: boolean };

/** What a button on the current step does. */
export type StepAction =
  | 'downloadCv'
  | 'applyOnSite'
  | 'trackAutomatically'
  | 'heardBack'
  | 'openEmail'
  | 'draftReply'
  | 'practiseInterview'
  | 'addToCalendar'
  | 'talkItThrough'
  | 'askForFeedback'
  | 'seeSimilarRoles';

/** A step on the timeline. */
export type TimelineStep = {
  key: string;
  state: 'done' | 'current' | 'next';
  status: TrackerStatus;
  /** "20 DEC", "WAITING", "3 JAN · 14:00". */
  label: string | null;
  title: string;
  detail: string | null;
  fromEmail: boolean;
  /** Main first; only the current step has any. */
  actions: StepAction[];
};

/** Who the person is, and whether Kopi is reading their inbox. */
export type ViewContext = {
  application: Application;
  stages: StageEvent[];
  role: OpportunityDetail | null;
  cv: TailoredCv | null;
  inboxWatched: boolean;
};

/** The tailored CV checks this many asks at most (see cvs/gaps.ts). */
const MAX_GAPS = 10;

const MONTHS = [
  'JAN',
  'FEB',
  'MAR',
  'APR',
  'MAY',
  'JUN',
  'JUL',
  'AUG',
  'SEP',
  'OCT',
  'NOV',
  'DEC',
];

const KIND_STATUS: Record<string, TrackerStatus> = {
  saved: 'ready',
  applied: 'applied',
  screening: 'heard',
  assessment: 'heard',
  other: 'heard',
  interview: 'interview',
  offer: 'offer',
  rejected: 'rejected',
  withdrawn: 'withdrawn',
};

/** "20 DEC", with "· 14:00" when a time of day was recorded. */
export function stepDate(iso: string): string {
  const date = new Date(iso);
  const day = `${date.getDate()} ${MONTHS[date.getMonth()]}`;
  const midnight = date.getHours() === 0 && date.getMinutes() === 0;
  if (midnight) return day;

  const time = date.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${day} · ${time}`;
}

/** "22 Dec", for the line under the title. */
export function shortDate(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;

  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/**
 * The job ad's facts, in the design's order. Level only counts when the ad
 * says it in so many words (the reader keeps the quote), and match only
 * once it was scored. The ad's closing date isn't read yet, so it's never
 * shown.
 */
export function highlightsOf(
  application: Application,
  role: OpportunityDetail | null,
): Highlight[] {
  const jd = role?.extraction?.jd ?? null;
  const coverage =
    role?.match?.status === 'scored' ? role.match.coverage : null;
  const level = jd?.seniority?.evidence.trim() ? jd.seniority.value : null;

  const candidates: [string, string | null | undefined][] = [
    ['Salary', jd?.salaryText ? salaryTag(jd.salaryText.text) : null],
    ['Location', jd?.location?.text ?? role?.location ?? application.location],
    ['Work', jd?.workArrangement?.text],
    ['Level', level],
    ['Match', coverage === null ? null : `${Math.round(coverage * 100)}%`],
  ];

  return candidates
    .filter((entry): entry is [string, string] => Boolean(entry[1]?.trim()))
    .map(([label, value]) => ({ label, value: value.trim() }));
}

/**
 * The ad's required then preferred asks, each once, ticked when the CV
 * shows it or you've since told Kopi you have it (`known`: what your CV
 * and profile say). The CV writer stops checking after ten gaps, so asks
 * after the tenth are left out rather than counted as shown.
 */
export function requirementsOf(
  role: OpportunityDetail | null,
  cv: TailoredCv | null,
  known: string | null = null,
): Requirement[] {
  const jd = role?.extraction?.jd;
  if (!jd || !cv) return [];

  const gaps = new Set(cv.missing.map((gap) => gap.trim().toLowerCase()));
  const said = known?.toLowerCase() ?? '';
  const seen = new Set<string>();
  const asks: Requirement[] = [];
  let gapsFound = 0;

  for (const field of [...jd.requiredSkills, ...jd.preferredSkills]) {
    const text = field.text.trim().replace(/\.$/, '');
    const key = field.text.trim().toLowerCase();
    if (!text || seen.has(key)) continue;
    if (gapsFound === MAX_GAPS) break;

    seen.add(key);
    const gap = gaps.has(key);
    if (gap) gapsFound += 1;
    const toldKopi = Boolean(said) && showsRequirement(said, text);
    asks.push({ text, shown: !gap || toldKopi });
  }

  return asks;
}

/** Stages that still stand: one corrected later was wrong. */
function standingStages(stages: StageEvent[]): StageEvent[] {
  const corrected = new Set(stages.map((stage) => stage.correctsEventId));
  return stages
    .filter((stage) => !corrected.has(stage.id))
    .sort((left, right) => left.occurredAt.localeCompare(right.occurredAt));
}

function statusOfStage(stage: StageEvent): TrackerStatus {
  return stage.stageKind ? KIND_STATUS[stage.stageKind] : 'applied';
}

/** A stage reached, as a done step: what happened, and how Kopi knows. */
function doneStep(
  status: TrackerStatus,
  stage: StageEvent,
  company: string,
): TimelineStep {
  const fromEmail = stage.source === 'email';
  const titles: Record<TrackerStatus, string> = {
    ready: 'Saved',
    applied: 'Applied',
    heard: 'Heard back',
    interview: 'Interview',
    offer: 'Offer',
    rejected: 'Not this time',
    withdrawn: 'Withdrew',
  };
  const details: Record<TrackerStatus, string> = {
    ready: 'Saved to apply to',
    applied: `Your CV went to ${company}`,
    heard: `${company} got back to you`,
    interview: `Interview with ${company}`,
    offer: `${company} made you an offer`,
    rejected: 'They went with someone else',
    withdrawn: 'You stepped back from this one',
  };

  return {
    key: status,
    state: 'done',
    status,
    label: stepDate(stage.occurredAt),
    title: titles[status],
    detail: fromEmail ? 'Kopi spotted it in your inbox' : details[status],
    fromEmail,
    actions: [],
  };
}

/** The grey step after the current one, where there is one. */
const NEXT: Partial<Record<TrackerStatus, [TrackerStatus, string]>> = {
  ready: ['applied', 'Hear back'],
  applied: ['heard', 'Interview'],
  heard: ['interview', 'Interview'],
  interview: ['offer', 'Offer'],
  offer: ['offer', 'Accept or decline'],
};

/** The funnel's steps after the CV, in order. */
const STEPS: TrackerStatus[] = ['applied', 'heard', 'interview', 'offer'];

/** Where each status sits along the funnel. */
const RANK: Record<TrackerStatus, number> = {
  ready: 0,
  applied: 1,
  heard: 2,
  interview: 3,
  offer: 4,
  rejected: 5,
  withdrawn: 5,
};

/**
 * The stage that dates a step: when you first applied, and the latest
 * time for the rest (an interview moved, a second reply).
 */
function stageFor(
  status: TrackerStatus,
  stages: StageEvent[],
): StageEvent | null {
  const matching = stages.filter((stage) => statusOfStage(stage) === status);
  return (status === 'applied' ? matching[0] : matching.at(-1)) ?? null;
}

/**
 * How far along the funnel the done steps go. Open applications stop at
 * their status (from an interview on, that step is the current one);
 * closed ones at the furthest stage they reached.
 */
function doneUpTo(status: TrackerStatus, stages: StageEvent[]): number {
  if (status === 'interview' || status === 'offer') return RANK[status] - 1;
  if (status !== 'rejected' && status !== 'withdrawn') return RANK[status];

  const reached = stages
    .map(statusOfStage)
    .filter((step) => RANK[step] < RANK.rejected)
    .map((step) => RANK[step]);
  return Math.max(RANK.applied, ...reached);
}

/**
 * The step Kopi stands on, with what to do about it. Before an answer it's
 * what comes next (apply, hear back, reply); from an interview on it's the
 * stage itself.
 */
function currentStep(
  context: ViewContext,
  latest: StageEvent | null,
): TimelineStep {
  const { application, inboxWatched } = context;
  const status = statusOf(application);
  const company = application.companyName;
  const base = {
    key: 'current',
    state: 'current' as const,
    status,
    fromEmail: latest?.source === 'email' && status !== 'applied',
  };
  const on = latest ? stepDate(latest.occurredAt) : null;

  switch (status) {
    case 'ready':
      return {
        ...base,
        fromEmail: false,
        label: 'TO DO',
        title: 'Apply',
        detail: 'Your CV is ready to send',
        actions: ['downloadCv', 'applyOnSite'],
      };
    case 'applied':
      return {
        ...base,
        status: 'applied',
        label: inboxWatched ? 'WATCHING' : 'WAITING',
        title: 'Hear back',
        detail: inboxWatched
          ? `I’ll tell you the moment ${company} replies`
          : `Waiting for ${company} to reply`,
        actions: inboxWatched
          ? ['heardBack']
          : ['trackAutomatically', 'heardBack'],
      };
    case 'heard':
      return {
        ...base,
        fromEmail: false,
        label: 'TO DO',
        title: 'Reply to the recruiter',
        detail: 'They’re waiting on you',
        actions: ['openEmail', 'draftReply'],
      };
    case 'interview':
      return {
        ...base,
        label: on,
        title: 'Interview',
        detail: 'You’ve got this',
        actions: ['practiseInterview', 'addToCalendar'],
      };
    case 'offer':
      return {
        ...base,
        label: on,
        title: 'Offer! 🎉',
        detail: 'Big moment. Take your time',
        actions: ['talkItThrough', 'openEmail'],
      };
    case 'rejected':
      return {
        ...base,
        label: on,
        title: 'Not this time',
        detail: 'They went with someone else',
        actions: ['askForFeedback', 'seeSimilarRoles'],
      };
    case 'withdrawn':
      return {
        ...base,
        label: on,
        title: 'You withdrew',
        detail: 'You stepped back from this one',
        actions: ['seeSimilarRoles'],
      };
  }
}

/**
 * The whole timeline: the funnel's steps up to where the application is
 * now, not a log of every change. Moving it back a step drops the steps
 * after it, and Kopi walks back up.
 */
export function timelineOf(context: ViewContext): TimelineStep[] {
  const { application, cv } = context;
  const status = statusOf(application);
  const stages = standingStages(context.stages);
  const company = application.companyName;
  const upTo = doneUpTo(status, stages);

  const steps: TimelineStep[] = [];
  if (cv)
    steps.push({
      key: 'cv',
      state: 'done',
      status: 'ready',
      label: stepDate(cv.createdAt),
      title: 'CV made',
      detail: 'Tailored for this role',
      fromEmail: false,
      actions: [],
    });

  // Applied always counts once you're past Ready; later steps only when
  // they happened (you can go from applied straight to an interview).
  for (const step of STEPS) {
    if (RANK[step] > upTo) break;
    const stage = stageFor(step, stages);
    if (stage) steps.push(doneStep(step, stage, company));
  }

  steps.push(currentStep(context, stageFor(status, stages)));

  const next = NEXT[status];
  if (next)
    steps.push({
      key: 'next',
      state: 'next',
      status: next[0],
      label: 'NEXT',
      title: next[1],
      detail: null,
      fromEmail: false,
      actions: [],
    });

  return steps;
}

/** "applied 22 Dec", or "CV made 20 Dec" while it's still to send. */
export function sentLine(
  application: Application,
  cv: TailoredCv | null,
): string | null {
  if (statusOf(application) === 'ready') {
    const made = shortDate(cv?.createdAt ?? null);
    return made ? `CV made ${made}` : null;
  }

  const applied = shortDate(application.appliedAt);
  return applied ? `applied ${applied}` : null;
}
