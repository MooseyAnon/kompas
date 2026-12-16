import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  OpportunityDetail,
  OpportunitySummary,
} from '../../../../shared/contracts/job-discovery';
import {
  decideReviewOpportunity,
  getReviewOpportunity,
  listReviewOpportunities,
} from '../../../api';

/** The most new roles one deck holds; the review list pages at 50. */
const DECK_LIMIT = 50;

export type DeckPhase = 'loading' | 'error' | 'reveal' | 'deck' | 'done';

export type Decision = 'saved' | 'dismissed';

interface DeckState {
  phase: DeckPhase;
  roles: OpportunitySummary[];
  index: number;
}

/** Roles the card can describe: verified and read, best matches first. */
function readableFirst(items: OpportunitySummary[]): OpportunitySummary[] {
  const byMatch = (a: OpportunitySummary, b: OpportunitySummary) =>
    (b.coverage ?? -1) - (a.coverage ?? -1);

  return items
    .filter((item) => item.extractionStatus === 'ready')
    .sort(byMatch);
}

/**
 * The swipe deck: today's new roles, one at a time. Saving or passing on
 * a role records the same decision as the review inbox, then moves on.
 */
export function useDiscoveryDeck() {
  const [state, setState] = useState<DeckState>({
    phase: 'loading',
    roles: [],
    index: 0,
  });
  const [details, setDetails] = useState<Record<string, OpportunityDetail>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const requested = useRef(new Set<string>());

  const load = useCallback(async () => {
    setState({ phase: 'loading', roles: [], index: 0 });

    try {
      const page = await listReviewOpportunities({
        decision: 'new',
        limit: DECK_LIMIT,
      });
      const roles = readableFirst(page.items);

      setState({ phase: roles.length ? 'reveal' : 'done', roles, index: 0 });
    } catch {
      setState({ phase: 'error', roles: [], index: 0 });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Fetch the current role's details, and the next one's ahead of time.
  useEffect(() => {
    const upcoming = state.roles.slice(state.index, state.index + 2);

    for (const role of upcoming) {
      if (requested.current.has(role.opportunityId)) continue;
      requested.current.add(role.opportunityId);

      void getReviewOpportunity(role.opportunityId).then(
        (detail) =>
          setDetails((known) => ({ ...known, [detail.opportunityId]: detail })),
        () => requested.current.delete(role.opportunityId),
      );
    }
  }, [state.roles, state.index]);

  const current = state.roles[state.index] ?? null;
  const detail = current ? (details[current.opportunityId] ?? null) : null;

  const reveal = useCallback(
    () => setState((deck) => ({ ...deck, phase: 'deck' })),
    [],
  );

  const decide = useCallback(
    async (decision: Decision) => {
      if (!current || busy) return;

      setBusy(true);
      setNotice(null);
      try {
        await decideReviewOpportunity(current.opportunityId, decision);
        setState((deck) => {
          const index = deck.index + 1;
          return {
            ...deck,
            index,
            phase: index >= deck.roles.length ? 'done' : 'deck',
          };
        });
      } catch {
        setNotice('That choice wasn’t saved. Try again.');
      } finally {
        setBusy(false);
      }
    },
    [current, busy],
  );

  return {
    phase: state.phase,
    total: state.roles.length,
    position: state.index,
    current,
    detail,
    upcoming: state.roles.slice(state.index + 1, state.index + 4),
    busy,
    notice,
    reveal,
    decide,
    reload: load,
  };
}
