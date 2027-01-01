import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  completeOnboarding,
  createTarget,
  listTargets,
  updateProfile,
} from '../../../../api';
import { readWaitingCv, useBrain } from '../../brain/useBrain';
import { readHood, saveHood, type HoodId } from '../../companion/hoods';
import { aimSearch, startSearch } from '../../search/searchSetup';
import { Stage } from '../../Stage';
import { WindowDrag } from '../../WindowDrag';
import wordmark from './assets/kompas-wordmark.png';
import { BrainTag } from './BrainTag';
import { Finale } from './Finale';
import { Intro } from './intro/Intro';
import { SetupBackdrop } from './pieces';
import { BrainStep } from './steps/BrainStep';
import { CvStep } from './steps/CvStep';
import { LevelStep } from './steps/LevelStep';
import { LookStep } from './steps/LookStep';
import { NameStep } from './steps/NameStep';
import { PickManyStep } from './steps/PickManyStep';
import { matchPlaces } from './steps/places';
import { useCvFacts } from './useCvFacts';
import '../../fonts.css';
import '../../TasteShell.css';
import '../../nav/TasteNav.css';
import './Onboarding.css';
import './Setup.css';

/** The onboarding frames in the Figma file are drawn at this size. */
const FRAME_WIDTH = 1248;
const FRAME_HEIGHT = 766;

/**
 * Name comes straight after the CV, so it can be filled in from it. Roles
 * come late, giving the brain that reads the CV the most time to
 * download. Picking their character leads into their new ID card.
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

export type Answers = {
  roles: string[];
  locations: string[];
  levels: string[];
  name: string;
  hood: HoodId;
};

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

/**
 * Taste onboarding: Kopi says hello, then gets a brain (Ollama), which can
 * download in the background while she takes the CV and learns their
 * name, level, places and roles. They pick their character last.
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

  // Set up: the ID card drops in before the app opens.
  const [finale, setFinale] = useState(false);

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
      <WindowDrag />
      <SetupBackdrop />
      <Stage label="Getting started" width={FRAME_WIDTH} height={FRAME_HEIGHT}>
        {step !== 'intro' && !finale && (
          <img className="taste-ob-wordmark" src={wordmark} alt="Kompas" />
        )}
        {finale && <Finale onDone={onComplete} />}
        <div
          className={`taste-ob-page${leaving ? ' is-leaving' : ''}`}
          key={step}
          hidden={finale}
          inert={leaving || undefined}
        >
          {step === 'intro' && <Intro onBegin={next} />}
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
              ideas={ROLE_IDEAS}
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
