import { ArrowLeft, Keyboard, Mic, Send, Square, X } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { writeSkillQuestion, type SkillQuestion } from '../../../api';
import { MicrophoneRecorder } from '../../../audio/capture';
import { Companion } from '../companion/Companion';
import { readHood } from '../companion/hoods';
import {
  addSkill,
  CONFIDENCE,
  counts,
  isSkillName,
  opener,
  openerChoices,
  remember,
  saveStory,
  confirmChoices,
  confirmQuestion,
  entryKey,
  entryQuestion,
  isYesNo,
  kindOf,
  knownExperience,
  notShown,
  placeName,
  placesFromCv,
  saveFact,
  storyAt,
  thinEntries,
  transcribe,
  unasked,
  voiceReady,
  voiceTrouble,
  type Place,
  type QuestionKind,
  type Confidence,
  type ThinEntry,
} from './skillTalk';
import { Said } from './Said';
import './SkillChat.css';

/** She pops up a moment after the page settles... */
const FIRST_DELAY_MS = 4000;
/** ...and, if you're still here after a chat, asks about the next one. */
const NEXT_DELAY_MS = 25_000;
/** Sent away (✕): she stays away at least this long before asking again. */
export const DISMISSED_REST_MS = 60_000;
/** While a CV is being written she asks almost straight away. */
const EAGER_DELAY_MS = 900;
/** How long to wait for the local model's wording before using ours. */
const QUESTION_WAIT_MS = 6000;
/** After "nope", she moves straight on to the next missing skill. */
/** Finishing the recording should be quick; past this, let it go. */
const STOP_WAIT_MS = 10_000;
/** Longest to wait for the words before offering to type instead. */
const TRANSCRIBE_WAIT_MS = 310_000;
/** Answers stop themselves at five minutes (the most a recording holds). */
const MAX_TALK_S = 300;
/**
 * No sound at all in the first seconds: say so while they can fix it. Only
 * at the start; later quiet is just them thinking.
 */
const QUIET_AFTER_S = 3;
const QUIET_UNTIL_S = 10;
const QUIET_LEVEL = 0.004;

/**
 * The one recording this window has going. Kept outside the chat so a
 * recording left behind (a double tap, a chat that moved on) is always let
 * go before the next one starts.
 */
let live: MicrophoneRecorder | null = null;

async function letGo(recorder: MicrophoneRecorder | null) {
  if (!recorder) return;
  if (live === recorder) live = null;
  await recorder.cancel().catch(() => undefined);
}

/** The mic was refused (often: macOS still asking for permission). */
function isPermissionError(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === 'NotAllowedError' || error.name === 'SecurityError')
  );
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    work,
    new Promise<T>((_, fail) =>
      window.setTimeout(() => fail(new Error('timeout')), ms),
    ),
  ]);
}

/** 0:07 */
const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** A nudge in the text box, fitting what she asked about. */
function placeholderFor(entry: ThinEntry | undefined): string {
  if (entry?.kind === 'degree') return 'Spill ☕ e.g. My final project was…';
  if (entry) return 'Spill ☕ e.g. I ran…, I built…, I helped…';
  return 'Spill ☕ e.g. I used it to…';
}

/** How long her hop into the hole takes. */
export const EXIT_MS = 1100;
/**
 * How long she takes to arrive: a hole opens, she pops up out of it, then
 * her bubble appears (keep in step with SkillChat.css).
 */
export const ENTRANCE_MS = 900;
/** How long she waits with her bubble closed before hopping off. */
export const HUSHED_STAY_MS = 20_000;
const MOVE_ON_MS = 1800;

