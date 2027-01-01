import { useCallback, useEffect, useRef, useState } from 'react';
import type { DiscoveryWorkflowState } from '../../../../../shared/contracts/job-discovery';
import {
  executeDiscoveryWorkflow,
  getDiscoveryWorkflowState,
  listDiscoveryRuns,
  listSavedSearches,
  startDiscoveryRun,
} from '../../../../api';

/** How often a running search is checked. */
const POLL_MS = 2500;

export type SearchState =
  | { phase: 'idle' }
  | { phase: 'starting' }
  | {
      phase: 'searching';
      runId: string;
      progress: DiscoveryWorkflowState | null;
    }
  | { phase: 'no-search' }
  | { phase: 'failed'; message: string };

/**
 * Runs the person's active saved search, the same search the Jobs page
 * starts, and reports progress until it settles. One search runs at a
 * time: if one is already running, this follows it instead.
 */
export function useRoleSearch(onFinished: () => void) {
  const [state, setState] = useState<SearchState>({ phase: 'idle' });
  const finished = useRef(onFinished);
  finished.current = onFinished;

  const follow = useCallback((runId: string) => {
    setState({ phase: 'searching', runId, progress: null });
  }, []);

  // Pick up a search that was already running when the screen opened.
  useEffect(() => {
    void listDiscoveryRuns({ limit: 5 }).then(
      (page) => {
        const running = page.items.find((run) => run.status === 'running');
        if (running) follow(running.id);
      },
      () => undefined,
    );
  }, [follow]);

  const start = useCallback(async () => {
    setState({ phase: 'starting' });

    try {
      const searches = await listSavedSearches({ limit: 50 });
      const search = searches.items.find((item) => item.config.active);
      if (!search) {
        setState({ phase: 'no-search' });
        return;
      }

      const run = await startDiscoveryRun(search.id);
      follow(run.id);
      await executeDiscoveryWorkflow(run.id);
    } catch (error) {
      setState({
        phase: 'failed',
        message:
          error instanceof Error ? error.message : 'The search didn’t start.',
      });
    }
  }, [follow]);

  const runId = state.phase === 'searching' ? state.runId : null;

  useEffect(() => {
    if (!runId) return;

    let stopped = false;
    const check = async () => {
      const progress = await getDiscoveryWorkflowState(runId).catch(() => null);
      if (stopped || !progress) return;

      const settled = progress.status !== 'running' && !progress.workActive;
      if (settled) {
        setState({ phase: 'idle' });
        finished.current();
        return;
      }

      setState({ phase: 'searching', runId, progress });
    };

    void check();
    const timer = window.setInterval(() => void check(), POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [runId]);

  return { state, start };
}
