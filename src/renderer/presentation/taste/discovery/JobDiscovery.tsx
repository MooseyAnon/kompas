import React from 'react';
import { Stage } from '../Stage';
import { CaughtUp } from './CaughtUp';
import { RevealScreen } from './RevealScreen';
import { RoleDeck } from './RoleDeck';
import { Searching } from './Searching';
import { useRoleSearch } from './useRoleSearch';
import { useDiscoveryDeck } from './useDiscoveryDeck';
import './JobDiscovery.css';

/** Job discovery in the Taste theme: reveal, swipe, then all caught up. */
export function JobDiscovery() {
  const deck = useDiscoveryDeck();
  const search = useRoleSearch(() => void deck.reload());

  if (search.state.phase === 'starting' || search.state.phase === 'searching')
    return (
      <Searching
        progress={
          search.state.phase === 'searching' ? search.state.progress : null
        }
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
    return <RevealScreen count={deck.total} onReveal={deck.reveal} />;

  if (deck.phase === 'done' || !deck.current)
    return (
      <CaughtUp
        onFindRoles={() => void search.start()}
        problem={
          search.state.phase === 'no-search'
            ? 'Set up what you’re looking for in Classic view → Jobs first.'
            : search.state.phase === 'failed'
              ? search.state.message
              : null
        }
      />
    );

  return (
    <RoleDeck
      key={deck.current.opportunityId}
      current={deck.current}
      detail={deck.detail}
      upcoming={deck.upcoming}
      failure={deck.failure}
      saved={deck.saved}
      busy={deck.busy}
      notice={deck.notice}
      onDecide={(decision) => void deck.decide(decision)}
      onToggleSaved={() => void deck.toggleSaved()}
      onGenerateCv={() =>
        deck.setNotice(
          'CV generation isn’t built into Kompas yet. Your role is still here when it is.',
        )
      }
      onRetry={deck.retry}
      onSkip={deck.skip}
    />
  );
}
