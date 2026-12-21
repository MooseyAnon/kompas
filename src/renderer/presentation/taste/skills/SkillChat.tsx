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
  remember,
  saveStory,
  transcribe,
  unasked,
  voiceReady,
  type Confidence,
} from './skillTalk';
import './SkillChat.css';

/** She pops up a moment after the page settles... */
const FIRST_DELAY_MS = 4000;
/** ...and, if you're still here after a chat, asks about the next one. */
const NEXT_DELAY_MS = 25_000;
/** While a CV is being written she asks almost straight away. */
const EAGER_DELAY_MS = 900;
/** How long to wait for the local model's wording before using ours. */
const QUESTION_WAIT_MS = 6000;
/** After "nope", she moves straight on to the next missing skill. */
/** How long her hop into the hole takes. */
export const EXIT_MS = 1100;
const MOVE_ON_MS = 1800;

type Step =
  | { kind: 'waiting' }
  | { kind: 'heard'; skill: string }
  | { kind: 'confidence'; skill: string }
  | { kind: 'tell'; skill: string; confidence?: Confidence }
  | { kind: 'typing'; skill: string; confidence?: Confidence }
  | { kind: 'recording'; skill: string; confidence?: Confidence }
  | { kind: 'transcribing'; skill: string; confidence?: Confidence }
  | { kind: 'saying'; text: string; after: 'next' | 'rest' }
  | { kind: 'later' }
  | { kind: 'gone' };

/**
 * The companion pops up with one question at a time about a skill you
 * seem to be missing: heard of it? how confident? tell me about it (by
 * voice or typing). What you say goes into your profile.
 */
