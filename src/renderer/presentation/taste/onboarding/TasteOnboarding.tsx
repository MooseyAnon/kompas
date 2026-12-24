import { Check, FileText } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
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
import { HoodPicker } from '../companion/HoodPicker';
import { readHood, saveHood, type HoodId } from '../companion/hoods';
import { JellyButton } from '../JellyButton';
import { aimSearch, LEVELS, startSearch } from '../searchSetup';
import { canSwitchTheme } from '../theme';
import { Stage } from '../Stage';
import wordmark from './assets/kopi-wordmark.png';
import { BrainStep } from './BrainStep';
import { BrainTag } from './BrainTag';
import { matchPlaces, type Place } from './places';
import { Finale } from './Finale';
import { Intro } from './Intro';
import { readIntro, saveIntro, type IntroId } from './intros/choice';
import { IntroCards } from './intros/IntroCards';
import { IntroMix } from './intros/IntroMix';
import { IntroPicker } from './intros/IntroPicker';
import { IntroTeaser } from './intros/IntroTeaser';
import { Actions, Heading, SetupBackdrop, SetupKopi } from './pieces';
import { readWaitingCv, useBrain } from './useBrain';
import { useCvFacts } from './useCvFacts';
import '../fonts.css';
import '../TasteShell.css';
import '../nav/TasteNav.css';
import './Onboarding.css';
import './Setup.css';

/** The onboarding frames in the Figma file are drawn at this size. */
const FRAME_WIDTH = 1248;
const FRAME_HEIGHT = 766;

/**
 * Name comes straight after the CV, so it can be filled in from it. Roles
 * come late: suggesting them needs the CV read, and the brain that reads
 * it may still be downloading, so this gives it the most time. Picking
 * their character ends it, and leads into their ID card.
 */
const STEPS = [
  'intro',
  'brain',
  'cv',
  'name',
  'level',
  'location',
  'role',
  'look',
] as const;
type Step = (typeof STEPS)[number];

/** How long a step takes to blur away before the next writes in. */
const LEAVE_MS = 380;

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
 * step is open, and again while the CV is still being read. A new
 * `refresh` asks again, for a CV whose reading has just started.
 */
function useCvRoles(active: boolean, refresh: number) {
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
  }, [active, refresh]);

  return result;
}

/**
 * Pass the CV: drop it anywhere on the page or pick it. It's read in the
 * background while setup carries on.
 */