type Step =
  | { kind: 'waiting' }
  | { kind: 'heard'; skill: string }
  | { kind: 'confidence'; skill: string }
  | { kind: 'tell'; skill: string; confidence?: Confidence }
  /** Typing it; `place` is set when they already said where it was. */
  | {
      kind: 'typing';
      skill: string;
      confidence?: Confidence;
      place?: Place | null;
    }
  | { kind: 'recording'; skill: string; confidence?: Confidence }
  | {
      kind: 'transcribing';
      skill: string;
      confidence?: Confidence;
      place?: Place | null;
    }
  /** A yes-or-no question (years, a degree, the right to work). */
  | { kind: 'confirm'; skill: string; ask: QuestionKind }
  /**
   * Which role (or degree, or project) a story happened in. A spoken
   * story is still being written down meanwhile (`Words`).
   */
  | {
      kind: 'where';
      skill: string;
      confidence?: Confidence;
      story: Story;
      places: Place[];
    }
  /** Which job they worked in an industry at (a yes to a `domain`). */
  | { kind: 'workedAt'; skill: string; places: Place[] }
  | { kind: 'saying'; text: string; after: 'next' | 'rest' }
  | { kind: 'later'; wait?: number }
  | { kind: 'gone' };

/** Words being written down from a recording, in the background. */
type Words = Promise<string>;
/** What they told her: typed, or spoken and still being written down. */
type Story = string | Words;

/** Steps where she's between questions. */
const IDLE_STEPS: Step['kind'][] = ['saying', 'later', 'gone', 'waiting'];

/**
 * Is she in the middle of another question? Then a story that didn't
 * come through waits for another time rather than interrupting it.
 */
const busyElsewhere = (step: Step, skill: string) =>
  !IDLE_STEPS.includes(step.kind) && !('skill' in step && step.skill === skill);

/**
 * The companion pops up with one question at a time about a skill you
 * seem to be missing: heard of it? how confident? tell me about it (by
 * voice or typing). What you say goes into your profile.
 */
