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
  const [failures, setFailures] = useState<Record<string, string>>({});
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [filedCount, setFiledCount] = useState(0);
  const [passedCount, setPassedCount] = useState(0);
  const requested = useRef(new Set<string>());
  // A deck always opens straight onto the cards. Only after swiping
  // through every role does a fresh batch wait behind "Click to reveal".
  const swipedAll = useRef(false);

  const load = useCallback(async () => {
    setState({ phase: 'loading', roles: [], index: 0 });

    try {
      const page = await listReviewOpportunities({
        decision: 'new',
        limit: DECK_LIMIT,
      });
      const roles = readableFirst(page.items);

      const afterFinishing = swipedAll.current;
      swipedAll.current = false;
      setPassedCount(0);
      setState({
        phase: !roles.length ? 'done' : afterFinishing ? 'reveal' : 'deck',
        roles,
        index: 0,
      });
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
        (error: unknown) => {
          requested.current.delete(role.opportunityId);
          setFailures((known) => ({
            ...known,
            [role.opportunityId]:
              error instanceof Error ? error.message : String(error),
          }));
        },
      );
    }
  }, [state.roles, state.index]);

  const current = state.roles[state.index] ?? null;
  const detail = current ? (details[current.opportunityId] ?? null) : null;
  const failure = current ? (failures[current.opportunityId] ?? null) : null;
  const saved = current ? savedIds.has(current.opportunityId) : false;

  /** Asks for a role's details again after they failed to load. */
  const retry = useCallback(() => {
    if (!current) return;

    setFailures(({ [current.opportunityId]: _failed, ...rest }) => rest);
    setState((deck) => ({ ...deck, roles: [...deck.roles] }));
  }, [current]);

  /** Moves past a role without recording a decision. */
  const skip = useCallback(
    () =>
      setState((deck) => {
        const index = deck.index + 1;
        if (index >= deck.roles.length) swipedAll.current = true;
        return {
          ...deck,
          index,
          phase: index >= deck.roles.length ? 'done' : 'deck',
        };
      }),
    [],
  );

  /** The bookmark: saves the role to your saved roles, or unsaves it. */
  const toggleSaved = useCallback(async () => {
    if (!current || busy) return;

    const id = current.opportunityId;
    const next = !savedIds.has(id);
    setBusy(true);
    setNotice(null);
    try {
      await decideReviewOpportunity(id, next ? 'saved' : 'new');
      setSavedIds((known) => {
        const updated = new Set(known);
        if (next) updated.add(id);
        else updated.delete(id);
        return updated;
      });
    } catch {
      setNotice('That role wasn’t saved. Try again.');
    } finally {
      setBusy(false);
    }
  }, [current, busy, savedIds]);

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
        const alreadySaved =
          decision === 'saved' && savedIds.has(current.opportunityId);
        if (!alreadySaved)
          await decideReviewOpportunity(current.opportunityId, decision);
        if (decision === 'dismissed') setPassedCount((count) => count + 1);
        setState((deck) => {
          const index = deck.index + 1;
          if (index >= deck.roles.length) swipedAll.current = true;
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
    [current, busy, savedIds],
  );

  /**
   * After "Generate CV": the role is saved and filed into the CV folder,
   * then the deck moves on. CV writing itself isn't built yet, so the
   * folder only holds the saved role for now.
   */
  const fileRole = useCallback(async () => {
    await decide('saved');
    setFiledCount((count) => count + 1);
    setNotice(
      'CV writing isn’t connected yet, so this role is saved in your folder for now.',
    );
  }, [decide]);

  return {
    phase: state.phase,
    filedCount,
    fileRole,
    passedCount,
    total: state.roles.length,
    position: state.index,
    current,
    detail,
    failure,
    saved,
    upcoming: state.roles.slice(state.index + 1, state.index + 4),
    busy,
    notice,
    reveal,
    decide,
    retry,
    skip,
    toggleSaved,
    setNotice,
    reload: load,
  };
}
