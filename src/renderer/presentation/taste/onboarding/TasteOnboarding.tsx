import { Check, Copy, FileText } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import type { DocumentsImportOutput } from '../../../../shared/contracts/documents';
import {
  completeOnboarding,
  createTarget,
  importDocument,
  importDroppedDocument,
  listTargets,
  startCvImport,
  suggestRoles,
  updateProfile,
} from '../../../api';
import { Companion } from '../companion/Companion';
import { HoodPicker } from '../companion/HoodPicker';
import { DEFAULT_HOOD, saveHood, type HoodId } from '../companion/hoods';
import { JellyButton } from '../JellyButton';
import { aimSearch, LEVELS, startSearch } from '../searchSetup';
import { canSwitchTheme } from '../theme';
import { Sky } from '../Sky';
import { Stage } from '../Stage';
import wordmark from './assets/kopi-wordmark.png';
import {
  connectBrain,
  machineHints,
  MODEL_SIZES,
  type BrainState,
} from './brain';
import { matchPlaces, type Place } from './places';
import { Finale } from './Finale';
import { Intro } from './Intro';
import { readIntro, saveIntro, type IntroId } from './intros/choice';
import { IntroCards } from './intros/IntroCards';
import { IntroMix } from './intros/IntroMix';
import { IntroPicker } from './intros/IntroPicker';
import { IntroTeaser } from './intros/IntroTeaser';
import '../fonts.css';
import '../TasteShell.css';
import '../nav/TasteNav.css';
import './Onboarding.css';

/** The onboarding frames in the Figma file are drawn at this size. */
const FRAME_WIDTH = 1248;
const FRAME_HEIGHT = 766;

const STEPS = [
  'intro',
  'brain',
  'cv',
  'role',
  'location',
  'level',
  'name',
  'look',
] as const;
type Step = (typeof STEPS)[number];

const ROLE_IDEAS = [
  'Product designer',
  'Software engineer',
  'Marketing intern',
];
const PLACE_IDEAS = ['London', 'Manchester', 'Remote', 'United Kingdom'];
const LEVEL_SHAPES = ['burst', 'pink', 'blue', 'cloud'] as const;

export type Answers = {
  roles: string[];
  locations: string[];
  levels: string[];
  name: string;
  hood: HoodId;
};

/** How often to ask for CV-based roles while the CV is being read. */
const ROLES_POLL_MS = 3000;
const ROLES_POLL_LIMIT = 40;

/**
 * Roles suggested from the CV they just added, asked for while the role
 * step is open, and again while the CV is still being read.
 */
function useCvRoles(active: boolean) {
  const [result, setResult] = useState({
    roles: [] as string[],
    reading: false,
  });

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let tries = 0;
    let timer = 0;
    const ask = async () => {
      tries += 1;
      try {
        const answer = await suggestRoles();
        if (stopped) return;
        setResult({ roles: answer.roles, reading: answer.reading });
        if (answer.reading && tries < ROLES_POLL_LIMIT)
          timer = window.setTimeout(() => void ask(), ROLES_POLL_MS);
      } catch {
        // No suggestions; the app's own ideas stay.
      }
    };
    void ask();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [active]);

  return result;
}

/** Kopi's speech bubble; the tail points at Kopi. */
function Bubble({
  children,
  tail = 'left',
  className,
  style,
}: {
  children: React.ReactNode;
  tail?: 'left' | 'right' | 'side';
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <p
      className={`taste-ob-bubble${className ? ` ${className}` : ''}`}
      data-tail={tail}
      style={style}
      role="status"
    >
      {children}
    </p>
  );
}

function Heading({ title }: { title: string }) {
  return (
    <header className="taste-ob-heading">
      <h1>{title}</h1>
    </header>
  );
}

/**
 * The bottom of every step: the main button always sits in the same spot,
 * and only shows once the step has what it needs. A quieter way out sits
 * just under it.
 */
