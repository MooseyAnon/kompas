import { useEffect, useState } from 'react';
import { getCvImport, listCvImports } from '../../../../api';

/** What setup can fill in from their CV: their name and where they are. */
export type CvFacts = { name: string | null; location: string | null };

const NO_FACTS: CvFacts = { name: null, location: null };

/** How often to look again while the CV is still being read. */
const POLL_MS = 3000;
const POLL_LIMIT = 40;

/** A candidate's value, if the reader found one it's sure of. */
function detected(candidate: {
  value: string | null;
  status: string;
}): string | null {
  const value = candidate.value?.trim();
  return candidate.status === 'detected' && value ? value : null;
}

/**
 * The name and location on their most recent CV, once it has been read.
 * Asked while `active`, and again every few seconds while a CV is still
 * being read, so a step can fill itself in when the reading finishes.
 * A new `refresh` asks again, for a CV whose reading has just started.
 */
export function useCvFacts(active: boolean, refresh = 0): CvFacts {
  const [facts, setFacts] = useState<CvFacts>(NO_FACTS);

  useEffect(() => {
    if (!active) return;

    let stopped = false;
    let timer = 0;
    let tries = 0;

    const ask = async () => {
      tries += 1;
      try {
        const imports = await listCvImports();
        const latest = imports[0];
        const read = imports.find(
          (item) => item.status === 'ready' || item.status === 'partial',
        );
        const draft = read ? (await getCvImport(read.id)).draft : null;
        if (stopped) return;

        if (draft)
          setFacts({
            name: detected(draft.profile.displayName),
            location: detected(draft.profile.location),
          });

        const stillReading = latest?.status === 'processing';
        if (stillReading && tries < POLL_LIMIT)
          timer = window.setTimeout(() => void ask(), POLL_MS);
      } catch {
        // Nothing from the CV; they fill it in themselves.
      }
    };

    void ask();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [active, refresh]);

  return facts;
}
