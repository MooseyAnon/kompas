import {
  audioSttJobsGet,
  audioSttProvidersList,
  audioSttJobsStart,
  audioSttTranscriptsGet,
  createExperience,
  listConfirmedSkills,
  replaceConfirmedSkills,
} from '../../../api';

/**
 * The companion's little check-ins about skills a role asks for that the
 * profile doesn't have yet. Answers that hold up (a skill you could use,
 * a story about using it) go into the profile, so matches and future CVs
 * can use them; the rest is remembered here so she never asks twice.
 */

const ANSWERS_KEY = 'kompas.taste.skillTalk';
const POOL_KEY = 'kompas.taste.skillPool';
const MAX_POOL = 40;
/** Longer than this, a requirement is a sentence, not a skill name. */
const SKILL_NAME_MAX = 32;

export type Confidence = 'heard' | 'help' | 'quick' | 'daily';

export const CONFIDENCE: { id: Confidence; label: string }[] = [
  { id: 'heard', label: 'Know it, never used it' },
  { id: 'help', label: 'Could use it, might need help' },
  { id: 'quick', label: 'Give me a file, I’ll spin it up' },
  { id: 'daily', label: 'Use it all the time 💅' },
];

export type Answer = {
  heard: boolean;
  confidence?: Confidence;
  told?: boolean;
  at: string;
};

const keyOf = (skill: string) => skill.trim().toLowerCase();

function read<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Without storage she may ask again next time; nothing else is lost.
  }
}

export function answers(): Record<string, Answer> {
  return read<Record<string, Answer>>(ANSWERS_KEY, {});
}

export function remember(skill: string, answer: Omit<Answer, 'at'>): void {
  write(ANSWERS_KEY, {
    ...answers(),
    [keyOf(skill)]: { ...answer, at: new Date().toISOString() },
  });
}

/** Skills she hasn't asked about yet, most important (first listed) first. */
export function unasked(skills: string[]): string[] {
  const known = answers();
  const seen = new Set<string>();
  return skills.filter((skill) => {
    const key = keyOf(skill);
    if (!key || known[key] || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Missing skills from roles you've looked at, for asking on Profile. */
export function addToPool(skills: string[]): void {
  const pool = read<string[]>(POOL_KEY, []);
  const merged = [...pool];
  for (const skill of skills) {
    if (!merged.some((item) => keyOf(item) === keyOf(skill)))
      merged.push(skill);
  }
  write(POOL_KEY, merged.slice(-MAX_POOL));
}

export function pool(): string[] {
  return read<string[]>(POOL_KEY, []);
}

/** A skill name ("CAD") reads differently from a requirement sentence. */
export function isSkillName(skill: string): boolean {
  return skill.trim().length <= SKILL_NAME_MAX;
}

/** The opening question, in the companion's voice. */
export function opener(skill: string): string {
  return isSkillName(skill)
    ? `Hey, heard of ${skill.trim()} before? 👀`
    : 'Quick one 👀 does this sound like you?';
}

/** Could you use it at work? Then it counts as one of your skills. */
export function counts(confidence: Confidence): boolean {
  return confidence !== 'heard';
}

/** Adds a skill to your confirmed skills (once). */
export async function addSkill(skill: string): Promise<void> {
  const names = await listConfirmedSkills();
  if (names.some((name) => keyOf(name) === keyOf(skill))) return;
  await replaceConfirmedSkills([...names, skill.trim()]);
}

/** Keeps what you told her as a confirmed piece of experience. */
export async function saveStory(skill: string, story: string): Promise<void> {
  await createExperience({
    category: 'other',
    roleTitle: skill.trim().slice(0, 200),
    description: story.trim().slice(0, 10_000),
  });
}

const POLL_MS = 1000;
const MAX_WAIT_MS = 120_000;

/**
 * Whether this computer can turn speech into text yet (the transcription
 * engine and its model are installed).
 */
export async function voiceReady(): Promise<boolean> {
  try {
    return (await audioSttProvidersList()).some((provider) => provider.ready);
  } catch {
    return false;
  }
}

/** Turns a finished voice recording into text with the transcription engine. */
export async function transcribe(recordingId: string): Promise<string> {
  let job = await audioSttJobsStart(recordingId);
  const started = Date.now();
  while (job.status === 'queued' || job.status === 'running') {
    if (Date.now() - started > MAX_WAIT_MS) throw new Error('timeout');
    await new Promise((done) => window.setTimeout(done, POLL_MS));
    job = await audioSttJobsGet(job.id);
  }
  if (job.status !== 'succeeded' || !job.transcriptId)
    throw new Error(job.errorCode ?? 'failed');
  return (await audioSttTranscriptsGet(job.transcriptId)).text.trim();
}