function Actions({
  primary,
  secondary,
}: {
  primary?: React.ReactNode;
  secondary?: React.ReactNode;
}) {
  return (
    <div className="taste-ob-actions">
      <div className="taste-ob-primary">{primary}</div>
      <div className="taste-ob-secondary">{secondary}</div>
    </div>
  );
}

function CopyLine({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <div className="taste-ob-command">
      <code>{command}</code>
      <button
        type="button"
        aria-label={copied ? 'Copied' : `Copy ${command}`}
        onClick={() => {
          void navigator.clipboard?.writeText(command).then(
            () => setCopied(true),
            () => undefined,
          );
          window.setTimeout(() => setCopied(false), 1600);
        }}
      >
        {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      </button>
    </div>
  );
}

/** Kopi needs Ollama and a model: install, pull, then "Done". */
function BrainStep({ onNext }: { onNext: () => void }) {
  const [windows, setWindows] = useState(false);
  const [model, setModel] = useState('qwen3.5:4b');
  const [state, setState] = useState<BrainState | 'idle' | 'checking'>('idle');
  const [found, setFound] = useState<{
    version: string | null;
    installed: string[];
  }>({ version: null, installed: [] });

  useEffect(() => {
    void machineHints().then((hints) => {
      setWindows(hints.windows);
      setModel(hints.model);
    });
  }, []);

  const check = async (useAnyway = false) => {
    setState('checking');
    const result = await connectBrain(model, useAnyway).catch(() => ({
      state: 'no-ollama' as const,
      version: null,
      installed: [],
    }));
    setFound(result);
    setState(result.state);
    if (result.state === 'ready') window.setTimeout(onNext, 1200);
  };

  const missing =
    state === 'no-ollama' || state === 'no-model' || state === 'wrong-model';

  const line = {
    idle: (
      <>
        Hey. First, let’s
        <br />
        get Ollama set up.
      </>
    ),
    checking: 'Hmm, lemme look… 👀',
    'no-ollama': (
      <>
        Hmm, no Ollama yet 🥲
        <br />
        Install it, open it, then hit Check again
      </>
    ),
    'no-model': (
      <>
        Ollama{found.version ? ` ${found.version}` : ''}’s here! 🙌
        <br />
        Now grab {model} ({MODEL_SIZES[model] ?? 'a few GB'}) with the last
        command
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

  return (
    <div className="taste-ob-step taste-ob-brain">
      {[
        { left: 86, top: 60, size: 84, tilt: 8, font: 40 },
        { left: 16, top: 671, size: 84, tilt: 8, font: 40 },
        { left: 262, top: 360, size: 150, tilt: -25, font: 82 },
        { left: 1058, top: 106, size: 150, tilt: 16, font: 82 },
        { left: 1036, top: 646, size: 150, tilt: -25, font: 82 },
      ].map((llama, index) => (
        <span
          key={index}
          className="taste-ob-llama"
          aria-hidden="true"
          style={
            {
              left: llama.left,
              top: llama.top,
              width: llama.size,
              height: llama.size,
              fontSize: llama.font,
              '--tilt': `${llama.tilt}deg`,
              '--delay': `${index * -0.9}s`,
            } as React.CSSProperties
          }
        >
          🦙
        </span>
      ))}

      {/* When something's missing Kopi pops up to say what. */}
      <Companion
        key={`kopi-${missing ? state : 'calm'}`}
        hood={DEFAULT_HOOD}
        className={`taste-ob-brain-kopi${missing ? ' taste-ob-pop' : ''}`}
      />
      <Bubble
        key={state}
        tail="side"
        className={`taste-ob-brain-bubble${missing ? ' taste-ob-pop' : ''}`}
      >
        {line}
      </Bubble>

      <div className="taste-ob-cards" aria-hidden="true">
        <span className="taste-ob-card-back" />
        <span className="taste-ob-card-middle" />
      </div>
      <section className="taste-ob-card taste-ob-brain-card">
        <h2>
          <span aria-hidden="true">🦙</span> A brain for Kopi.
        </h2>
        <p>
          Install Ollama so Kopi gets a brain that lives on your computer. No
          cloud, no snooping 🤫
        </p>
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
        <ol className="taste-ob-install">
          {windows ? (
            <>
              <li>
                Download Ollama from <strong>ollama.com/download</strong> and
                run the installer
              </li>
              <li>
                Open <strong>PowerShell</strong> and run this
              </li>
            </>
          ) : (
            <>
              <li>
                Open <strong>Terminal</strong>
              </li>
              <li>Copy and run these, one at a time</li>
            </>
          )}
        </ol>
        <p className="taste-ob-need">
          You’ll need <strong>Ollama</strong> (the latest from ollama.com) and
          the <strong>{model}</strong> model, {MODEL_SIZES[model] ?? 'a few GB'}
        </p>
        <div className="taste-ob-commands">
          {!windows && (
            <CopyLine command="curl -fsSL https://ollama.com/install.sh | sh" />
          )}
          <CopyLine command={`ollama pull ${model}`} />
        </div>
        {found.version && state !== 'no-ollama' && (
          <p className="taste-ob-found" role="status">
            ✓ Ollama {found.version}
            {state === 'ready'
              ? ` · ${model} ready`
              : state === 'no-model'
                ? ` · ${model} not downloaded yet`
                : ''}
          </p>
        )}
      </section>

      <Actions
        primary={
          <JellyButton
            size="lg"
            disabled={state === 'checking' || state === 'ready'}
            onClick={() => void check()}
          >
            {state === 'checking'
              ? 'Checking…'
              : state === 'idle'
                ? 'Continue'
                : 'Check again'}
          </JellyButton>
        }
        secondary={
          <>
            {state === 'wrong-model' && found.installed[0] && (
              <button
                type="button"
                className="taste-ob-link"
                onClick={() => void check(true)}
              >
                Use {found.installed[0]} anyway
              </button>
            )}
            {missing && (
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

/**
 * Pass the CV: drop it anywhere on the page or pick it. It's read in the
 * background while setup carries on.
 */
function CvStep({ onNext }: { onNext: () => void }) {
  const [file, setFile] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const depth = useRef(0);

  const take = async (pick: () => Promise<DocumentsImportOutput | null>) => {
    setBusy(true);
    setNote(null);
    try {
      const result = await pick();
      if (!result) {
        setNote('Hmm, that’s not a file I can read 😵‍💫 Try a PDF or Word doc?');
        return;
      }
      if (result.cancelled) return;

      setFile(result.item.originalName);
      try {
        await startCvImport(result.item.id);
        setNote('Ooh, juicy. I’ll read this while we keep going 📖');
      } catch {
        setNote(
          'Saved it! I can’t read it just yet, so you can kick it off from Profile 🫡',
        );
      }
    } catch (error) {
      setNote(
        error instanceof Error && error.message
          ? error.message
          : 'That one didn’t come through 😬 Try another?',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="taste-ob-step taste-ob-cv"
      data-dragging={dragging || undefined}
      onDragEnter={(event) => {
        event.preventDefault();
        depth.current += 1;
        setDragging(true);
      }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1);
        if (!depth.current) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        depth.current = 0;
        setDragging(false);
        const dropped = event.dataTransfer.files[0];
        if (dropped && !busy)
          void take(() => importDroppedDocument('cv', dropped));
      }}
    >
      <Heading title="Pass me your CV." />
      <Companion hood={DEFAULT_HOOD} className="taste-ob-cv-kopi" />
      <Bubble className="taste-ob-cv-bubble">
        {note ??
          (dragging
            ? 'Ooh yes, drop it anywhere! 🙌'
            : 'Give us an idea of what you’ve been up to')}
      </Bubble>

      <section
        className="taste-ob-drop"
        data-filled={file ? 'true' : undefined}
      >
        <span className="taste-ob-drop-handle" aria-hidden="true" />
        <span className="taste-ob-drop-paper" aria-hidden="true">
          {file ? <FileText /> : 'CV'}
        </span>
        <h2>{file ?? (dragging ? 'Let go to add it' : 'Drop your CV here')}</h2>
        <p className="taste-ob-eyebrow">
          {file ? 'READING IN THE BACKGROUND' : 'PDF OR WORD'}
        </p>
        {file ? (
          <button
            type="button"
            className="taste-ob-link taste-ob-replace"
            disabled={busy}
            onClick={() => void take(() => importDocument('cv'))}
          >
            Replace
          </button>
        ) : (
          <JellyButton
            size="sm"
            onClick={() => !busy && void take(() => importDocument('cv'))}
          >
            Add your CV
          </JellyButton>
        )}
      </section>

      <Actions
        primary={
          file && (
            <JellyButton size="lg" onClick={onNext}>
              Continue
            </JellyButton>
          )
        }
        secondary={
          !file && (
            <button type="button" className="taste-ob-link" onClick={onNext}>
              No CV yet? We can start from scratch.
            </button>
          )
        }
      />
      <div className="taste-ob-dropzone" aria-hidden="true" />
    </div>
  );
}

/**
 * Pick as many as you like: type and press Enter to add your own, or tap
 * the suggestions. With `suggest`, a dropdown offers matches as you type.
 */
function PickManyStep({
  title,
  placeholder,
  ideas,
  values,
  tone,
  bubble,
  skipLabel,
  suggest,
  ideasNote,
  onChange,
  onNext,
}: {
  title: string;
  placeholder: string;
  ideas: string[];
  values: string[];
  tone: 'coral' | 'green';
  bubble: string;
  skipLabel: string;
  suggest?: (query: string) => Place[];
  /** A line about where the ideas came from (e.g. "From your CV ✨"). */
  ideasNote?: string | null;
  onChange: (values: string[]) => void;
  onNext: (values: string[]) => void;
}) {
  const [text, setText] = useState('');
  const [highlight, setHighlight] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  const has = (value: string) =>
    values.some((item) => item.toLowerCase() === value.toLowerCase());
  const add = (value: string) => {
    const clean = value.trim();
    if (!clean) return values;
    const next = has(clean) ? values : [...values, clean];
    onChange(next);
    setText('');
    setHighlight(0);
    return next;
  };
  const toggle = (value: string) =>
    onChange(
      has(value)
        ? values.filter((item) => item.toLowerCase() !== value.toLowerCase())
        : [...values, value],
    );

  const matches = suggest
    ? suggest(text).filter((place) => !has(place.name))
    : [];
  const chips = [
    ...ideas,
    ...values.filter(
      (value) =>
        !ideas.some((idea) => idea.toLowerCase() === value.toLowerCase()),
    ),
  ];

  return (
    <div className="taste-ob-step taste-ob-answer">
      <Heading title={title} />
      <form
        className="taste-ob-input"
        data-tone={tone}
        onSubmit={(event) => event.preventDefault()}
      >
        <input
          ref={input}
          value={text}
          placeholder={placeholder}
          maxLength={120}
          aria-label={title}
          role={suggest ? 'combobox' : undefined}
          aria-expanded={suggest ? matches.length > 0 : undefined}
          aria-controls={suggest ? 'taste-ob-suggestions' : undefined}
          onChange={(event) => {
            setText(event.target.value);
            setHighlight(0);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' && matches.length) {
              event.preventDefault();
              setHighlight((highlight + 1) % matches.length);
            }
            if (event.key === 'ArrowUp' && matches.length) {
              event.preventDefault();
              setHighlight((highlight - 1 + matches.length) % matches.length);
            }
            // Enter turns what's typed (or the highlighted place) into a
            // selected badge; Continue moves on.
            if (event.key === 'Enter') {
              event.preventDefault();
              add(matches[highlight]?.name ?? text);
            }
          }}
        />
        {matches.length > 0 && (
          <ul
            id="taste-ob-suggestions"
            className="taste-ob-suggestions"
            role="listbox"
          >
            {matches.map((place, index) => (
              <li
                key={place.name}
                role="option"
                aria-selected={index === highlight}
                onMouseDown={(event) => {
                  event.preventDefault();
                  add(place.name);
                }}
                onMouseEnter={() => setHighlight(index)}
              >
                <strong>{place.name}</strong>
                <span>{place.kind}</span>
              </li>
            ))}
          </ul>
        )}
      </form>
      <div className="taste-ob-ideas">
        {chips.map((chip) => (
          <button
            key={chip}
            type="button"
            aria-pressed={has(chip)}
            onClick={() => toggle(chip)}
          >
            {chip.toUpperCase()}
          </button>
        ))}
      </div>
      {ideasNote && <p className="taste-ob-ideas-note">{ideasNote}</p>}
      <Actions
        primary={
          (values.length > 0 || text.trim() !== '') && (
            <JellyButton
              size="lg"
              onClick={() => {
                const typed = matches[highlight]?.name ?? text;
                onNext(typed.trim() ? add(typed) : values);
              }}
            >
              Continue
            </JellyButton>
          )
        }
        secondary={
          !values.length &&
          !text.trim() && (
            <button
              type="button"
              className="taste-ob-link"
              onClick={() => onNext(values)}
            >
              {skipLabel}
            </button>
          )
        }
      />
      <Companion hood={DEFAULT_HOOD} className="taste-ob-corner-kopi" />
      <Bubble tail="right" className="taste-ob-corner-bubble">
        {bubble}
      </Bubble>
    </div>
  );
}

function LevelStep({
  values,
  onChange,
  onNext,
}: {
  values: string[];
  onChange: (values: string[]) => void;
  onNext: () => void;
}) {
  return (
    <div className="taste-ob-step taste-ob-level">
      <Heading title="What level are we aiming for?" />
      <div className="taste-ob-badges" role="group" aria-label="Levels">
        {LEVELS.map((level, index) => (
          <button
            key={level}
            type="button"
            aria-pressed={values.includes(level)}
            className={`taste-ob-badge taste-ob-badge-${LEVEL_SHAPES[index % LEVEL_SHAPES.length]}`}
            onClick={() =>
              onChange(
                values.includes(level)
                  ? values.filter((item) => item !== level)
                  : LEVELS.filter(
                      (item) => item === level || values.includes(item),
                    ),
              )
            }
          >
            <span className="taste-ob-badge-shape">
              {values.includes(level) && <Check aria-hidden="true" />}
              {level}
            </span>
          </button>
        ))}
      </div>
      <Actions
        primary={
          values.length > 0 && (
            <JellyButton size="lg" onClick={onNext}>
              Lock it in
            </JellyButton>
          )
        }
        secondary={
          !values.length && (
            <button type="button" className="taste-ob-link" onClick={onNext}>
              No clue yet 🤷
            </button>
          )
        }
      />
      <Companion hood={DEFAULT_HOOD} className="taste-ob-corner-kopi" />
      <Bubble tail="right" className="taste-ob-corner-bubble">
        No wrong answers. Well… a few 😅
      </Bubble>
    </div>
  );
}

/** Their name, written by hand on a little ID card as they type. */
function NameStep({
  value,
  onChange,
  onNext,
}: {
  value: string;
  onChange: (value: string) => void;
  onNext: () => void;
}) {
  return (
    <div className="taste-ob-step taste-ob-name">
      <Heading title="What should we call you?" />
      <form
        className="taste-ob-id"
        onSubmit={(event) => {
          event.preventDefault();
          if (value.trim()) onNext();
        }}
      >
        <span className="taste-ob-id-slot" aria-hidden="true" />
        <div className="taste-ob-id-face">
          <label>
            <span>NAME</span>
            <input
              value={value}
              maxLength={60}
              autoFocus
              placeholder="Your name"
              onChange={(event) => onChange(event.target.value)}
            />
          </label>
        </div>
      </form>
      <p className="taste-ob-hint taste-ob-name-note">
        Pst… we won’t use this on your CV. It’s just so we know what to call you
        😗
      </p>
      <Actions
        primary={
          value.trim() && (
            <JellyButton size="lg" onClick={onNext}>
              That’s me
            </JellyButton>
          )
        }
      />
      <Companion hood={DEFAULT_HOOD} className="taste-ob-corner-kopi" />
      <Bubble tail="right" className="taste-ob-corner-bubble">
        {value.trim()
          ? `Nice to meet you, ${value.trim()}! 🫶`
          : 'I’m Kopi, btw 👋'}
      </Bubble>
    </div>
  );
}

function LookStep({
  value,
  busy,
  problem,
  onChange,
  onFinish,
}: {
  value: HoodId;
  busy: boolean;
  problem: string | null;
  onChange: (value: HoodId) => void;
  onFinish: () => void;
}) {
  return (
    <div className="taste-ob-step taste-ob-look">
      <Heading title="Pick your character." />
      <HoodPicker value={value} onChange={onChange} />
      <Actions
        primary={
          <JellyButton size="lg" disabled={busy} onClick={onFinish}>
            {busy ? 'Setting up…' : 'Select character'}
          </JellyButton>
        }
        secondary={
          problem && (
            <p className="taste-ob-problem" role="alert">
              {problem}
            </p>
          )
        }
      />
    </div>
  );
}

/**
 * Saves what was gathered and points the first search at it. Each part is
 * tried on its own, so one problem doesn't lose the rest; what failed is
 * reported.
 */
export async function saveAnswers(answers: Answers): Promise<string[]> {
  const problems: string[] = [];
  const attempt = async (what: string, work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (error) {
      const detail =
        error instanceof Error && error.message ? ` (${error.message})` : '';
      problems.push(`${what}${detail}`);
    }
  };

  saveHood(answers.hood);

  const name = answers.name.trim();
  if (name)
    await attempt('your name', () => updateProfile({ displayName: name }));

  const level = answers.levels.join(', ') || null;
  const location = answers.locations.join(', ').slice(0, 200) || null;
  if (answers.roles.length)
    await attempt('your roles', async () => {
      const existing = await listTargets();
      for (const role of answers.roles) {
        const known = existing.some(
          (target) => target.roleTitle.toLowerCase() === role.toLowerCase(),
        );
        if (!known)
          await createTarget({
            roleTitle: role,
            targetLevel: level,
            location,
            active: true,
          });
      }
    });

  // The search takes one level and place for now: the first picked.
  await attempt('your job search', async () => {
    const searchId = await aimSearch({
      roles: answers.roles,
      level: answers.levels[0] ?? null,
      location: answers.locations[0] ?? null,
    });
    if (searchId) void startSearch(searchId).catch(() => undefined);
  });

  return problems;
}

/** The intro that plays before hello: one of the variations. */
function ChosenIntro({
  intro,
  onBegin,
}: {
  intro: IntroId;
  onBegin: () => void;
}) {
  if (intro === 'mix') return <IntroMix onBegin={onBegin} />;
  if (intro === 'cards') return <IntroCards onBegin={onBegin} />;
  if (intro === 'teaser') return <IntroTeaser onBegin={onBegin} />;
  return <Intro onBegin={onBegin} />;
}

/**
 * Taste onboarding: Kopi says hello, then gets a brain (Ollama), reads the
 * CV in the background, and learns role, place, level, name and sidekick.
 * `replay` runs it again for someone already set up, without resetting.
 */
export function TasteOnboarding({
  onComplete,
  replay = false,
}: {
  onComplete: () => void;
  replay?: boolean;
}) {
  const [step, setStep] = useState<Step>('intro');
  // Which intro plays, and a count that replays it (dev picker).
  const [intro, setIntro] = useState<IntroId>(readIntro);
  const [introPlays, setIntroPlays] = useState(0);
  const pickIntro = (picked: IntroId) => {
    saveIntro(picked);
    setIntro(picked);
    setIntroPlays((plays) => plays + 1);
  };
  const [answers, setAnswers] = useState<Answers>({
    roles: [],
    locations: [],
    levels: [],
    name: '',
    hood: DEFAULT_HOOD,
  });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Set up: the ID card drops in before the app opens.
  const [finale, setFinale] = useState(false);
  const index = STEPS.indexOf(step);
  const cvRoles = useCvRoles(step === 'role');

  const next = () => setStep(STEPS[Math.min(index + 1, STEPS.length - 1)]);
  const back = () => setStep(STEPS[Math.max(index - 1, 0)]);
  const set = (patch: Partial<Answers>) =>
    setAnswers((current) => ({ ...current, ...patch }));

  const finish = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const problems = await saveAnswers(answers);
      if (problems.length) {
        setProblem(
          `Oops, couldn’t save ${problems.join(' or ')} 😭 Try again?`,
        );
        return;
      }
      if (!replay) await completeOnboarding();
      setFinale(true);
    } catch (error) {
      setProblem(
        `Couldn’t finish setting up${
          error instanceof Error && error.message ? ` (${error.message})` : ''
        }. Try again?`,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="taste-shell taste-onboarding"
      data-testid="taste-onboarding"
    >
      <Sky area="onboarding" />
      <Stage label="Getting started" width={FRAME_WIDTH} height={FRAME_HEIGHT}>
        {step !== 'intro' && !finale && (
          <img className="taste-ob-wordmark" src={wordmark} alt="Kopi" />
        )}
        {finale && <Finale onDone={onComplete} />}
        <div className="taste-ob-page" key={step} hidden={finale}>
          {step === 'intro' && (
            <ChosenIntro
              key={`${intro}-${introPlays}`}
              intro={intro}
              onBegin={next}
            />
          )}
          {step === 'brain' && <BrainStep onNext={next} />}
          {step === 'cv' && <CvStep onNext={next} />}
          {step === 'role' && (
            <PickManyStep
              title="Where are we heading?"
              placeholder="Product designer"
              ideas={cvRoles.roles.length ? cvRoles.roles : ROLE_IDEAS}
              ideasNote={
                cvRoles.roles.length
                  ? 'Picked from your CV ✨'
                  : cvRoles.reading
                    ? 'Reading your CV for ideas… 📖'
                    : null
              }
              values={answers.roles}
              tone="coral"
              bubble="Dream role? Maybe role? Pick a few, no pressure 💅"
              skipLabel="Still figuring it out"
              onChange={(roles) => set({ roles })}
              onNext={(roles) => {
                set({ roles });
                next();
              }}
            />
          )}
          {step === 'location' && (
            <PickManyStep
              title="Where should we look?"
              placeholder="Type a city or country"
              ideas={PLACE_IDEAS}
              values={answers.locations}
              tone="green"
              bubble="Close to home or far away? I’ll pack a bag 🧳"
              skipLabel="Anywhere’s fine"
              suggest={matchPlaces}
              onChange={(locations) => set({ locations })}
              onNext={(locations) => {
                set({ locations });
                next();
              }}
            />
          )}
          {step === 'level' && (
            <LevelStep
              values={answers.levels}
              onChange={(levels) => set({ levels })}
              onNext={next}
            />
          )}
          {step === 'name' && (
            <NameStep
              value={answers.name}
              onChange={(name) => set({ name })}
              onNext={next}
            />
          )}
          {step === 'look' && (
            <LookStep
              value={answers.hood}
              busy={busy}
              problem={problem}
              onChange={(hood) => set({ hood })}
              onFinish={() => void finish()}
            />
          )}
        </div>
      </Stage>
      {step === 'intro' && canSwitchTheme && (
        <IntroPicker value={intro} onPick={pickIntro} />
      )}
      {step !== 'intro' && !finale && (
        <nav className="taste-nav" aria-label="Pages">
          <button
            type="button"
            className="taste-nav-back"
            aria-label="Back"
            title="Back"
            onClick={back}
          >
            <span aria-hidden="true" />
          </button>
        </nav>
      )}
    </div>
  );
}
