import React from 'react';
import type { DiscoveryRun } from '../../../shared/contracts/job-discovery';

type BroadCollectionState =
  | 'unavailable'
  | 'executed'
  | 'skipped'
  | 'not started'
  | 'not executed';

export function broadCollectionState(
  run: DiscoveryRun | null,
): BroadCollectionState {
  if (!run?.backlogStatsAvailable) return 'unavailable';
  if (run.stats.broadCollectionExecuted) return 'executed';

  // False is also the initial value. Admissions establish that execution
  // reached backlog processing without selecting broad collection.
  if (run.stats.admittedFromPreviousBacklog > 0) return 'skipped';

  return run.status === 'running' ? 'not started' : 'not executed';
}

export function RunBacklogSummary({ run }: { run: DiscoveryRun }) {
  if (!run.backlogStatsAvailable) {
    return (
      <p className="jobs-meta">
        Collection and backlog statistics unavailable.
      </p>
    );
  }

  const { stats } = run;
  const collection = broadCollectionState(run);

  return (
    <div className="jobs-run-facts">
      <p className="jobs-meta">
        {collection === 'skipped'
          ? 'Broad collection skipped: sufficient eligible backlog.'
          : `Broad collection: ${collection}.`}
      </p>
      <div
        className="jobs-activity"
        aria-label="Collection and backlog statistics"
      >
        <span>Eligible backlog at start: {stats.eligibleBacklogAtStart}</span>
        <span>Collected this run: {stats.collectedCandidates}</span>
        <span>
          Admitted from existing backlog: {stats.admittedFromPreviousBacklog}
        </span>
        <span>Admitted from new results: {stats.admittedFromNewBacklog}</span>
        <span>
          Remaining eligible backlog:{' '}
          {run.status === 'running'
            ? 'pending completion'
            : stats.remainingEligibleBacklog}
        </span>
      </div>
    </div>
  );
}
