import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '../../presentation/components/Button';
import { Card } from '../../presentation/components/Card';
import { Disclosure } from '../../presentation/components/Disclosure';
import { BriefcaseBusiness, Check, ChevronDown, X } from 'lucide-react';
import { MeadowCardCorner } from '../../presentation/meadow/decorations/MeadowCardCorner';
import type { Destination } from '../../app/destinations';
import type {
  DiscoveryCandidate,
  DiscoveryMatch,
  DiscoveryRun,
  DiscoveryWorkflowState,
} from '../../../shared/contracts/job-discovery';
import {
  ApiError,
  cancelDiscoveryRun,
  getDiscoveryRun,
  getDiscoveryWorkflowState,
  listDiscoveryCandidates,
  listDiscoveryMatches,
  refreshDiscoveryMatches,
} from '../../api';
import { CandidateCard } from './CandidateCard';
import { reasonText } from './discoveryCopy';
import { broadCollectionState, RunBacklogSummary } from './RunBacklogSummary';

const errorText = (error: unknown) =>
  error instanceof ApiError
    ? error.message
    : 'Could not refresh discovery. Try again.';

type StageState = 'done' | 'current' | 'pending' | 'skipped';

/** Uses measured progress and confirmed backlog admissions, not elapsed time. */
function stageProgress(
  state: DiscoveryWorkflowState | null,
  running: boolean,
  collectionSkipped: boolean,
): { label: string; state: StageState }[] {
  const counts = state?.counts;
  const reached = [
    collectionSkipped ||
      !!(state?.discovery.submitted || state?.discovery.settled),
    !!counts?.admitted,
    !!counts?.verified,
    !!counts?.jdReady,
    !!counts?.matched,
  ];
  const labels = [
    collectionSkipped ? 'search skipped' : 'searched',
    'discovered',
    'resolved',
    'extracted',
    'matched',
  ];
  const current = running ? reached.indexOf(false) : -1;

  return labels.map((label, index) => {
    if (index === 0 && collectionSkipped) return { label, state: 'skipped' };

    return {
      label,
      state: reached[index]
        ? 'done'
        : index === current
          ? 'current'
          : 'pending',
    };
  });
}

const stageText: Record<StageState, string> = {
  done: 'reached',
  current: 'in progress',
  pending: 'not reached',
  skipped: 'sufficient backlog',
};

