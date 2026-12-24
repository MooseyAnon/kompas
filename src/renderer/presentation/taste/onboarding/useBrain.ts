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

export const DEFAULT_MODEL = 'qwen3.5:4b';

export type Look = BrainState | 'looking';

/** What the last look found; 'looking' before the first one is back. */
export type Found = Omit<BrainCheck, 'state'> & { state: Look };

export type Brain = {
  found: Found;
  /** The model suggested for this machine, once known. */
  model: string | null;
  windows: boolean;
  setWindows: (windows: boolean) => void;
  /** Looks straight away; `useAnyway` settles for a model that isn't Qwen. */
  check: (useAnyway?: boolean) => Promise<void>;
};

const NOT_FOUND: BrainCheck = {
  state: 'no-ollama',
  version: null,
  installed: [],
};

/** Why a CV read fails when no model is ready to read it. */
const NO_MODEL = 'MODEL_UNAVAILABLE';

/**
 * Reads a CV that was added before Kopi had a brain: its read failed for
 * want of a model, so it's tried again now there is one.
 */
export async function readWaitingCv(): Promise<boolean> {
  const imports = await listCvImports();
  const waiting = imports.find(
    (item) =>
      item.status === 'failed' && item.diagnostics.errorCode === NO_MODEL,
  );
  if (!waiting) return false;

  await retryCvImport(waiting.id);
  return true;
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
