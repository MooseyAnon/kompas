import React, { useEffect, useRef, useState } from 'react';
import type { OpportunityDetail } from '../../../../../shared/contracts/job-discovery';
import type { CvTailoringTarget } from '../../../../../shared/contracts/cv-tailoring';
import { CvEditor } from '../../../../pages/profile/CvEditor';
import { Stage } from '../../Stage';
import { CaughtUp } from './CaughtUp';
import { RevealScreen } from './RevealScreen';
import { RoleDeck } from './RoleDeck';
import { Searching } from './Searching';
import { SearchWindow } from '../../search/SearchWindow';
import { TailoredCvsWindow } from './TailoredCvsWindow';
import { useCvTailoring } from './useCvTailoring';
import { useRoleSearch } from './useRoleSearch';
import { useDiscoveryDeck } from './useDiscoveryDeck';
import './JobDiscovery.css';

/**
 * What CV tailoring needs from a role: its read job description, from the
 * page we checked. Roles already applied for can't be tailored to.
 */
function tailoringTarget(
  detail: OpportunityDetail | null,
): CvTailoringTarget | null {
  const extraction = detail?.extraction;
  const readable =
    detail?.verifiedCaptureId &&
    extraction?.status === 'extracted' &&
    extraction.captureId === detail.verifiedCaptureId;
  if (!detail || !readable || detail.applicationId) return null;

  return {
    opportunityId: detail.opportunityId,
    captureId: extraction.captureId,
    extractionId: extraction.id,
  };
}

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
  // CVs tailored to roles, and the folder they're filed in.
  const tailoring = useCvTailoring();
  const [folderOpen, setFolderOpen] = useState(false);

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
      run={tailoring.run}
      saved={tailoring.saved}
      onRetry={() => void tailoring.retry()}
      onReview={() => {
        setFolderOpen(false);
        void tailoring.review();
      }}
      onCancel={tailoring.cancel}
      onClose={() => setFolderOpen(false)}
    />
  ) : null;
  const overlay = finder ?? folder;

  // Ahmed's CV editor: check the tailored draft, then save it as a PDF.
  const editor = tailoring.draft && (
    <CvEditor
      initialSnapshot={tailoring.draft.snapshot}
      templates={tailoring.draft.templates}
      backLabel="Back to your roles"
      onClose={tailoring.closeDraft}
      onSaved={() => {
        tailoring.closeDraft();
        setFolderOpen(true);
      }}
    />
  );

  const filedCount = tailoring.saved.length + (tailoring.run ? 1 : 0);
  const cvWriting = Boolean(tailoring.run && !tailoring.run.error);

  // The card pours into the folder, then the role is saved and its CV
  // starts (tailoring works from saved roles).
  const role = deck.current;
  const target = tailoringTarget(deck.detail);
  const generateCv =
    role && target
      ? () => {
          const title = deck.detail?.title ?? role.title;
          void deck
            .fileRole()
            .then(() =>
              tailoring.start({ title, company: role.company, target }),
            );
        }
      : undefined;

  if (deck.phase === 'done' || !deck.current)
    return (
      <CaughtUp
        onGrow={() => setFinding(true)}
        onDone={() => onDoneForDay?.()}
        onOpenSearch={() => setFinding(true)}
        onOpenFolder={() => setFolderOpen(true)}
        overlay={overlay ?? editor}
        doneCount={swiped.current}
        filedCount={filedCount}
        cvWriting={cvWriting}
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
      canGoBack={deck.position > 0}
      onToggleSaved={() => void deck.toggleSaved()}
      onOpenSearch={() => setFinding(true)}
      onGenerateCv={generateCv}
      cvBusy={Boolean(tailoring.run)}
      filedCount={filedCount}
      cvWriting={cvWriting}
      onOpenFolder={() => setFolderOpen(true)}
      overlay={overlay ?? editor}
      revealing={revealing && deck.position === 0}
      tutorial={tutorial}
      onRetry={deck.retry}
      onSkip={deck.skip}
    />
  );
}
