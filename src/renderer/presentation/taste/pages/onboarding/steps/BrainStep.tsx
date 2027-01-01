import { Check } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { webListBrowsers } from '../../../../../api';
import { JellyButton } from '../../../JellyButton';
import { DEFAULT_MODEL, MODEL_SIZES } from '../../../brain/brain';
import { checkMic, type MicResult } from './micCheck';
import { Actions, CopyLine, Heading, SetupKopi } from '../pieces';
import type { Brain, Look } from '../../../brain/useBrain';

/** How long "Brain connected" shows before setup moves on. */
const READY_PAUSE_MS = 1800;

/** How often to look for Chrome or Edge again while none is found. */
const BROWSER_POLL_MS = 4000;

/** The mic check: not tried, listening now, or how it went. */
type Mic = 'idle' | 'listening' | MicResult;

/**
 * The browser job search drives in the background (Chrome or Edge), once
 * one is found. Looks again every few seconds until then, so installing
 * one ticks it off.
 */
function useJobBrowser(): string | null | undefined {
  const [browser, setBrowser] = useState<string | null | undefined>();

  useEffect(() => {
    let stopped = false;
    let timer = 0;

    const look = async () => {
      const found = await webListBrowsers()
        .then(
          (result) =>
            result.browsers.find((item) => item.detected && item.supported)
              ?.displayName ?? null,
        )
        .catch(() => null);
      if (stopped) return;

      setBrowser(found);
      if (!found) timer = window.setTimeout(() => void look(), BROWSER_POLL_MS);
    };

    void look();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, []);

  return browser;
}

/** The mic row's line, for each way the check can go. */
function micLine(mic: Mic): React.ReactNode {
  return {
    idle: 'So you can talk to her instead of typing. Say anything',
    listening: 'Listening… say hi 👋',
    heard: 'She heard you 👂',
    quiet: 'Didn’t catch that. Try again, a bit louder?',
    denied: (
      <>
        No mic access, so you’ll type to her. Turn it on in System Settings →
        Privacy &amp; Security → Microphone
      </>
    ),
    'no-mic': 'No mic found, so you’ll type to her. That’s fine too',
  }[mic];
}

/** The mic check is over, one way or another: nothing more to wait on. */
const micSettled = (mic: Mic) =>
  mic === 'heard' || mic === 'denied' || mic === 'no-mic';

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
        Ollama’s here! 🙌 Grab my brain,
        <br />
        then carry on while it downloads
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
 * off as setup spots it: get Ollama, open it, download her brain. While
 * it downloads, two quick ones: a mic check, so macOS asks for the mic
 * now rather than mid-answer, and Chrome or Edge, which job search reads
 * job pages with. Setup keeps watching the brain while they carry on;
 * once everything's done here, it moves on by itself.
 */
export function BrainStep({
  brain,
  onNext,
}: {
  brain: Brain;
  onNext: () => void;
}) {
  const { found, check, windows, setWindows } = brain;
  const shown = brain.model ?? DEFAULT_MODEL;
  const size = MODEL_SIZES[shown] ?? 'a few GB';
  const hasOllama = found.state !== 'looking' && found.state !== 'no-ollama';
  const ready = found.state === 'ready';
  const current = hasOllama ? 3 : 1;

  const browser = useJobBrowser();
  const [mic, setMic] = useState<Mic>('idle');
  const [level, setLevel] = useState(0);
  const listen = async () => {
    setMic('listening');
    setMic(await checkMic(setLevel));
    setLevel(0);
  };

  const ticked =
    Number(hasOllama) * 2 +
    Number(ready) +
    Number(Boolean(browser)) +
    Number(mic === 'heard');
  // Everything done: it moves on by itself, as it always has.
  const allDone = ready && Boolean(browser) && micSettled(mic);

  const nextRef = useRef(onNext);
  nextRef.current = onNext;
  useEffect(() => {
    if (!allDone) return;
    const timer = window.setTimeout(() => nextRef.current(), READY_PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [allDone]);

  return (
    <div className="taste-ob-step taste-ob-brain">
      <Heading title="A brain for *Kompas*." />
      <p className="taste-ob-lede">
        Kompas thinks with Ollama, right on your computer. No cloud, no snooping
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
            title="Download Kompas’s brain"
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

      <section className="taste-ob-card taste-ob-extras-card">
        <p className="taste-ob-tasks-label">While her brain downloads</p>
        <ol className="taste-ob-tasks" start={4}>
          <Task
            number={4}
            title="Let Kompas hear you"
            done={mic === 'heard'}
            current={mic === 'listening'}
          >
            <div className="taste-ob-mic">
              <p>{micLine(mic)}</p>
              {mic === 'listening' ? (
                <span className="taste-ob-mic-level" aria-hidden="true">
                  <span
                    style={{ transform: `scaleX(${Math.min(1, level * 12)})` }}
                  />
                </span>
              ) : (
                mic !== 'heard' &&
                mic !== 'no-mic' && (
                  <button
                    type="button"
                    className="taste-ob-mic-button"
                    onClick={() => void listen()}
                  >
                    🎙️ {mic === 'idle' ? 'Say hi' : 'Try again'}
                  </button>
                )
              )}
            </div>
          </Task>
          <Task
            number={5}
            title="A browser for job hunting"
            done={Boolean(browser)}
            current={false}
          >
            <p>
              {browser === undefined
                ? 'Looking for Chrome or Edge…'
                : browser
                  ? `${browser} found. I’ll use it to read job pages`
                  : 'I read job pages with Google Chrome or Microsoft Edge. ' +
                    'Get Chrome from google.com/chrome and I’ll spot it'}
            </p>
          </Task>
        </ol>
      </section>

      <SetupKopi
        className="taste-ob-brain-kopi"
        tail="left"
        line={kopiLine(found.state, shown)}
        cheer={ticked}
      />

      <Actions
        primary={
          hasOllama &&
          !allDone && (
            <JellyButton size="lg" onClick={onNext}>
              {ready ? 'Continue' : 'Carry on while it downloads'}
            </JellyButton>
          )
        }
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
            {!ready && !hasOllama && (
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