export function SkillChat({
  skills,
  roleTitle = null,
  eager = false,
  onLearned,
  className,
}: {
  /** Missing skills, most important first. */
  skills: string[];
  /** The role they're on, so the questions fit it. */
  roleTitle?: string | null;
  /** Ask straight away (e.g. while their CV is being written). */
  eager?: boolean;
  /** A skill now counts as yours (to nudge the match up). */
  onLearned?: (skill: string) => void;
  className?: string;
}) {
  const [step, setStep] = useState<Step>({ kind: 'waiting' });
  const [draft, setDraft] = useState('');
  // The local model's wording for the current skill (null: our own).
  const [lines, setLines] = useState<SkillQuestion | null>(null);
  const [thinking, setThinking] = useState(false);
  const recorder = useRef<MicrophoneRecorder | null>(null);
  // Why voice didn't work this time, said kindly above the text box.
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  // On her way out: she shrinks, hops into a hole and it closes after her.
  const [leaving, setLeaving] = useState<'gone' | 'later' | null>(null);
  const goAway = (where: 'gone' | 'later') => setLeaving(where);

  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => {
      setStep({ kind: leaving });
      setLeaving(null);
    }, EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);
  const skillsRef = useRef(skills);
  skillsRef.current = skills;

  const askNext = () => {
    const [next] = unasked(skillsRef.current);
    setDraft('');
    setLines(null);
    if (!next) {
      goAway('gone');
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

  // First question after a beat; later ones only while you linger.
  useEffect(() => {
    if (step.kind !== 'waiting') return;
    const timer = window.setTimeout(
      askNext,
      eager ? EAGER_DELAY_MS : FIRST_DELAY_MS,
    );
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.kind, eager]);

  useEffect(() => {
    if (step.kind !== 'saying') return;
    const timer = window.setTimeout(
      () => (step.after === 'next' ? askNext() : goAway('later')),
      step.after === 'next' ? MOVE_ON_MS : 4000,
    );
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  // Resting between chats: she tucks away and comes back later.
  useEffect(() => {
    if (step.kind !== 'later') return;
    const timer = window.setTimeout(askNext, NEXT_DELAY_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.kind]);

  // New questions turned up after she'd gone (e.g. the CV writer found
  // gaps): come back for them.
  const pending = unasked(skills).join('\n');
  useEffect(() => {
    if (step.kind === 'gone' && pending) setStep({ kind: 'waiting' });
  }, [step.kind, pending]);

  useEffect(() => () => recorder.current?.dispose(), []);

  const learn = async (
    skill: string,
    confidence: Confidence | undefined,
    story: string,
  ) => {
    // A requirement sentence is saved under the model's short name for it.
    const name = isSkillName(skill) ? skill : (lines?.label ?? null);
    remember(skill, { heard: true, confidence, told: Boolean(story) });
    setStep({
      kind: 'saying',
      text: 'Ooh love that ✨ Adding it to your profile so your CVs can flex it',
      after: 'rest',
    });
    try {
      if (name && (!confidence || counts(confidence))) await addSkill(name);
      if (story.trim()) await saveStory(name ?? skill, story);
      onLearned?.(name ?? skill);
    } catch {
      setStep({
        kind: 'saying',
        text: 'Hmm, that didn’t save 😭 I’ll ask again another time',
        after: 'rest',
      });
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
    setVoiceNote(null);
    if (!(await voiceReady())) {
      setDraft('');
      typeInstead(
        skill,
        confidence,
        'Voice needs a quick setup on this computer first 🎙️ Type it for now?',
      );
      return;
    }
    const next = new MicrophoneRecorder({
      onError: () =>
        typeInstead(skill, confidence, 'Lost the mic there 😅 Type it?'),
    });
    recorder.current = next;
    try {
      await next.start('Skill chat');
      setStep({ kind: 'recording', skill, confidence });
    } catch {
      setDraft('');
      typeInstead(
        skill,
        confidence,
        'I can’t hear you: is the mic allowed for Kompas? Type it for now?',
      );
    }
  };

  const stopRecording = async (skill: string, confidence?: Confidence) => {
    const current = recorder.current;
    if (!current) return;
    setStep({ kind: 'transcribing', skill, confidence });
    let heard = '';
    try {
      const recording = await current.stop();
      heard = await transcribe(recording.id);
    } catch {
      heard = '';
    }
    recorder.current = null;
    setDraft(heard);
    // What she heard lands in the box to check and send.
    setVoiceNote(
      heard
        ? 'Here’s what I heard, fix anything then send ✨'
        : 'I couldn’t catch that 😅 Try again or type it',
    );
    setStep({ kind: 'typing', skill, confidence });
  };

  if (step.kind === 'waiting' || step.kind === 'gone' || step.kind === 'later')
    return null;

  const close = () => {
    recorder.current?.dispose();
    recorder.current = null;
    goAway('gone');
  };

  // The question stays in view while they answer, so it's never lost.
  const question = (skill: string) =>
    lines?.story ??
    `Ooh, tell me about a time you used ${isSkillName(skill) ? skill : 'it'}?`;

  let bubble: React.ReactNode = null;
  if (step.kind === 'saying') {
    bubble = <p>{step.text}</p>;
  } else if (step.kind === 'heard' && thinking) {
    bubble = (
      <p className="taste-chat-dots" aria-label="Thinking">
        <span />
        <span />
        <span />
      </p>
    );
  } else if (step.kind === 'heard') {
    bubble = (
      <>
        <p>{lines?.heardOf ?? opener(step.skill)}</p>
        {!isSkillName(step.skill) && <q>{step.skill}</q>}
        <div className="taste-chat-choices">
          <button
            type="button"
            onClick={() =>
              setStep(
                isSkillName(step.skill)
                  ? { kind: 'confidence', skill: step.skill }
                  : { kind: 'tell', skill: step.skill },
              )
            }
          >
            👍 {isSkillName(step.skill) ? 'Yep' : 'Yep, that’s me'}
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
            🙅 {isSkillName(step.skill) ? 'Nope' : 'Not really'}
          </button>
        </div>
      </>
    );
  } else if (step.kind === 'confidence') {
    bubble = (
      <>
        <p>
          {lines?.confidence ?? `How confident are you with ${step.skill}?`}
        </p>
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
      </>
    );
  } else if (step.kind === 'tell') {
    const { skill, confidence } = step;
    bubble = (
      <>
        <p>{question(skill)}</p>
        <div className="taste-chat-choices">
          <button
            type="button"
            onClick={() => void startRecording(skill, confidence)}
          >
            <Mic aria-hidden="true" /> Say it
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
        <button
          type="button"
          className="taste-chat-skip"
          onClick={() => void learn(skill, confidence, '')}
        >
          Skip, just add it
        </button>
      </>
    );
  } else if (step.kind === 'recording') {
    bubble = (
      <>
        <p className="taste-chat-question">{question(step.skill)}</p>
        <p className="taste-chat-live">
          <span aria-hidden="true" /> Listening…
        </p>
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
    bubble = <p>Writing that down… ✍️</p>;
  } else if (step.kind === 'typing') {
    const { skill, confidence } = step;
    bubble = (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (draft.trim()) void learn(skill, confidence, draft);
        }}
      >
        <p className="taste-chat-question">{question(skill)}</p>
        {voiceNote && <p className="taste-chat-note">{voiceNote}</p>}
        <textarea
          aria-label={`Your experience with ${skill}`}
          value={draft}
          autoFocus
          rows={4}
          maxLength={2000}
          placeholder="Spill ☕ e.g. I used it to…"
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
      aria-label="A quick question from your companion"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="taste-chat-bubble" role="status">
        <button
          type="button"
          className="taste-chat-close"
          aria-label="Not now"
          onClick={close}
        >
          <X aria-hidden="true" />
        </button>
        {bubble}
      </div>
      <div className="taste-chat-pit">
        <span className="taste-chat-hole" aria-hidden="true" />
        {/* The clip stays put (its bottom is the hole's middle) while she
            moves inside it, so she disappears as she drops in. */}
        <div className="taste-chat-clip">
          <div className="taste-chat-diver">
            <Companion hood={readHood()} className="taste-chat-buddy" />
          </div>
        </div>
      </div>
    </aside>
  );
}
