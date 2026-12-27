import React, { useEffect, useRef, useState } from 'react';
import { Stage } from '../Stage';
import { CaughtUp } from './CaughtUp';
import { RevealScreen } from './RevealScreen';
import { RoleDeck } from './RoleDeck';
import { Searching } from './Searching';
import { SearchWindow } from '../search/SearchWindow';
import { useKopi } from '../kopi/GlobalKopi';
import { TailoredCvsWindow } from './TailoredCvsWindow';
import { useTailoredCvs } from './useTailoredCvs';
import { useRoleSearch } from './useRoleSearch';
import { useDiscoveryDeck } from './useDiscoveryDeck';
import './JobDiscovery.css';

/**
 * After Generate CV, Kopi asks at most this many questions in one go: the
 * ones most likely to change that CV.
 */
const FOLLOW_UP_QUESTIONS = 4;

/** Job discovery in the Taste theme: reveal, swipe, then all caught up. */
export function JobDiscovery({
  onDoneForDay,
  tutorial = false,
}: {
  /** "Done for the day" on the caught-up card. */
  onDoneForDay?: () => void;
  /** Just finished onboarding: show the swipe demo once. */
  tutorial?: boolean;
}) {
  const deck = useDiscoveryDeck();
  // How many cards were swiped in the last deck, for the pile beside the
  // caught-up card (the deck itself empties when it reloads).
  const swiped = useRef(0);
  if (deck.phase === 'deck') swiped.current = deck.position;
  if (deck.phase === 'done' && deck.total) swiped.current = deck.total;
  // Opened the roles that were ready before the search finished.
  const [browsing, setBrowsing] = useState(false);
  // Just pressed "Click to reveal": the first card arrives with a flourish.
  const [revealing, setRevealing] = useState(false);
  const [finding, setFinding] = useState(false);
  // Tailored CVs, the folder window, and the chat about a role just filed
  // (its answers rewrite that role's CV in the background).
  const cvs = useTailoredCvs();
  const [folderOpen, setFolderOpen] = useState(false);
  const [followUp, setFollowUp] = useState<{
    opportunityId: string;
    title: string;
    company: string | null;
    missing: string[];
  } | null>(null);
  // Answers about the role just filed: its CV is rewritten once with all of
  // them (when she's done, or when they move on), not after each one.
  const learnedFor = useRef<string | null>(null);
  const startCv = useRef(cvs.start);
  startCv.current = cvs.start;
  const rewriteCv = () => {
    const opportunityId = learnedFor.current;
    learnedFor.current = null;
    if (opportunityId)
      void startCv.current(opportunityId).catch(() => undefined);
  };
  const followUpId = followUp?.opportunityId;
  // Moving on to another role, or leaving: rewrite with what was said.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => rewriteCv(), [followUpId]);

  // The search finished while a card was open: reload once the deck ends.
  const reloadWhenDone = useRef(false);
  const swiping = deck.phase === 'deck';

  const search = useRoleSearch(() => {
    if (swiping) reloadWhenDone.current = true;
    else void deck.reload();
  });
  const searching =
    search.state.phase === 'starting' || search.state.phase === 'searching';

  // Swiped to the end: look once for roles found meanwhile, which are then
  // revealed ("We've picked +N jobs"); otherwise it's all caught up.
  const checkedAfterDeck = useRef(true);
  useEffect(() => {
    if (deck.phase === 'deck') checkedAfterDeck.current = false;
    if (deck.phase !== 'done') return;

    if (reloadWhenDone.current || !checkedAfterDeck.current) {
      reloadWhenDone.current = false;
      checkedAfterDeck.current = true;
      void deck.reload();
    }
    // Seen everything that was ready: back to the search while it runs.
    setBrowsing(false);
  }, [deck.phase, deck.reload]);

  // What to ask while the CV is written: what the CV writer found missing
  // for this role (required before preferred), then what the match
  // flagged, then thin jobs and projects, back to back and only a few.
  const followUpSkills = followUp
    ? [
        ...new Set([
          ...(cvs.items.find(
            (item) => item.opportunityId === followUp.opportunityId,
          )?.missing ?? []),
          ...followUp.missing,
        ]),
      ]
    : [];
  // These follow you to other pages until she's done: the CV is being
  // written either way.
  useKopi(
    'followUp',
    followUp
      ? {
          page: 'discovery',
          everywhere: true,
          topic: `cv:${followUp.opportunityId}`,
          skills: followUpSkills,
          roleTitle: followUp.title,
          cvFor: followUp.company ?? followUp.title,
          beside: true,
          eager: true,
          limit: FOLLOW_UP_QUESTIONS,
          asksAboutEntries: true,
          hidden: finding || folderOpen,
          onLearned: () => {
            const { opportunityId } = followUp;
            learnedFor.current = opportunityId;
            void deck.refreshMatch(opportunityId).catch(() => undefined);
          },
          onFinished: () => {
            rewriteCv();
            setFollowUp(null);
          },
        }
      : null,
  );

  // A search can run behind the cards: only show it when there's nothing
  // to swipe yet.
  const nothingToSwipe = deck.phase === 'done' || deck.phase === 'loading';
  if (searching && !browsing && nothingToSwipe)
    return (
      <Searching
        progress={
          search.state.phase === 'searching' ? search.state.progress : null
        }
        onShowReady={() => {
          setBrowsing(true);
          void deck.reload();
        }}
      />
    );

  if (deck.phase === 'loading')
    return (
      <Stage label="Job discovery">
        <p className="taste-status" role="status">
          Finding your roles…
        </p>
      </Stage>
    );

  if (deck.phase === 'error')
    return (
      <Stage label="Job discovery">
        <div className="taste-status" role="alert">
          <p>Your roles couldn’t be loaded.</p>
          <button type="button" onClick={() => void deck.reload()}>
            Try again
          </button>
        </div>
      </Stage>
    );

  if (deck.phase === 'reveal')
    return (
      <RevealScreen
        count={deck.total}
        onReveal={() => {
          setRevealing(true);
          deck.reveal();
        }}
      />
    );

  // The search window: save what to look for, then look (unless a search
  // is already running, which picks the changes up next time).
  const finder = finding ? (
    <SearchWindow
      onClose={() => setFinding(false)}
      onSearched={() => {
        setFinding(false);
        if (!searching) void search.start();
      }}
    />
  ) : null;

  const folder = folderOpen ? (
    <TailoredCvsWindow
      items={cvs.items}
      onClose={() => setFolderOpen(false)}
      onRetry={(opportunityId) =>
        void cvs.start(opportunityId).catch(() => undefined)
      }
    />
  ) : null;
  const overlay = finder ?? folder;

  const generateCv = () => {
    const role = deck.current;
    const match = deck.detail?.match ?? null;
    if (role) {
      void cvs.start(role.opportunityId).catch(() => undefined);
      const missing =
        match?.status === 'scored' && (match.coverage ?? 1) < 1
          ? match.unmatched
          : [];
      setFollowUp({
        opportunityId: role.opportunityId,
        title: deck.detail?.title ?? role.title,
        company: role.company,
        missing,
      });
    }
    void deck.fileRole();
  };

  if (deck.phase === 'done' || !deck.current)
    return (
      <CaughtUp
        onGrow={() => setFinding(true)}
        onDone={() => onDoneForDay?.()}
        onOpenSearch={() => setFinding(true)}
        onOpenFolder={() => setFolderOpen(true)}
        overlay={overlay}
        doneCount={swiped.current}
        filedCount={cvs.items.length}
        cvWriting={cvs.writing}
        problem={
          search.state.phase === 'no-search'
            ? 'Tell us which roles to look for first: tap Search 🔎'
            : search.state.phase === 'failed'
              ? search.state.message
              : null
        }
      />
    );

  return (
    <RoleDeck
      current={deck.current}
      previous={deck.previous}
      upcoming={deck.upcoming}
      detail={deck.detail}
      remaining={deck.total - deck.position - 1}
      failure={deck.failure}
      saved={deck.saved}
      busy={deck.busy}
      notice={deck.notice}
      onSwipe={(direction) =>
        void (direction === 'next' ? deck.next() : deck.back())
      }
      onSkillLearned={() => {
        const role = deck.current;
        if (!role) return;
        void deck.refreshMatch(role.opportunityId).catch(() => undefined);
        // Answers about a role with a CV rewrite that CV too.
        if (cvs.has(role.opportunityId))
          void cvs.start(role.opportunityId).catch(() => undefined);
      }}
      canGoBack={deck.position > 0}
      onToggleSaved={() => void deck.toggleSaved()}
      onGenerateCv={generateCv}
      filedCount={cvs.items.length}
      cvWriting={cvs.writing}
      onOpenFolder={() => setFolderOpen(true)}
      onOpenSearch={() => setFinding(true)}
      overlay={overlay}
      revealing={revealing && deck.position === 0}
      tutorial={tutorial}
      onRetry={deck.retry}
      onSkip={deck.skip}
    />
  );
}