function CvStep({
  brainReady,
  onNext,
}: {
  /** Without a brain the CV is kept, and read once she has one. */
  brainReady: boolean;
  onNext: () => void;
}) {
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
        setNote(
          brainReady
            ? 'Ooh, juicy. I’ll read this while we keep going 📖'
            : 'Got it! I’ll read it once my brain’s downloaded 🧠',
        );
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
      <Heading title="Pass me your *CV*." tone="pink" />
      <SetupKopi
        className="taste-ob-cv-kopi"
        tail="left"
        cheer={file ?? (dragging ? 'dragging' : '')}
        line={
          note ??
          (dragging
            ? 'Ooh yes, drop it anywhere! 🙌'
            : 'Give us an idea of what you’ve been up to')
        }
      />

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
          {file
            ? brainReady
              ? 'READING IN THE BACKGROUND'
              : 'READ ONCE KOPI’S BRAIN IS READY'
            : 'PDF OR WORD'}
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
      <Heading title={title} tone={tone === 'coral' ? 'pink' : 'blue'} />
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
      <div className="taste-ob-ideas" data-tone={tone}>
        {chips.map((chip) => (
          <button
            key={chip}
            type="button"
            aria-pressed={has(chip)}
            onClick={() => toggle(chip)}
          >
            {chip}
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
      <SetupKopi line={bubble} cheer={values.length} />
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
      <Heading title="What *level* are we aiming for?" />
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
      <SetupKopi
        line="No wrong answers. Well… a few 😅"
        cheer={values.length}
      />
    </div>
  );
}

/**
 * Their name, written by hand on a little ID card as they type. When the
 * CV has been read and they haven't typed, it starts with the CV's name.
 */
function NameStep({
  value,
  fromCv,
  onChange,
  onNext,
}: {
  value: string;
  fromCv: string | null;
  onChange: (value: string) => void;
  onNext: () => void;
}) {
  const typed = useRef(false);

  useEffect(() => {
    if (fromCv && !typed.current && !value.trim()) onChange(fromCv);
  }, [fromCv, value, onChange]);

  const filledFromCv = Boolean(fromCv) && value === fromCv;

  return (
    <div className="taste-ob-step taste-ob-name">
      <Heading title="What should we call *you*?" tone="pink" />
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
              onChange={(event) => {
                typed.current = true;
                onChange(event.target.value);
              }}
            />
          </label>
        </div>
      </form>
      <p className="taste-ob-hint taste-ob-name-note">
        {filledFromCv
          ? 'From your CV ✨ Change it if you go by something else'
          : 'Pst… we won’t use this on your CV. It’s just so we know what to ' +
            'call you 😗'}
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
      <SetupKopi
        line={
          value.trim()
            ? `Nice to meet you, ${value.trim()}! 🫶`
            : 'I’m Kopi, btw 👋'
        }
        cheer={value.trim() ? 'named' : ''}
      />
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
      <Heading title="Pick your *character*." />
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
  saveHood(answers.hood);

  const attempt = async (what: string, work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (error) {
      const detail =
        error instanceof Error && error.message ? ` (${error.message})` : '';
      problems.push(`${what}${detail}`);
    }
  };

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
 * The place on their CV, offered first on the places step and picked for
 * them once, if they haven't picked anywhere yet. They can untick it.
 */
function usePlaceFromCv(
  active: boolean,
  fromCv: string | null,
  picked: string[],
  set: (patch: Partial<Answers>) => void,
): string | null {
  const offered = useRef(false);
  const place = fromCv
    ? (PLACE_IDEAS.find(
        (idea) => idea.toLowerCase() === fromCv.toLowerCase(),
      ) ?? fromCv)
    : null;

  useEffect(() => {
    if (!active || !place || offered.current) return;

    offered.current = true;
    if (!picked.length) set({ locations: [place] });
  }, [active, place, picked, set]);

  if (!place) return null;
  const isIdea = PLACE_IDEAS.includes(place);
  return isIdea ? null : place;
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
 * Taste onboarding: Kopi says hello, then gets a brain (Ollama), which can
 * download in the background while she takes the CV and learns their
 * name, level, places and roles. They pick their character last, which
 * leads into their new ID card. They can change it later in Settings.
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
    // A replay starts on the character they already have.
    hood: readHood(),
  });
  const set = useCallback(
    (patch: Partial<Answers>) =>
      setAnswers((current) => ({ ...current, ...patch })),
    [],
  );
  const setName = useCallback((name: string) => set({ name }), [set]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Set up: the ID card drops in before the app opens.
  const [finale, setFinale] = useState(false);
  const index = STEPS.indexOf(step);

  // The brain is watched on every step after the intro, so it can
  // download while they carry on. Once she has one, a CV that was waiting
  // is read, and the CV-filled steps look again.
  const brain = useBrain(step !== 'intro');
  const brainReady = brain.found.state === 'ready';
  const [cvLooks, setCvLooks] = useState(0);
  useEffect(() => {
    if (!brainReady) return;
    void readWaitingCv()
      .then((reading) => reading && setCvLooks((looks) => looks + 1))
      .catch(() => undefined);
  }, [brainReady]);

  const cvRoles = useCvRoles(step === 'role', cvLooks);
  const cvFacts = useCvFacts(step === 'name' || step === 'location', cvLooks);
  const placeFromCv = usePlaceFromCv(
    step === 'location',
    cvFacts.location,
    answers.locations,
    set,
  );

  // A step blurs away first, then the next one writes itself in.
  const [leaving, setLeaving] = useState(false);
  const leaveTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(leaveTimer.current), []);
  const goTo = (target: Step) => {
    if (leaving) return;
    setLeaving(true);
    leaveTimer.current = window.setTimeout(() => {
      setLeaving(false);
      setStep(target);
    }, LEAVE_MS);
  };
  const next = () => goTo(STEPS[Math.min(index + 1, STEPS.length - 1)]);
  const back = () => goTo(STEPS[Math.max(index - 1, 0)]);

  const finish = async (final: Answers) => {
    setBusy(true);
    setProblem(null);
    try {
      const problems = await saveAnswers(final);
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
      <SetupBackdrop />
      <Stage label="Getting started" width={FRAME_WIDTH} height={FRAME_HEIGHT}>
        {step !== 'intro' && !finale && (
          <img className="taste-ob-wordmark" src={wordmark} alt="Kopi" />
        )}
        {finale && <Finale onDone={onComplete} />}
        <div
          className={`taste-ob-page${leaving ? ' is-leaving' : ''}`}
          key={step}
          hidden={finale}
          inert={leaving || undefined}
        >
          {step === 'intro' && (
            <ChosenIntro
              key={`${intro}-${introPlays}`}
              intro={intro}
              onBegin={next}
            />
          )}
          {step === 'brain' && <BrainStep brain={brain} onNext={next} />}
          {step === 'cv' && <CvStep brainReady={brainReady} onNext={next} />}
          {step === 'name' && (
            <NameStep
              value={answers.name}
              fromCv={cvFacts.name}
              onChange={setName}
              onNext={next}
            />
          )}
          {step === 'role' && (
            <PickManyStep
              title="Where are we *heading*?"
              placeholder="Product designer"
              ideas={cvRoles.roles.length ? cvRoles.roles : ROLE_IDEAS}
              ideasNote={
                cvRoles.roles.length
                  ? 'Picked from your CV ✨'
                  : cvRoles.reading
                    ? 'Reading your CV for ideas… 📖'
                    : !brainReady
                      ? 'Once my brain’s ready, I’ll pick some from your CV 🧠'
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
              title="Where should we *look*?"
              placeholder="Type a city or country"
              ideas={placeFromCv ? [placeFromCv, ...PLACE_IDEAS] : PLACE_IDEAS}
              ideasNote={placeFromCv ? 'From your CV ✨' : null}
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
          {step === 'look' && (
            <LookStep
              value={answers.hood}
              busy={busy}
              problem={problem}
              onChange={(hood) => set({ hood })}
              onFinish={() => void finish(answers)}
            />
          )}
        </div>
      </Stage>
      {step !== 'intro' && step !== 'brain' && !finale && (
        <BrainTag found={brain.found} onOpen={() => goTo('brain')} />
      )}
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
