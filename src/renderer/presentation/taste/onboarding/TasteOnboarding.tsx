import { ArrowUpRight, Check, Copy, FileText } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import type { DocumentsImportOutput } from '../../../../shared/contracts/documents';
import {
  completeOnboarding,
  createTarget,
  importDocument,
  importDroppedDocument,
  listTargets,
  startCvImport,
  updateProfile,
} from '../../../api';
import { CHARACTERS, saveCharacter, type CharacterId } from '../character';
import { JellyButton } from '../JellyButton';
import { aimSearch, startSearch } from '../searchSetup';
import { Sky } from '../Sky';
import { Stage } from '../Stage';
import kopiFront from './assets/kopi-front.png';
import kopiPointingSmall from './assets/kopi-pointing-small.png';
import wordmark from './assets/kopi-wordmark.png';
import { connectBrain, machineHints, type BrainState } from './brain';
import { matchPlaces, type Place } from './places';
import { Intro } from './Intro';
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
  'character',
] as const;
type Step = (typeof STEPS)[number];

const ROLE_IDEAS = [
  'Product designer',
  'Software engineer',
  'Marketing intern',
];
const PLACE_IDEAS = ['London', 'Manchester', 'Remote', 'United Kingdom'];
const LEVELS = [
  'Internship',
  'Grad scheme',
  'Junior',
  'Mid-level',
  'Senior',
  'Staff',
  'Lead',
  'Principal',
];
const LEVEL_SHAPES = ['burst', 'pink', 'blue', 'cloud'] as const;

export type Answers = {
  roles: string[];
  locations: string[];
  levels: string[];
  name: string;
  character: CharacterId;
};