export function SkillChat({
  topic,
  skills,
  roleTitle = null,
  cvFor = null,
  eager = false,
  asksAboutEntries = false,
  limit,
  onLearned,
  onFinished,
  className,
}: {
  /**
   * What she's asking about ("the role on screen", "the CV just made").
   * A new topic starts a fresh `limit`, and brings her back early from a
   * rest, but never cuts short the question she's on.
   */
  topic?: string;
  /** Missing skills, most important first. */
  skills: string[];
  /** The role they're on, so the questions fit it. */
  roleTitle?: string | null;
  /**
   * Which CV these questions are for ("Trading 212"), shown with each one:
   * she keeps asking after the deck has moved on to another role.
   */
  cvFor?: string | null;
  /**
   * Ask straight away and one after another, without resting between
   * questions (e.g. while their CV is being written).
   */
  eager?: boolean;
  /** Ask at most this many questions this time. */
  limit?: number;
  /**
   * Once the skills run out, ask what they did in jobs and projects their
   * CV says little about.
   */
  asksAboutEntries?: boolean;
  /** A skill now counts as yours (to nudge the match up). */
  onLearned?: (skill: string) => void;
  /** She's out of questions (or reached `limit`) and has gone. */
  onFinished?: () => void;
  className?: string;
}) {
  const [step, setStep] = useState<Step>({ kind: 'waiting' });
  // The step as it is now, for work that finishes later (a transcript).
  const stepRef = useRef(step);
  stepRef.current = step;
  const [draft, setDraft] = useState('');
  // The local model's wording for the current skill (null: our own).
  const [lines, setLines] = useState<SkillQuestion | null>(null);
  const [thinking, setThinking] = useState(false);
  const recorder = useRef<MicrophoneRecorder | null>(null);
  // Bumped to drop a transcription they stopped waiting for.
  const transcription = useRef(0);
  // How long they've been talking (or she's been writing), shown live.
  const [seconds, setSeconds] = useState(0);
  // The loudest the mic has been this recording, to spot a silent mic.
  const loudest = useRef(0);
  // The last recording, so a failed write-up can be retried without
  // talking again.
  const [lastRecording, setLastRecording] = useState<string | null>(null);
  // Why voice didn't work this time, said kindly above the text box.
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  // Getting the mic ready: a second tap meanwhile does nothing.
  const [micStarting, setMicStarting] = useState(false);
  // On her way out: she shrinks, hops into a hole and it closes after her.
  const [leaving, setLeaving] = useState<Step | null>(null);
  const goAway = (where: Step) => setLeaving(where);

  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => {
      setStep(leaving);
      setLeaving(null);
      setHushed(false);
      setReopened(false);
    }, EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  // Her bubble closed with ✕: she stays (tap her to hear it again), and
  // hops off for a good rest if it's left closed a while.
  const [hushed, setHushed] = useState(false);
  // Brought back after closing: the bubble pops straight up, no entrance.
  const [reopened, setReopened] = useState(false);
  useEffect(() => {
    if (!hushed) return;
    const timer = window.setTimeout(
      () => setLeaving({ kind: 'later', wait: DISMISSED_REST_MS }),
      HUSHED_STAY_MS,
    );
    return () => window.clearTimeout(timer);
  }, [hushed]);

  // When she last popped up, so her first line waits until she's out.
  const appearedAt = useRef<number | null>(null);
  const skillsRef = useRef(skills);
  skillsRef.current = skills;

  // What their CV and profile already show (null until it's read): she
  // never asks about those, only what's left. Thin entries are read with
  // it, and asked about after the skills.
  const [known, setKnown] = useState<string | null>(null);
  const knownRef = useRef(known);
  knownRef.current = known;
  const [entries, setEntries] = useState<ThinEntry[]>([]);
  const entryByKey = new Map(
    entries.map((entry) => [entryKey(entry.place), entry]),
  );
  const entryRef = useRef(entryByKey);
  entryRef.current = entryByKey;
  const skillsKey = skills.join('\n');
  useEffect(() => {
    let current = true;
    void Promise.all([
      knownExperience(),
      asksAboutEntries ? thinEntries() : [],
    ]).then(([text, thin]) => {
      if (!current) return;
      setEntries(thin);
      setKnown(text);
    });
    return () => {
      current = false;
    };
  }, [skillsKey, asksAboutEntries]);
  // Answered and still being saved (a spoken story is written down
  // first): not asked again meanwhile.
  const saving = useRef(new Set<string>());
  // How many she's asked this time, for `limit`.
  const asked = useRef(0);
  // Out of questions: `onFinished` waits until every answer is saved.
  const finishing = useRef(false);
  const finishWhenSaved = () => {
    if (!finishing.current || saving.current.size) return;
    finishing.current = false;
    onFinished?.();
  };
  const saved = (skill: string) => {
    saving.current.delete(skill);
    finishWhenSaved();
  };
  const toAsk = (list: string[], text: string) =>
    notShown(unasked([...list, ...entryRef.current.keys()]), text).filter(
      (skill) => !saving.current.has(skill),
    );
  const atLimit = () => limit !== undefined && asked.current >= limit;

  // A new topic: count afresh, and come back soon if she was only resting
  // (not if they closed her: that rest stands).
  const topicRef = useRef(topic);
  useEffect(() => {
    if (topicRef.current === topic) return;
    topicRef.current = topic;
    asked.current = 0;
    finishing.current = false;

    const resting =
      step.kind === 'gone' ||
      (step.kind === 'later' && step.wait === undefined);
    if (resting && !leaving) setStep({ kind: 'waiting' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topic]);

  // Is there another question after the one just answered?
  const more = (answered: string) =>
    !atLimit() &&
    toAsk(skillsRef.current, knownRef.current ?? '').some(
      (skill) => skill !== answered,
    );

  const askNext = () => {
    const [next] = atLimit()
      ? []
      : toAsk(skillsRef.current, knownRef.current ?? '');
    setDraft('');
    setLines(null);
    if (!next) {
      goAway({ kind: 'gone' });
      finishing.current = true;
      finishWhenSaved();
      return;
    }

    asked.current += 1;
    // Years, degrees, industries and logistics start with a yes or no;
    // skills, strengths and experience get the fuller chat, and a thin
    // entry goes straight to "what did you do there?".
    const ask = kindOf(next);
    if (ask === 'entry') {
      setThinking(false);
      setStep({ kind: 'tell', skill: next });
      return;
    }
    if (isYesNo(ask)) {
      setThinking(false);
      setStep({ kind: 'confirm', skill: next, ask });
      return;
    }
    setThinking(true);
    setStep({ kind: 'heard', skill: next });
    void Promise.race([
      writeSkillQuestion(next, roleTitle).catch(() => null),
      new Promise<null>((done) =>
        window.setTimeout(() => done(null), QUESTION_WAIT_MS),
      ),
    ]).then((written) => {
      setLines(written);
      setThinking(false);
    });
  };

  // First question after a beat (once she knows what the CV shows);
  // later ones only while you linger.
  const knowsCv = known !== null;
  useEffect(() => {
    if (step.kind !== 'waiting' || !knowsCv) return;
    const timer = window.setTimeout(
      askNext,
      eager ? EAGER_DELAY_MS : FIRST_DELAY_MS,
    );
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.kind, eager, knowsCv]);

  useEffect(() => {
    if (step.kind !== 'saying') return;
    const timer = window.setTimeout(
      () => (step.after === 'next' ? askNext() : goAway({ kind: 'later' })),
      step.after === 'next' ? MOVE_ON_MS : 4000,
    );
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  // The clock ticks while they talk, and while she writes it down.
  useEffect(() => {
    if (step.kind !== 'recording' && step.kind !== 'transcribing') return;
    setSeconds(0);
    const timer = window.setInterval(() => setSeconds((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [step.kind]);

  // Two minutes is plenty: stop there by themselves.
  useEffect(() => {
    if (step.kind === 'recording' && seconds >= MAX_TALK_S)
      void stopRecording(step.skill, step.confidence);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seconds, step.kind]);

  // Resting between chats: she tucks away and comes back later.
  useEffect(() => {
    if (step.kind !== 'later') return;
    const timer = window.setTimeout(askNext, step.wait ?? NEXT_DELAY_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  // New questions turned up after she'd gone (e.g. the CV writer found
  // gaps): come back for them.
  const pending = known === null ? '' : toAsk(skills, known).join('\n');
  useEffect(() => {
    if (step.kind === 'gone' && pending) setStep({ kind: 'waiting' });
  }, [step.kind, pending]);

  useEffect(
    () => () => {
      void letGo(recorder.current);
    },
    [],
  );

  const learn = async (
    skill: string,
    confidence: Confidence | undefined,
    story: Story,
    /** Where it happened; left out, she asks first (if there's a CV). */
    place?: Place | null,
  ) => {
    // A thin entry's story belongs to that entry: no need to ask where.
    const entry = entryRef.current.get(skill);
    if (entry) place = entry.place;
    const told = typeof story !== 'string' || Boolean(story.trim());
    if (told && place === undefined) {
      const places = await placesFromCv();
      if (places.length) {
        setStep({ kind: 'where', skill, confidence, story, places });
        return;
      }
      place = null;
    }
    // While a CV is written she keeps going; otherwise she rests a while.
    const going = eager && more(skill);
    saving.current.add(skill);
    setStep({
      kind: 'saying',
      text: going
        ? 'Ooh love that ✨ One more thing for this CV…'
        : eager
          ? 'Love it ✨ That’s all I needed. Updating your CV now'
          : 'Ooh love that ✨ Adding it to your profile so your CVs can flex it',
      after: eager ? 'next' : 'rest',
    });

    // A spoken story is saved once its words are written down. If they
    // don't come, she asks them to type it (same place), unless she's
    // already moved on, in which case she asks again another time.
    let words: string;
    try {
      words = await story;
    } catch (error) {
      saved(skill);
      if (busyElsewhere(stepRef.current, skill)) return;
      setLeaving(null);
      setDraft('');
      setVoiceNote(voiceTrouble(error instanceof Error ? error.message : ''));
      setStep({ kind: 'typing', skill, confidence, place: place ?? null });
      return;
    }

    // A requirement sentence is saved under the model's short name for it,
    // and a thin entry's story under the entry (it's not a skill).
    const name = entry
      ? null
      : isSkillName(skill)
        ? skill
        : (lines?.label ?? null);
    const topic = entry ? placeName(entry.place) : (name ?? skill);
    remember(skill, { heard: true, confidence, told });
    try {
      if (name && (!confidence || counts(confidence))) await addSkill(name);
      if (words.trim()) await saveStory(topic, storyAt(place ?? null, words));
      onLearned?.(name ?? skill);
    } catch {
      setStep({
        kind: 'saying',
        text: 'Hmm, that didn’t save 😭 I’ll ask again another time',
        after: 'rest',
      });
    } finally {
      saved(skill);
    }
  };

  // Voice didn't work: say why, and let them type instead.
  const typeInstead = (
    skill: string,
    confidence: Confidence | undefined,
    note: string,
  ) => {
    recorder.current = null;
    setVoiceNote(note);
    setStep({ kind: 'typing', skill, confidence });
  };

  const startRecording = async (skill: string, confidence?: Confidence) => {
    if (micStarting) return;
    setMicStarting(true);
    setVoiceNote(null);
    try {
      if (!(await voiceReady())) {
        setDraft('');
        typeInstead(
          skill,
          confidence,
          'Voice needs a quick setup on this computer first 🎙️ Type it for now?',
        );
        return;
      }
      // Anything still going from before is let go first.
      await letGo(live);
      loudest.current = 0;
      const next = new MicrophoneRecorder({
        onError: () => {
          if (recorder.current !== next) return;
          void letGo(next);
          typeInstead(skill, confidence, 'Lost the mic there 😅 Type it?');
        },
        onLevel: (level) => {
          if (level > loudest.current) loudest.current = level;
        },
      });
      live = next;
      try {
        await next.start('Skill chat');
      } catch (error) {
        void letGo(next);
        // The first time, macOS asks whether Kompas may use the mic. Stay
        // put so they can allow it and simply tap "Say it" again.
        setVoiceNote(
          isPermissionError(error)
            ? 'Allow the mic for Kompas (your Mac may ask), then tap Say it again 🎙️'
            : 'The mic’s busy for a sec 😅 Tap Say it again, or type it',
        );
        return;
      }
      recorder.current = next;
      setStep({ kind: 'recording', skill, confidence });
    } finally {
      setMicStarting(false);
    }
  };

  // Turns a saved recording into words; on trouble, says what went wrong
  // (and keeps the recording to try again).
  const writeDown = async (
    recordingId: string,
    skill: string,
    confidence: Confidence | undefined,
    place?: Place | null,
  ) => {
    setStep({ kind: 'transcribing', skill, confidence, place });
    const attempt = ++transcription.current;
    let heard = '';
    let trouble: string | null = null;
    try {
      heard = await withTimeout(transcribe(recordingId), TRANSCRIBE_WAIT_MS);
    } catch (error) {
      trouble = voiceTrouble(error instanceof Error ? error.message : '');
    }
    // They chose to type instead while this was going on.
    if (attempt !== transcription.current) return;
    if (heard) setDraft(heard);
    setVoiceNote(trouble ?? 'Here’s what I heard, fix anything then send ✨');
    setStep({ kind: 'typing', skill, confidence, place });
  };

  // Done talking: the recording is saved, then she moves straight on (to
  // "where was this?") while the words are written down in the background.
  const stopRecording = async (skill: string, confidence?: Confidence) => {
    if (step.kind !== 'recording') return;
    const current = recorder.current;
    recorder.current = null;
    setStep({ kind: 'transcribing', skill, confidence });

    let recordingId: string;
    try {
      if (!current) throw new Error('no recording');
      recordingId = (await withTimeout(current.stop(), STOP_WAIT_MS)).id;
      if (live === current) live = null;
    } catch {
      // Nothing was saved (or stopping never finished): let it go.
      void letGo(current);
      setLastRecording(null);
      setVoiceNote(
        loudest.current < QUIET_LEVEL
          ? voiceTrouble('no_audio')
          : 'That recording didn’t save 😅 Try again, or type it',
      );
      setStep({ kind: 'typing', skill, confidence });
      return;
    }

    setLastRecording(recordingId);
    const words = withTimeout(transcribe(recordingId), TRANSCRIBE_WAIT_MS);
    // Awaited once they've said where it was; until then, not unhandled.
    words.catch(() => undefined);
    await learn(skill, confidence, words);
  };

  const hidden =
    step.kind === 'waiting' || step.kind === 'gone' || step.kind === 'later';
  if (hidden) {
    appearedAt.current = null;
    return null;
  }

  appearedAt.current ??= Date.now();
  // What's left of her entrance, for her first line to wait out.
  const entranceLeft = () =>
    Math.max(0, (appearedAt.current ?? 0) + ENTRANCE_MS - Date.now());

  // ✕ closes the bubble, not her. A recording is dropped: tapping her
  // brings back the question, ready to answer again.
  const closeBubble = () => {
    void letGo(recorder.current);
    recorder.current = null;
    if (step.kind === 'recording') {
      setStep({ kind: 'tell', skill: step.skill, confidence: step.confidence });
    }
    setHushed(true);
    setReopened(true);
  };

  // The question stays in view while they answer, so it's never lost.
  const question = (skill: string) => {
    const entry = entryRef.current.get(skill);
    if (entry) return entryQuestion(entry);
    return (
      lines?.story ??
      (kindOf(skill) === 'skill'
        ? `Ooh, tell me about a time you used ${skill.trim()}?`
        : 'Ooh, tell me about a time you showed that?')
    );
  };
  // What it's about: the entry, the skill or the line from the job ad,
  // unless the question already names it.
  const subject = (skill: string) => {
    const entry = entryRef.current.get(skill);
    return entry ? placeName(entry.place) : skill.trim();
  };
  const about = (skill: string) =>
    question(skill)
      .toLowerCase()
      .includes(subject(skill).toLowerCase()) ? null : (
      <q className="taste-chat-about">{subject(skill)}</q>
    );

  // A yes to a yes-or-no question is the whole answer: note it, move on.
  // For an industry they worked in, she first asks which job it was.
  const confirm = async (
    skill: string,
    yes: boolean,
    /** Where they worked in it; left out, she asks first (if there's a CV). */
    place?: Place | null,
  ) => {
    if (yes && place === undefined && kindOf(skill) === 'domain') {
      const places = await placesFromCv();
      if (places.length) {
        setStep({ kind: 'workedAt', skill, places });
        return;
      }
    }
    remember(skill, { heard: yes });
    setStep({
      kind: 'saying',
      text: yes ? 'Noted ✨ that’s going on your CV' : 'No stress 🫶 noted!',
      after: 'next',
    });
    if (!yes) return;
    saving.current.add(skill);
    try {
      await saveFact(skill, place ?? null);
      onLearned?.(skill);
    } catch {
      // Not saved; she'll ask again another time.
      remember(skill, { heard: false });
    } finally {
      saved(skill);
    }
  };

  // Their jobs, degrees and projects to pick from, then "something else".
  const placeChoices = (
    places: Place[],
    pick: (place: Place | null) => void,
  ) => (
    <div className="taste-chat-choices taste-chat-stack">
      {places.slice(0, 5).map((place) => (
        <button
          key={placeName(place)}
          type="button"
          onClick={() => pick(place)}
        >
          {placeName(place)}
        </button>
      ))}
      <button type="button" onClick={() => pick(null)}>
        Side project or something else
      </button>
    </div>
  );

  let bubble: React.ReactNode = null;
  if (step.kind === 'saying') {
    bubble = <Said pause={entranceLeft()} key={step.text} text={step.text} />;
  } else if (step.kind === 'heard' && thinking) {
    bubble = (
      <p className="taste-chat-dots" aria-label="Thinking">
        <span />
        <span />
        <span />
      </p>
    );
  } else if (step.kind === 'heard') {
    // Only tools and hands-on skills get "heard of it?" and the confidence
    // scale; the model's opener is kept to those so it fits the answers.
    const asksSkill = kindOf(step.skill) === 'skill';
    const [yes, no] = openerChoices(step.skill);
    const line = asksSkill
      ? (lines?.heardOf ?? opener(step.skill))
      : opener(step.skill);
    bubble = (
      <Said
        pause={entranceLeft()}
        key={`heard:${step.skill}`}
        text={line}
        label={cvFor ? `For your ${cvFor} CV ✍️` : undefined}
      >
        {!asksSkill && <q>{step.skill}</q>}
        <div className="taste-chat-choices">
          <button
            type="button"
            onClick={() =>
              setStep(
                asksSkill
                  ? { kind: 'confidence', skill: step.skill }
                  : { kind: 'tell', skill: step.skill },
              )
            }
          >
            {yes}
          </button>
          <button
            type="button"
            data-soft
            onClick={() => {
              remember(step.skill, { heard: false });
              setStep({
                kind: 'saying',
                text: 'No stress 🫶 noted! Next one…',
                after: 'next',
              });
            }}
          >
            {no}
          </button>
        </div>
      </Said>
    );
  } else if (step.kind === 'confirm') {
    const [yes, no] = confirmChoices(step.ask);
    bubble = (
      <Said
        pause={entranceLeft()}
        key={`confirm:${step.skill}`}
        text={confirmQuestion(step.ask)}
      >
        <q>{step.skill}</q>
        <div className="taste-chat-choices">
          <button type="button" onClick={() => void confirm(step.skill, true)}>
            {yes}
          </button>
          <button
            type="button"
            data-soft
            onClick={() => void confirm(step.skill, false)}
          >
            {no}
          </button>
        </div>
      </Said>
    );
  } else if (step.kind === 'where') {
    const { skill, confidence, story, places } = step;
    bubble = (
      <Said
        pause={entranceLeft()}
        key={`where:${skill}`}
        text="Love it 🙌 where was this?"
      >
        <q className="taste-chat-about">{skill}</q>
        {placeChoices(
          places,
          (place) => void learn(skill, confidence, story, place),
        )}
      </Said>
    );
  } else if (step.kind === 'workedAt') {
    const { skill, places } = step;
    bubble = (
      <Said
        pause={entranceLeft()}
        key={`workedAt:${skill}`}
        text="Ooh nice 🙌 where was that?"
      >
        <q className="taste-chat-about">{skill}</q>
        {placeChoices(places, (place) => void confirm(skill, true, place))}
      </Said>
    );
  } else if (step.kind === 'confidence') {
    bubble = (
      <Said
        pause={entranceLeft()}
        key={`confidence:${step.skill}`}
        text={lines?.confidence ?? `How confident are you with ${step.skill}?`}
      >
        <div className="taste-chat-choices taste-chat-stack">
          {CONFIDENCE.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() =>
                counts(option.id)
                  ? setStep({
                      kind: 'tell',
                      skill: step.skill,
                      confidence: option.id,
                    })
                  : void learn(step.skill, option.id, '')
              }
            >
              {option.label}
            </button>
          ))}
        </div>
      </Said>
    );
  } else if (step.kind === 'tell') {
    const { skill, confidence } = step;
    bubble = (
      <Said pause={entranceLeft()} key={`tell:${skill}`} text={question(skill)}>
        {about(skill)}
        {voiceNote && <p className="taste-chat-note">{voiceNote}</p>}
        <div className="taste-chat-choices">
          <button
            type="button"
            disabled={micStarting}
            onClick={() => void startRecording(skill, confidence)}
          >
            <Mic aria-hidden="true" />{' '}
            {micStarting ? 'Getting the mic…' : 'Say it'}
          </button>
          <button
            type="button"
            data-soft
            onClick={() => {
              setVoiceNote(null);
              setStep({ kind: 'typing', skill, confidence });
            }}
          >
            <Keyboard aria-hidden="true" /> Type it
          </button>
        </div>
        {entryRef.current.has(skill) ? (
          <button
            type="button"
            className="taste-chat-skip"
            onClick={() => {
              remember(skill, { heard: false });
              setStep({
                kind: 'saying',
                text: 'No stress 🫶 maybe another time!',
                after: 'next',
              });
            }}
          >
            Skip this one
          </button>
        ) : (
          <button
            type="button"
            className="taste-chat-skip"
            onClick={() => void learn(skill, confidence, '')}
          >
            Skip, just add it
          </button>
        )}
      </Said>
    );
  } else if (step.kind === 'recording') {
    bubble = (
      <>
        <p className="taste-chat-question">{question(step.skill)}</p>
        {about(step.skill)}
        <p className="taste-chat-live">
          <span aria-hidden="true" /> Listening… {clock(seconds)}
        </p>
        {seconds >= QUIET_AFTER_S &&
          seconds < QUIET_UNTIL_S &&
          loudest.current < QUIET_LEVEL && (
            <p className="taste-chat-note" role="alert">
              I can’t hear anything yet 🤔 Is the right mic picked in your Mac’s
              sound settings?
            </p>
          )}
        <div className="taste-chat-choices">
          <button
            type="button"
            onClick={() => void stopRecording(step.skill, step.confidence)}
          >
            <Square aria-hidden="true" /> Done
          </button>
        </div>
      </>
    );
  } else if (step.kind === 'transcribing') {
    const { skill, confidence, place } = step;
    bubble = (
      <>
        <p className="taste-chat-question">{question(skill)}</p>
        {about(skill)}
        <p>Writing that down… ✍️ {clock(seconds)}</p>
        <button
          type="button"
          className="taste-chat-skip"
          onClick={() => {
            transcription.current += 1;
            setVoiceNote(null);
            setStep({ kind: 'typing', skill, confidence, place });
          }}
        >
          Type it instead
        </button>
      </>
    );
  } else if (step.kind === 'typing') {
    const { skill, confidence, place } = step;
    bubble = (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (draft.trim()) void learn(skill, confidence, draft, place);
        }}
      >
        <p className="taste-chat-question">{question(skill)}</p>
        {about(skill)}
        {voiceNote && (
          <p className="taste-chat-note">
            {voiceNote}
            {lastRecording && !draft.trim() && (
              <button
                type="button"
                onClick={() =>
                  void writeDown(lastRecording, skill, confidence, place)
                }
              >
                Try writing it again
              </button>
            )}
          </p>
        )}
        <textarea
          aria-label={`Your experience with ${subject(skill)}`}
          value={draft}
          autoFocus
          rows={4}
          maxLength={2000}
          placeholder={placeholderFor(entryRef.current.get(skill))}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={(event) => event.stopPropagation()}
        />
        <div className="taste-chat-choices">
          <button
            type="button"
            className="taste-chat-back"
            data-soft
            aria-label="Back: say it out loud instead"
            onClick={() => {
              setVoiceNote(null);
              setStep({ kind: 'tell', skill, confidence });
            }}
          >
            <ArrowLeft aria-hidden="true" />
            <Mic aria-hidden="true" />
          </button>
          <button type="submit" disabled={!draft.trim()}>
            <Send aria-hidden="true" /> Send
          </button>
        </div>
      </form>
    );
  }

  return (
    <aside
      className={`taste-chat${className ? ` ${className}` : ''}`}
      data-leaving={leaving ? true : undefined}
      data-reopened={reopened || undefined}
      aria-label="A quick question from your companion"
      onPointerDown={(event) => event.stopPropagation()}
    >
      {!hushed && (
        <div className="taste-chat-bubble" role="status">
          <button
            type="button"
            className="taste-chat-close"
            aria-label="Close the bubble"
            onClick={closeBubble}
          >
            <X aria-hidden="true" />
          </button>
          {bubble}
        </div>
      )}
      <div className="taste-chat-pit">
        <span className="taste-chat-hole" aria-hidden="true" />
        {/* The clip stays put (its bottom is the hole's middle) while she
            moves inside it, so she disappears as she drops in. */}
        <div className="taste-chat-clip">
          <div className="taste-chat-diver">
            {hushed ? (
              <button
                type="button"
                className="taste-chat-wake"
                aria-label="Hear the question again"
                onClick={() => setHushed(false)}
              >
                <Companion hood={readHood()} className="taste-chat-buddy" />
              </button>
            ) : (
              <Companion hood={readHood()} className="taste-chat-buddy" />
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