export function DiscoverRun({
  id,
  savedTitle,
  startWarning,
  onNavigate,
  onRunChanged,
}: {
  id: string;
  savedTitle?: string;
  startWarning: string | null;
  onNavigate?: (next: Destination) => void;
  onRunChanged: () => void;
}) {
  const [run, setRun] = useState<DiscoveryRun | null>(null);
  const [state, setState] = useState<DiscoveryWorkflowState | null>(null);
  const [candidates, setCandidates] = useState<DiscoveryCandidate[]>([]);
  const [matches, setMatches] = useState<DiscoveryMatch[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [cancelConfirm, setCancelConfirm] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshingMatches, setRefreshingMatches] = useState(false);
  const [matchError, setMatchError] = useState<string | null>(null);
  const [matchNotice, setMatchNotice] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const generation = useRef(0);
  const mounted = useRef(true);
  const cancelPending = useRef(false);
  const matchPending = useRef(false);
  const statusRef = useRef<string | undefined>(undefined);
  const terminalReported = useRef(false);
  const changed = useRef(onRunChanged);
  changed.current = onRunChanged;

  const refresh = useCallback(async () => {
    const request = ++generation.current;
    const results = await Promise.allSettled([
      getDiscoveryRun(id),
      getDiscoveryWorkflowState(id),
      listDiscoveryCandidates(id),
      listDiscoveryMatches(id),
    ] as const);
    if (request !== generation.current) return;
    const [runResult, stateResult, candidatesResult, matchesResult] = results;
    if (runResult.status === 'fulfilled') {
      setRun(runResult.value);
      if (runResult.value.status !== 'running' && !terminalReported.current) {
        terminalReported.current = true;
        changed.current();
      }
    }
    if (stateResult.status === 'fulfilled') setState(stateResult.value);
    if (candidatesResult.status === 'fulfilled')
      setCandidates(candidatesResult.value);
    if (matchesResult.status === 'fulfilled') setMatches(matchesResult.value);
    const failures = results.filter((result) => result.status === 'rejected');
    setError(failures.length ? errorText(failures[0].reason) : null);
    setLoading(false);
  }, [id]);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => {
      mounted.current = false;
      generation.current++;
    };
  }, [refresh]);

  const status = run?.status ?? state?.status;
  statusRef.current = status;
  useEffect(() => {
    if (status !== 'running') return;
    let active = true;
    let timer: number;
    const schedule = () => {
      timer = window.setTimeout(
        () => {
          if (!active || document.hidden) return;
          void refresh().finally(() => {
            if (active && statusRef.current === 'running') schedule();
          });
        },
        error ? 6000 : 3000,
      );
    };
    schedule();
    const onVisible = () => {
      if (!document.hidden) {
        window.clearTimeout(timer);
        void refresh().finally(() => {
          if (active && statusRef.current === 'running') schedule();
        });
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [status, error, refresh]);

  async function cancel() {
    if (cancelPending.current || status !== 'running') return;
    cancelPending.current = true;
    setCancelling(true);
    setCancelConfirm(false);
    setCancelError(null);
    try {
      const result = await cancelDiscoveryRun(id);
      if (!mounted.current) return;
      setRun(result);
      await refresh();
    } catch (failure) {
      if (mounted.current) setCancelError(errorText(failure));
    } finally {
      cancelPending.current = false;
      if (mounted.current) setCancelling(false);
    }
  }

  async function refreshMatches() {
    if (matchPending.current) return;

    matchPending.current = true;
    setRefreshingMatches(true);
    setMatchError(null);
    setMatchNotice(null);

    await refreshDiscoveryMatches(id).then(
      async () => {
        if (!mounted.current) return;

        await refresh();
        setMatchNotice('Matches refreshed using your confirmed skills.');
      },
      (failure: unknown) => {
        if (mounted.current) setMatchError(errorText(failure));
      },
    );

    matchPending.current = false;
    if (mounted.current) setRefreshingMatches(false);
  }

  const bySource = new Map(
    state?.candidates.map((item) => [item.sourceId, item]) ?? [],
  );
  const byOpportunity = new Map(
    matches.map((item) => [item.opportunityId, item]),
  );
  const counts = state?.counts;
  const search = state?.discovery;
  const collectionSkipped = broadCollectionState(run) === 'skipped';
  const stages = stageProgress(state, status === 'running', collectionSkipped);
  return (
    <div className="jobs-discovery-run">
      <Card
        variant="subtle"
        className={`jobs-run-detail${collapsed ? ' is-collapsed' : ''}`}
        data-testid="jobs-run-detail"
      >
        <MeadowCardCorner variant="floral" />
        <div className="jobs-card-title">
          <h3>
            <BriefcaseBusiness size={24} aria-hidden="true" />
            {savedTitle ?? run?.configSnapshot.name ?? 'Discovery run'}
          </h3>
          <span className="jobs-badge" role="status">
            {cancelling ? 'Cancellation pending' : (status ?? 'Loading')}
          </span>
          <button
            type="button"
            className="jobs-collapse"
            aria-expanded={!collapsed}
            aria-controls={`jobs-run-body-${id}`}
            aria-label={collapsed ? 'Expand run' : 'Collapse run'}
            onClick={() => setCollapsed((value) => !value)}
          >
            <ChevronDown size={20} aria-hidden="true" />
          </button>
        </div>
        {loading && <p role="status">Loading run…</p>}
        {startWarning && status === 'running' && !state?.workActive && (
          <p role="alert" className="jobs-error">
            {startWarning}
          </p>
        )}
        {error && (
          <p role="alert" className="jobs-error">
            Refresh failed: {error} Saved results remain visible.
          </p>
        )}
        {cancelError && (
          <p role="alert" className="jobs-error">
            Cancellation not confirmed: {cancelError}
          </p>
        )}
        {matchError && (
          <p role="alert" className="jobs-error">
            Matches could not be refreshed: {matchError} Try Refresh matches
            again.
          </p>
        )}
        {matchNotice && <p role="status">{matchNotice}</p>}
        {status === 'interrupted' && (
          <p>
            This run was interrupted and cannot resume. Start a new run from
            Saved Searches.
          </p>
        )}
        <div
          id={`jobs-run-body-${id}`}
          className="jobs-run-body"
          hidden={collapsed}
        >
          <div className="jobs-run-overview">
            <ol className="jobs-stepper" aria-label="Discovery progress">
              {stages.map((stage) => (
                <li
                  key={stage.label}
                  className={`jobs-step jobs-step-${stage.state}`}
                  aria-label={`${stage.label}: ${stageText[stage.state]}`}
                  aria-current={stage.state === 'current' ? 'step' : undefined}
                >
                  <span className="jobs-step-dot" aria-hidden="true">
                    {stage.state === 'done' && (
                      <Check size={14} strokeWidth={3} />
                    )}
                  </span>
                  <span aria-hidden="true">{stage.label}</span>
                </li>
              ))}
            </ol>
            <div className="jobs-run-summary">
              <p className="jobs-run-state">
                <span
                  className={`jobs-status-dot jobs-status-${status ?? 'loading'}`}
                  aria-hidden="true"
                />
                {status === 'running'
                  ? collectionSkipped
                    ? 'Processing eligible backlog…'
                    : 'Discovering and processing roles…'
                  : status
                    ? `Discovery ${status}`
                    : 'Loading discovery…'}
              </p>
              {status === 'running' && (
                <p className="jobs-meta">
                  Candidates are admitted after broad collection, when needed,
                  then resolved, extracted and matched in order. Only search
                  attempts use the rate-limited queue.
                </p>
              )}
              <div className="jobs-actions">
                <Button variant="secondary" onClick={() => void refresh()}>
                  Refresh results
                </Button>
                <Button
                  variant="secondary"
                  disabled={refreshingMatches || !candidates.length}
                  onClick={() => void refreshMatches()}
                >
                  {refreshingMatches
                    ? 'Refreshing matches…'
                    : 'Refresh matches'}
                </Button>
                {status === 'running' &&
                  !cancelling &&
                  (cancelConfirm ? (
                    <>
                      <span>Stop this run? Saved results stay available.</span>
                      <Button onClick={() => void cancel()}>
                        Confirm cancel
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() => setCancelConfirm(false)}
                      >
                        Keep running
                      </Button>
                    </>
                  ) : (
                    <Button
                      variant="secondary"
                      className="jobs-cancel"
                      leadingIcon={<X size={17} />}
                      onClick={() => setCancelConfirm(true)}
                    >
                      Cancel run
                    </Button>
                  ))}
              </div>
              <p className="jobs-meta">
                Refresh results reloads saved data. Refresh matches recomputes
                scores locally from saved job descriptions and confirmed skills.
              </p>
            </div>
          </div>
          {run && <RunBacklogSummary run={run} />}
          <Disclosure label="Run details" className="jobs-run-more">
            <p className="jobs-run-id">Run ID: {id}</p>
            {run && (
              <div className="jobs-run-facts">
                <p>Frozen query plan ({run.queryPlan.length}):</p>
                <ol>
                  {run.queryPlan.map((query, index) => (
                    <li key={index}>{query}</li>
                  ))}
                </ol>
                <div className="jobs-activity" aria-label="Run activity">
                  <span>
                    {search?.submitted === null ||
                    search?.submitted === undefined
                      ? state
                        ? 'Submitted searches: unknown after restart'
                        : 'Submitted searches: unavailable'
                      : `${search.submitted} searches submitted`}
                  </span>
                  <span>
                    {search?.settled === null || search?.settled === undefined
                      ? state
                        ? 'Settled searches: unknown after restart'
                        : 'Settled searches: unavailable'
                      : `${search.settled} searches settled`}
                  </span>
                  {counts && (
                    <>
                      <span>{counts.admitted} admitted</span>
                      <span>{counts.verified} verified</span>
                      <span>{counts.jdReady} JD-ready</span>
                      <span>{counts.matched} matched (including unscored)</span>
                      <span>{counts.failed} failed candidates</span>
                    </>
                  )}
                </div>
              </div>
            )}
            {state && (
              <div className="jobs-run-queue">
                <p>
                  Search queue:{' '}
                  {state.discovery.search.operationActive ||
                  state.discovery.search.state !== 'idle'
                    ? `${state.discovery.search.state}${state.discovery.search.position ? ` · position ${state.discovery.search.position}` : ''} · ${state.discovery.search.queueLength} waiting${state.discovery.search.nextEligibleAt ? ` · next eligible ${new Date(state.discovery.search.nextEligibleAt).toLocaleTimeString()}` : ''}`
                    : status === 'running'
                      ? 'No live search information available'
                      : 'Not active'}
                </p>
                {state.activeSteps.length > 0 && (
                  <p>
                    {state.activeSteps.length} candidate operation(s) active
                  </p>
                )}
                {state.diagnostics.length > 0 && (
                  <ul>
                    {state.diagnostics.map((item, index) => (
                      <li key={`${item.at}-${index}`}>
                        {reasonText(item.code)}{' '}
                        <span className="jobs-meta">({item.code})</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </Disclosure>
        </div>
      </Card>
      <Card className="jobs-roles">
        <h3 className="jobs-history-title">
          Discovered roles ({candidates.length})
        </h3>
        <p className="jobs-meta">
          Admitted roles are processed in order after collection, when needed.
        </p>
        {candidates.length === 0 && !loading && !error && (
          <p>
            {status === 'running'
              ? 'No candidates admitted yet.'
              : 'No candidates were admitted in this run.'}
          </p>
        )}
        <div className="jobs-candidates">
          {candidates.map((candidate) => (
            <CandidateCard
              key={candidate.sourceId}
              runId={id}
              candidate={candidate}
              progress={bySource.get(candidate.sourceId)}
              match={byOpportunity.get(candidate.id)}
              runActive={status === 'running' || cancelling}
              onRefresh={refresh}
              onNavigate={onNavigate}
            />
          ))}
        </div>
      </Card>
    </div>
  );
}