/** Kopi's speech bubble; the tail points at Kopi. */
function Bubble({
  children,
  tail = 'left',
  className,
  style,
}: {
  children: React.ReactNode;
  tail?: 'left' | 'right';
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

function Heading({ eyebrow, title }: { eyebrow?: string; title: string }) {
  return (
    <header className="taste-ob-heading">
      {eyebrow && <p className="taste-ob-eyebrow">{eyebrow}</p>}
      <h1>{title}</h1>
    </header>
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

  useEffect(() => {
    void machineHints().then((hints) => {
      setWindows(hints.windows);
      setModel(hints.model);
    });
  }, []);

  const check = async () => {
    setState('checking');
    const next = await connectBrain(model).catch(() => 'no-ollama' as const);
    setState(next);
    if (next === 'ready') window.setTimeout(onNext, 900);
  };

  const line = {
    idle: (
      <>
        Hey. First, let’s
        <br />
        get Ollama set up.
      </>
    ),
    checking: 'Hmm, let me look…',
    'no-ollama': 'I can’t find Ollama yet. Is it installed and open?',
    'no-model': 'Ollama’s here! Now grab the model with the last command.',
    ready: 'Brain connected. I feel smarter already.',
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

      <img className="taste-ob-brain-kopi" src={kopiFront} alt="" />
      <Bubble className="taste-ob-brain-bubble">{line}</Bubble>

      <div className="taste-ob-cards" aria-hidden="true">
        <span className="taste-ob-card-back" />
        <span className="taste-ob-card-middle" />
      </div>
      <section className="taste-ob-card taste-ob-brain-card">
        <h2>
          <span aria-hidden="true">🦙</span> A brain for Kopi.
        </h2>
        <p>Install Ollama so Kopi can run an AI model on your computer.</p>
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
        <div className="taste-ob-commands">
          {!windows && (
            <CopyLine command="curl -fsSL https://ollama.com/install.sh | sh" />
          )}
          <CopyLine command={`ollama pull ${model}`} />
        </div>
      </section>

      <div className="taste-ob-brain-actions">
        <JellyButton
          size="lg"
          disabled={state === 'checking' || state === 'ready'}
          onClick={() => void check()}
        >
          {state === 'checking' ? 'CHECKING…' : 'DONEEEE'}
        </JellyButton>
        {(state === 'no-ollama' || state === 'no-model') && (
          <button type="button" className="taste-ob-link" onClick={onNext}>
            Skip for now — I’ll set it up later
          </button>
        )}
      </div>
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
        setNote('That didn’t look like a file. Try a PDF or Word doc.');
        return;
      }
      if (result.cancelled) return;

      setFile(result.item.originalName);
      try {
        await startCvImport(result.item.id);
        setNote('Ooh. I’ll read this while we keep going.');
      } catch {
        setNote(
          'Saved it! I couldn’t start reading it yet; you can from Profile.',
        );
      }
    } catch (error) {
      setNote(
        error instanceof Error && error.message
          ? error.message
          : 'That file didn’t come through. Try another?',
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
      <Heading eyebrow="NICE. NOW, YOUR STORY." title="Pass me your CV." />
      <img className="taste-ob-cv-kopi" src={kopiPointingSmall} alt="" />
      <Bubble className="taste-ob-cv-bubble">
        {note ??
          (dragging
            ? 'Ooh, yes. Drop it anywhere!'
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
          <JellyButton size="sm" onClick={onNext}>
            Next
            <ArrowUpRight aria-hidden="true" />
          </JellyButton>
        ) : (
          <JellyButton
            size="sm"
            disabled={busy}
            onClick={() => void take(() => importDocument('cv'))}
          >
            {busy ? 'Adding…' : 'Add your file'}
          </JellyButton>
        )}
      </section>

      {!file && (
        <button
          type="button"
          className="taste-ob-link taste-ob-cv-skip"
          onClick={onNext}
        >
          No CV yet? We can start from scratch.
        </button>
      )}
      <div className="taste-ob-dropzone" aria-hidden="true" />
    </div>
  );
}

/**
 * Pick as many as you like: type and press Enter to add your own, or tap
 * the suggestions. With `suggest`, a dropdown offers matches as you type.
 */
function PickManyStep({
  eyebrow,
  title,
  placeholder,
  ideas,
  values,
  tone,
  bubble,
  skipLabel,
  suggest,
  onChange,
  onNext,
}: {
  eyebrow: string;
  title: string;
  placeholder: string;
  ideas: string[];
  values: string[];
  tone: 'coral' | 'green';
  bubble: string;
  skipLabel: string;
  suggest?: (query: string) => Place[];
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
      <Heading eyebrow={eyebrow} title={title} />
      <form
        className="taste-ob-input"
        data-tone={tone}
        onSubmit={(event) => {
          event.preventDefault();
          const typed = matches[highlight]?.name ?? text;
          const next = typed.trim() ? add(typed) : values;
          if (next.length) onNext(next);
        }}
      >
        <input
          ref={input}
          value={text}
          placeholder={values.length ? 'Add another…' : placeholder}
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
            // Enter adds what's typed (or the highlighted place); the arrow
            // button moves on.
            if (event.key === 'Enter') {
              event.preventDefault();
              add(matches[highlight]?.name ?? text);
            }
          }}
        />
        <button
          type="submit"
          aria-label="Continue"
          disabled={!values.length && !text.trim()}
        >
          <ArrowUpRight aria-hidden="true" />
        </button>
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
            {has(chip) && <Check aria-hidden="true" />}
            {chip.toUpperCase()}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="taste-ob-link"
        onClick={() => onNext(values)}
      >
        {values.length ? 'That’s all' : skipLabel}
      </button>
      <img className="taste-ob-corner-kopi" src={kopiFront} alt="" />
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
      <Heading
        eyebrow="YOUR DIRECTION · LEVEL"
        title="What level are we aiming for?"
      />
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
      <p className="taste-ob-hint">Pick as many as fit.</p>
      <div className="taste-ob-actions">
        <JellyButton disabled={!values.length} onClick={onNext}>
          That’s me
          <ArrowUpRight aria-hidden="true" />
        </JellyButton>
        <button type="button" className="taste-ob-link" onClick={onNext}>
          Not sure yet
        </button>
      </div>
      <img className="taste-ob-corner-kopi" src={kopiFront} alt="" />
      <Bubble tail="right" className="taste-ob-corner-bubble">
        No wrong answers. Well, a few.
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
      <Heading eyebrow="ALMOST THERE" title="What should we call you?" />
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
        We won’t use this on your CV. It’s just so we know what to call you.
      </p>
      <div className="taste-ob-actions">
        <JellyButton disabled={!value.trim()} onClick={onNext}>
          That’s me
          <ArrowUpRight aria-hidden="true" />
        </JellyButton>
      </div>
      <img className="taste-ob-corner-kopi" src={kopiFront} alt="" />
      <Bubble tail="right" className="taste-ob-corner-bubble">
        {value.trim()
          ? `Nice to meet you, ${value.trim()}.`
          : 'I’m Kopi, by the way.'}
      </Bubble>
    </div>
  );
}

function CharacterStep({
  value,
  busy,
  problem,
  onChange,
  onFinish,
}: {
  value: CharacterId;
  busy: boolean;
  problem: string | null;
  onChange: (value: CharacterId) => void;
  onFinish: () => void;
}) {
  return (
    <div className="taste-ob-step taste-ob-character">
      <Heading eyebrow="LAST THING" title="Pick your sidekick." />
      <div
        className="taste-ob-characters"
        role="radiogroup"
        aria-label="Sidekick"
      >
        {CHARACTERS.map((character) => (
          <button
            key={character.id}
            type="button"
            role="radio"
            aria-checked={value === character.id}
            onClick={() => onChange(character.id)}
          >
            <img
              src={character.image}
              alt=""
              data-pixelated={character.pixelated || undefined}
            />
            <strong>{character.name}</strong>
            <span>{character.line}</span>
          </button>
        ))}
      </div>
      <div className="taste-ob-actions">
        <JellyButton size="lg" disabled={busy} onClick={onFinish}>
          {busy ? 'SETTING UP…' : 'LETGOOO'}
        </JellyButton>
        {problem && (
          <p className="taste-ob-problem" role="alert">
            {problem}
          </p>
        )}
      </div>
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

  saveCharacter(answers.character);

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
  const [answers, setAnswers] = useState<Answers>({
    roles: [],
    locations: [],
    levels: [],
    name: '',
    character: 'kopi',
  });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const index = STEPS.indexOf(step);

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
        setProblem(`Couldn’t save ${problems.join(' or ')}. Try again?`);
        return;
      }
      if (!replay) await completeOnboarding();
      onComplete();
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
        {step !== 'intro' && (
          <img className="taste-ob-wordmark" src={wordmark} alt="Kopi" />
        )}
        <div className="taste-ob-page" key={step}>
          {step === 'intro' && <Intro onBegin={next} />}
          {step === 'brain' && <BrainStep onNext={next} />}
          {step === 'cv' && <CvStep onNext={next} />}
          {step === 'role' && (
            <PickManyStep
              eyebrow="YOUR DIRECTION · ROLES"
              title="Where are we heading?"
              placeholder="Product designer"
              ideas={ROLE_IDEAS}
              values={answers.roles}
              tone="coral"
              bubble="A dream role. A maybe. Pick a few!"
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
              eyebrow="YOUR DIRECTION · PLACES"
              title="Where should we look?"
              placeholder="Type a city or country"
              ideas={PLACE_IDEAS}
              values={answers.locations}
              tone="green"
              bubble="Close to home or far away? I’ll pack a bag."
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
          {step === 'character' && (
            <CharacterStep
              value={answers.character}
              busy={busy}
              problem={problem}
              onChange={(character) => set({ character })}
              onFinish={() => void finish()}
            />
          )}
        </div>
      </Stage>
      {step !== 'intro' && (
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
