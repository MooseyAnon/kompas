import React, { useEffect, useState } from 'react';
import type { Found } from '../../brain/useBrain';

/** How long "Brain ready" stays up once the download lands. */
const READY_SHOWN_MS = 5000;

/** What the tag says for each thing setup might have found. */
const SAYS: Record<Found['state'], string> = {
  looking: 'Checking on Kompas’s brain…',
  'no-ollama': 'Kompas’s brain: not set up yet',
  'no-model': 'Kompas’s brain: downloading…',
  'wrong-model': 'Kompas’s brain: needs a different model',
  ready: 'Kompas’s brain is ready ✨',
};

/**
 * A small corner tag on the steps after the brain one, while the brain
 * downloads in the background. It's a way back to the checklist, and
 * says so for a moment when she's connected, then goes. Not shown at all
 * if she already had a brain.
 */
export function BrainTag({
  found,
  onOpen,
}: {
  found: Found;
  onOpen: () => void;
}) {
  const ready = found.state === 'ready';
  const [waited] = useState(!ready);
  const [shown, setShown] = useState(!ready);

  useEffect(() => {
    if (!ready || !waited) return;
    const timer = window.setTimeout(() => setShown(false), READY_SHOWN_MS);
    return () => window.clearTimeout(timer);
  }, [ready, waited]);

  if (!waited || !shown) return null;

  return (
    <button
      type="button"
      className="taste-ob-brain-tag"
      data-state={found.state}
      role="status"
      disabled={ready}
      title={ready ? undefined : 'Open the brain checklist'}
      onClick={onOpen}
    >
      <span className="taste-ob-brain-tag-dot" aria-hidden="true" />
      {SAYS[found.state]}
    </button>
  );
}
