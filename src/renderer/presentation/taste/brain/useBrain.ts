import { useEffect, useRef, useState } from 'react';
import { listCvImports, retryCvImport } from '../../../api';
import {
  connectBrain,
  machineHints,
  type BrainCheck,
  type BrainState,
} from './brain';

/** How often to look for Ollama and the model until she has a brain. */
const POLL_MS = 4000;

/** After setup, how often to look for her brain while a CV waits on it. */
const WAITING_POLL_MS = 15000;

export type Look = BrainState | 'looking';

/** What the last look found; 'looking' before the first one is back. */
export type Found = Omit<BrainCheck, 'state'> & { state: Look };

export type Brain = {
  found: Found;
  /** The model suggested for this machine, once known. */
  model: string | null;
  windows: boolean;
  setWindows: (windows: boolean) => void;
  /** Looks straight away; `useAnyway` settles for a model outside the supported list. */
  check: (useAnyway?: boolean) => Promise<void>;
};

const NOT_FOUND: BrainCheck = {
  state: 'no-ollama',
  version: null,
  installed: [],
};

/** Why a CV read fails when no model is ready to read it. */
const NO_MODEL = 'MODEL_UNAVAILABLE';

/** A CV added before Kopi had a brain: its read failed for want of one. */
async function waitingCv() {
  const imports = await listCvImports();
  return imports.find(
    (item) =>
      item.status === 'failed' && item.diagnostics.errorCode === NO_MODEL,
  );
}

/** Reads a CV that was waiting for a brain, now there is one. */
export async function readWaitingCv(): Promise<boolean> {
  const waiting = await waitingCv();
  if (!waiting) return false;

  await retryCvImport(waiting.id);
  return true;
}

/**
 * After setup: if a CV is still waiting for Kopi's brain (they finished
 * before the download did), look for the brain every so often and read
 * the CV once it's there. Nothing to wait for, nothing happens. Only
 * looks while `active`: during setup, the brain step does this itself.
 */
export function useWaitingCvReader(active: boolean): void {
  useEffect(() => {
    if (!active) return;

    let stopped = false;
    let timer = 0;

    const look = async () => {
      try {
        const waiting = await waitingCv();
        if (stopped || !waiting) return;

        const { model } = await machineHints();
        const brain = await connectBrain(model);
        if (stopped) return;

        if (brain.state === 'ready') {
          await retryCvImport(waiting.id);
          return;
        }
      } catch {
        // Couldn't tell this time; look again later.
      }
      if (!stopped)
        timer = window.setTimeout(() => void look(), WAITING_POLL_MS);
    };

    void look();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [active]);
}

/**
 * Looks for Ollama and the model from the moment setup starts, then every
 * few seconds until she's connected, whichever step they're on. So the
 * brain can download in the background while they carry on, and setup
 * hears the moment it's ready without anyone pressing a button.
 */
export function useBrain(active: boolean): Brain {
  const [found, setFound] = useState<Found>({
    ...NOT_FOUND,
    state: 'looking',
  });
  const [model, setModel] = useState<string | null>(null);
  const [windows, setWindows] = useState(false);
  const lookRef = useRef<(useAnyway?: boolean) => Promise<void>>(
    async () => undefined,
  );

  useEffect(() => {
    void machineHints().then((hints) => {
      setWindows(hints.windows);
      setModel(hints.model);
    });
  }, []);

  useEffect(() => {
    if (!active || !model) return;

    let stopped = false;
    let timer = 0;

    const look = async (useAnyway = false) => {
      window.clearTimeout(timer);
      const result = await connectBrain(model, useAnyway).catch(
        () => NOT_FOUND,
      );
      if (stopped) return;

      setFound(result);
      if (result.state !== 'ready')
        timer = window.setTimeout(() => void look(), POLL_MS);
    };

    lookRef.current = look;
    void look();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [active, model]);

  return {
    found,
    model,
    windows,
    setWindows,
    check: (useAnyway = false) => lookRef.current(useAnyway),
  };
}
