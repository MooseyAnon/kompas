import { Check } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import {
  connectBrain,
  machineHints,
  MODEL_SIZES,
  type BrainCheck,
  type BrainState,
} from './brain';
import { Actions, CopyLine, Heading, SetupKopi } from './pieces';

/** How often to look for Ollama and the model while the step is open. */
const POLL_MS = 4000;

/** How long "Brain connected" shows before setup moves on. */
const READY_PAUSE_MS = 1800;

const DEFAULT_MODEL = 'qwen3.5:4b';

type Look = BrainState | 'looking';

/** What the last look found; 'looking' before the first one is back. */
type Found = Omit<BrainCheck, 'state'> & { state: Look };

const NOT_FOUND: BrainCheck = {
  state: 'no-ollama',
  version: null,
  installed: [],
};

/**
 * Looks for Ollama and the model as soon as the step opens, then again
 * every few seconds, so the checklist ticks itself as they go. `check`
 * looks straight away; `useAnyway` settles for a model that isn't Qwen.
 */
function useBrainLook(model: string | null, onReady: () => void) {
  const [found, setFound] = useState<Found>({
    ...NOT_FOUND,
    state: 'looking',
  });
  const readyRef = useRef(onReady);
  readyRef.current = onReady;
  const lookRef = useRef<(useAnyway?: boolean) => Promise<void>>(
    async () => undefined,
  );

  useEffect(() => {
    if (!model) return;

    let stopped = false;
    let timer = 0;

    const look = async (useAnyway = false) => {
      window.clearTimeout(timer);
      const result = await connectBrain(model, useAnyway).catch(
        () => NOT_FOUND,
      );
      if (stopped) return;

      setFound(result);
      if (result.state === 'ready') {
        timer = window.setTimeout(() => readyRef.current(), READY_PAUSE_MS);
        return;
      }
      timer = window.setTimeout(() => void look(), POLL_MS);
    };

    lookRef.current = look;
    void look();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [model]);

  return { found, check: (useAnyway = false) => lookRef.current(useAnyway) };
}

/** What Kopi says while they set her up. */
function kopiLine(state: Look, model: string): React.ReactNode {
  return {
    looking: 'Lemme see if I’ve got a brain yet… 👀',
    'no-ollama': (
      <>
        No Ollama yet 🥲
        <br />
        Do step 1 and I’ll spot it
      </>
    ),
    'no-model': (
      <>
        Ollama’s here! 🙌
        <br />
        Now grab my brain
      </>
    ),
    'wrong-model': (
      <>
        I see other models, but
        <br />I work best with {model} 🧠
      </>
    ),
    ready: 'Brain connected. I feel smarter already 🤓',
  }[state];
}

function Task({
  number,
  title,
  done,
  current,
  children,
}: {
  number: number;
  title: string;
  done: boolean;
  current: boolean;
  children: React.ReactNode;
}) {
  return (
    <li
      className="taste-ob-task"
      data-done={done || undefined}
      data-current={current || undefined}
    >
      <span className="taste-ob-task-tick" aria-hidden="true">
        {done ? <Check /> : number}
      </span>
      <div className="taste-ob-task-body">
        <h3>
          {title}
          {done && <span className="taste-ob-visually-hidden"> (done)</span>}
        </h3>
        {children}
      </div>
    </li>
  );
}

/**
 * Kopi needs Ollama and a model. Three things to do, each ticking itself
 * off as the app spots it: get Ollama, open it, download her brain. It
 * moves on by itself once she's connected; they can skip it for later.
 */
export function BrainStep({ onNext }: { onNext: () => void }) {
  const [windows, setWindows] = useState(false);
  const [model, setModel] = useState<string | null>(null);
  const { found, check } = useBrainLook(model, onNext);

  useEffect(() => {
    void machineHints().then((hints) => {
      setWindows(hints.windows);
      setModel(hints.model);
    });
  }, []);

  const shown = model ?? DEFAULT_MODEL;
  const size = MODEL_SIZES[shown] ?? 'a few GB';
  const hasOllama = found.state !== 'looking' && found.state !== 'no-ollama';
  const ready = found.state === 'ready';
  const current = hasOllama ? 3 : 1;
  const ticked = Number(hasOllama) * 2 + Number(ready);

  return (
    <div className="taste-ob-step taste-ob-brain">
      <Heading title="A brain for *Kopi*." />
      <p className="taste-ob-lede">
        Kopi thinks with Ollama, right on your computer. No cloud, no snooping
        🤫
      </p>

      <section className="taste-ob-card taste-ob-brain-card">
        <div
          className="taste-ob-segmented"
          role="radiogroup"
          aria-label="Your computer"
        >
          {[
            ['Mac & Linux', false],
            ['Windows', true],
          ].map(([label, value]) => (
            <button
              key={String(label)}
              type="button"
              role="radio"
              aria-checked={windows === value}
              onClick={() => setWindows(Boolean(value))}
            >
              {label}
            </button>
          ))}
        </div>

        <ol className="taste-ob-tasks">
          <Task
            number={1}
            title="Get Ollama"
            done={hasOllama}
            current={current === 1}
          >
            {windows ? (
              <p>
                Download it from <strong>ollama.com/download</strong> and run
                the installer
              </p>
            ) : (
              <>
                <p>
                  Paste this into <strong>Terminal</strong>
                </p>
                <CopyLine command="curl -fsSL https://ollama.com/install.sh | sh" />
              </>
            )}
          </Task>
          <Task
            number={2}
            title="Open it"
            done={hasOllama}
            current={current === 1}
          >
            <p>It runs quietly in the background. Keep it open</p>
          </Task>
          <Task
            number={3}
            title="Download Kopi’s brain"
            done={ready}
            current={current === 3 && !ready}
          >
            <p>
              The <strong>{shown}</strong> model, {size}.
              {windows ? ' In PowerShell:' : ' In Terminal:'}
            </p>
            <CopyLine command={`ollama pull ${shown}`} />
          </Task>
        </ol>

        <p className="taste-ob-found" role="status">
          {ready
            ? `✓ Ollama ${found.version ?? ''} · ${shown} ready`
            : hasOllama
              ? `✓ Ollama ${found.version ?? ''} · waiting for ${shown}…`
              : 'Looking for Ollama…'}
        </p>
      </section>

      <SetupKopi
        className="taste-ob-brain-kopi"
        tail="left"
        line={kopiLine(found.state, shown)}
        cheer={ticked}
      />

      <Actions
        secondary={
          <>
            {found.state === 'wrong-model' && found.installed[0] && (
              <button
                type="button"
                className="taste-ob-link"
                onClick={() => void check(true)}
              >
                Use {found.installed[0]} anyway
              </button>
            )}
            {!ready && (
              <button type="button" className="taste-ob-link" onClick={onNext}>
                Skip for now, I’ll do it later
              </button>
            )}
          </>
        }
      />
    </div>
  );
}
