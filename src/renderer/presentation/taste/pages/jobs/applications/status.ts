import type {
  Application,
  StageEvent,
  StageKind,
} from '../../../../../../shared/contracts/applications';

/**
 * The seven places an application can be, in the order they happen. Each
 * is stored as one of the applications module's stage kinds.
 */
export const TRACKER_STATUSES = [
  'ready',
  'applied',
  'heard',
  'interview',
  'offer',
  'rejected',
  'withdrawn',
] as const;

export type TrackerStatus = (typeof TRACKER_STATUSES)[number];

export const STATUS_LABEL: Record<TrackerStatus, string> = {
  ready: 'Ready to apply',
  applied: 'Applied',
  heard: 'Heard back',
  interview: 'Interview',
  offer: 'Offer',
  rejected: 'Didn’t get it',
  withdrawn: 'Withdrew',
};

/** The stage recorded when someone picks a status. */
export const STAGE_FOR: Record<
  TrackerStatus,
  { stageKind: StageKind; stageLabel: string }
> = {
  ready: { stageKind: 'saved', stageLabel: 'Ready to apply' },
  applied: { stageKind: 'applied', stageLabel: 'Applied' },
  heard: { stageKind: 'screening', stageLabel: 'Heard back' },
  interview: { stageKind: 'interview', stageLabel: 'Interview' },
  offer: { stageKind: 'offer', stageLabel: 'Offer' },
  rejected: { stageKind: 'rejected', stageLabel: 'Didn’t get it' },
  withdrawn: { stageKind: 'withdrawn', stageLabel: 'Withdrew' },
};

/** Every stage kind, including the classic tracker's extra ones. */
const STATUS_FOR_KIND: Record<StageKind, TrackerStatus> = {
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

/** One stage's status; a stage with no kind counts as Applied. */
function stageStatus(stage: Pick<StageEvent, 'stageKind'>): TrackerStatus {
  return stage.stageKind ? STATUS_FOR_KIND[stage.stageKind] : 'applied';
}

/** The hopeful path, in order; the other two statuses end it. */
export const FUNNEL: TrackerStatus[] = [
  'ready',
  'applied',
  'heard',
  'interview',
  'offer',
];

/**
 * The furthest step on the funnel any stage reached, so an application
 * that ended at Interview still shows how far it got. A stage that was
 * later corrected (it was wrong) doesn't count.
 */
export function furthestStep(stages: StageEvent[]): TrackerStatus {
  const corrected = new Set(stages.map((stage) => stage.correctsEventId));
  const reached = stages
    .filter((stage) => !corrected.has(stage.id))
    .map((stage) => FUNNEL.indexOf(stageStatus(stage)))
    .filter((index) => index >= 0);

  return FUNNEL[Math.max(1, ...reached)];
}

/**
 * Where an application is. No application yet means the CV is ready but
 * nothing has been sent; a stage with no kind counts as Applied.
 */
export function statusOf(application: Application | null): TrackerStatus {
  if (!application) return 'ready';

  return stageStatus(application.currentStage);
}

/**
 * Most hopeful first, finished ones last: the order "by status" sorts in.
 */
const STATUS_RANK: Record<TrackerStatus, number> = {
  offer: 0,
  interview: 1,
  heard: 2,
  applied: 3,
  ready: 4,
  rejected: 5,
  withdrawn: 6,
};

export function byStatus(left: TrackerStatus, right: TrackerStatus): number {
  return STATUS_RANK[left] - STATUS_RANK[right];
}
