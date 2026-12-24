import {
  audioSttJobsGet,
  audioSttProvidersList,
  audioSttJobsStart,
  audioSttTranscriptsGet,
  createExperience,
  getCvImport,
  listConfirmedSkills,
  listCvImports,
  listExperiences,
  replaceConfirmedSkills,
} from '../../../api';
import { showsRequirement } from '../../../../shared/contracts';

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

/**
 * What kind of thing a role asks for decides how she asks about it:
 * - `skill`: a tool or hands-on skill (Figma, prototyping): heard of it?
 *   how confident? then a story about using it.
 * - `experience`: a sentence about the work (led a design system): does
 *   that sound like you? then a story.
 * - `strength`: a soft skill (communication, business acumen): is it one
 *   of your strengths? then a story.
 * - `domain`: an industry or kind of workplace (fintech, a fast-paced
 *   startup): worked in it? then which job it was.
 * - `years`, `credential`, `logistics`: a plain yes or no is the whole
 *   answer (5+ years, a degree, the right to work), nothing to tell.
 */
export type QuestionKind =
  | 'skill'
  | 'experience'
  | 'strength'
  | 'domain'
  | 'years'
  | 'credential'
  | 'logistics'
  /** A job or project on their CV that says little: what did you do? */
  | 'entry';

const YEARS = /\b\d+\s*\+?\s*(?:-\s*\d+\s*)?(?:years?|yrs)\b|\byears of\b/i;
const CREDENTIAL =
  /\b(?:degree|bachelor'?s?|master'?s?|bsc|msc|ba|ma|mba|phd|diploma|certificat\w*|certified|qualification|chartered|licen[cs]ed)\b/i;
const LOGISTICS =
  /\b(?:right to work|work permit|visa|sponsor\w*|based in|located in|relocat\w*|willing to|able to travel|travel\b|driving licen[cs]e|security clearance|on-?site|in the office|days? a week|hybrid|start date|notice period|available to start|shift|weekends?)\b/i;
/** Industries, sectors and kinds of workplace: "have you worked in that?" */
const DOMAIN =
  /\b(?:fin-?tech|insur-?tech|health-?tech|med-?tech|ed-?tech|prop-?tech|legal-?tech|gov-?tech|climate-?tech|banking|financial services|payments industry|insurance|healthcare|e-?commerce|retail|crypto\w*|web3|blockchain|gaming|telecoms?|automotive|public sector|non-?profits?|charit(?:y|ies)|b2b|b2c|saas|marketplaces?|regulat\w*|industry|sector|start-?ups?|scale-?ups?|agency|agencies|consultanc(?:y|ies)|fast-?paced|early-?stage|high-?growth|in-?house)\b/i;
/** Soft skills and ways of working: "does that sound like you?" */
const SOFT_SKILL =
  /\b(?:communicat\w*|collaborat\w*|teamwork|leadership|mentor\w*|empath\w*|curiosity|curious|mindset|mentality|attitude|ownership|craft|acumen|judge?ment|sense|thinking|problem[- ]solving|decision[- ]making|stakeholders?|storytelling|facilitat\w*|adaptab\w*|initiative|self-?starter|proactiv\w*|attention to detail|detail-?oriented|\w+-oriented|interpersonal|influenc\w*|negotiat\w*|resilien\w*|creativ\w*|passion\w*|autonom\w*|focus|organi[sz]\w*|prioriti[sz]\w*|time management)\b/i;

export function kindOf(requirement: string): QuestionKind {
  const text = requirement.trim();
  if (isEntryKey(text)) return 'entry';
  if (YEARS.test(text)) return 'years';
  if (CREDENTIAL.test(text)) return 'credential';
  if (LOGISTICS.test(text)) return 'logistics';
  if (DOMAIN.test(text)) return 'domain';
  if (!isSkillName(text)) return 'experience';
  return SOFT_SKILL.test(text) ? 'strength' : 'skill';
}

/**
 * Kinds asked as a plain yes or no. For a `domain` a yes then asks which
 * job it was; for the rest the yes is the whole answer.
 */
export const isYesNo = (kind: QuestionKind) =>
  kind === 'years' ||
  kind === 'credential' ||
  kind === 'logistics' ||
  kind === 'domain';

/** The yes-or-no question, in her voice. */
export function confirmQuestion(kind: QuestionKind): string {
  if (kind === 'years')
    return 'Quick check 👀 do you have this much experience?';
  if (kind === 'credential') return 'Quick check 🎓 do you have this?';
  if (kind === 'domain') return 'Quick check 💼 have you worked in this?';
  return 'Quick check 🗺️ does this work for you?';
}

/** The two answers for a yes-or-no question. */
export function confirmChoices(kind: QuestionKind): [string, string] {
  if (kind === 'logistics') return ['👍 Works for me', '🙅 Not really'];
  if (kind === 'credential') return ['🎓 Yes, I do', '🙅 No'];
  if (kind === 'domain') return ['🙌 Yes, I’ve worked in that', '🙅 Not yet'];
  return ['👍 Yes', '🙅 Not yet'];
}

/**
 * A yes to a yes-or-no question, kept with the profile's stories so the
 * match and the CV writer can count it (no story to tell). Filed under a
 * job when they said where (an industry they worked in).
 */
export async function saveFact(
  requirement: string,
  place: Place | null = null,
): Promise<void> {
  const fact = `Confirmed: ${requirement.trim()}`;
  await createExperience({
    category: 'other',
    roleTitle: requirement.trim().slice(0, 200),
    description: storyAt(place, fact).slice(0, 10_000),
  });
}

/** A role, degree or project from their CV, to file a story under. */
export type Place = { title: string; organisation: string | null };

const placeKey = (place: Place) =>
  `${place.title}|${place.organisation ?? ''}`.toLowerCase();

type CvDraft = NonNullable<Awaited<ReturnType<typeof getCvImport>>['draft']>;

/** The draft of their latest read CV, if there is one. */
async function latestCv(): Promise<CvDraft | null> {
  const imports = await listCvImports();
  const latest = imports.find(
    (item) => item.status === 'ready' || item.status === 'partial',
  );
  return latest ? (await getCvImport(latest.id)).draft : null;
}

/**
 * Where their stories can belong: the jobs, degrees and projects on their
 * latest CV, then any added to the profile since; most recent first.
 */
export async function placesFromCv(): Promise<Place[]> {
  const places: Place[] = [];
  try {
    for (const entry of (await latestCv())?.experiences ?? []) {
      const title = entry.roleTitle.value?.trim();
      if (title && entry.category !== 'other')
        places.push({
          title,
          organisation: entry.organisation.value?.trim() || null,
        });
    }
  } catch {
    // No CV to read: the profile's own entries still count.
  }
  try {
    for (const experience of await listExperiences())
      if (experience.category !== 'other')
        places.push({
          title: experience.roleTitle,
          organisation: experience.organisation,
        });
  } catch {
    // Nothing more to offer.
  }
  const seen = new Set<string>();
  return places.filter((place) => {
    const key = placeKey(place);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Everything their latest CV says, line by line. */
function cvLines(cv: CvDraft): (string | null)[] {
  const { profile, experiences, extras, details } = cv;
  return [
    profile.currentRole.value,
    profile.summary.value,
    ...experiences.flatMap((entry) => [
      entry.roleTitle.value,
      entry.organisation.value,
      entry.description.value,
    ]),
    ...extras.skills.map((skill) => skill.value),
    ...(details?.work.flat() ?? []),
    ...(details?.projects.flatMap((project) => [
      ...project.description,
      ...project.technologies,
    ]) ?? []),
    ...(details?.skills.flat() ?? []),
  ];
}

/**
 * Everything they've already told Kompas about their experience, as one
 * lower-case text: their latest CV, the profile's entries and stories, and
 * their confirmed skills. Whatever can't be read is left out.
 */
export async function knownExperience(): Promise<string> {
  const [cv, experiences, skills] = await Promise.all([
    latestCv().catch(() => null),
    listExperiences().catch(() => []),
    listConfirmedSkills().catch(() => []),
  ]);
  return [
    ...(cv ? cvLines(cv) : []),
    ...experiences.flatMap((entry) => [
      entry.roleTitle,
      entry.organisation,
      entry.description,
    ]),
    ...skills,
  ]
    .filter(Boolean)
    .join(' \n ')
    .toLowerCase();
}

/**
 * Requirements their CV or profile doesn't show yet: the ones worth
 * asking about. Years, degrees and logistics are always asked, since a
 * word on the CV can't confirm them, and so are thin entries.
 */
export function notShown(requirements: string[], known: string): string[] {
  return requirements.filter((requirement) => {
    const kind = kindOf(requirement);
    // A thin entry is on the CV by definition: it's asked anyway.
    const alwaysAsked =
      kind === 'years' ||
      kind === 'credential' ||
      kind === 'logistics' ||
      kind === 'entry';
    return alwaysAsked || !showsRequirement(known, requirement);
  });
}

// ---- Entries their CV says little about ------------------------------------

/**
 * A job, degree or project on their CV with little or no detail. Most
 * people using Kompas are students and graduates with short CVs, so
 * "what did you do there?" often adds more to a CV than any one missing
 * skill.
 */
export type ThinEntry = { place: Place; kind: 'job' | 'degree' | 'project' };

/** With fewer detail lines than this, an entry is worth asking about. */
const THIN_LINES = 2;
/** Marks a thin entry's question key, e.g. "entry:Barista, Fernhill Café". */
const ENTRY_PREFIX = 'entry:';
const KIND_OF_CATEGORY: Record<string, ThinEntry['kind']> = {
  employment: 'job',
  education: 'degree',
  project: 'project',
};
/**
 * Degrees first: for a graduate their degree (and the projects in it) is
 * often most of what they've done.
 */
const ASK_ORDER: ThinEntry['kind'][] = ['degree', 'job', 'project'];

/** The question key for a thin entry, remembered like any question. */
export const entryKey = (place: Place) => `${ENTRY_PREFIX}${placeName(place)}`;

export function isEntryKey(key: string): boolean {
  return key.startsWith(ENTRY_PREFIX);
}

/** A description's detail lines, without list markers or crumbs. */
function detailLines(text: string | null): string[] {
  return (text ?? '')
    .split(/\n+|(?:^|\s)[•▪●◦]\s+/)
    .map((line) => line.replace(/^[-–*•▪●◦]\s*/, '').trim())
    .filter((line) => line.length > 2);
}

/**
 * Each CV entry's detail lines. The import keeps every line of work and
 * project detail in `details`, in the same order as those entries, so
 * those are used when their counts match (as the CV writer does); a
 * degree's lines are its description, as on the CV.
 */
function linesOfCv(cv: CvDraft): string[][] {
  const { details, experiences } = cv;
  const count = (category: string) =>
    experiences.filter((entry) => entry.category === category).length;
  const work =
    details?.work.length === count('employment') ? details.work : null;
  const projects =
    details?.projects.length === count('project')
      ? details.projects.map((project) => project.description)
      : null;

  let workIndex = 0;
  let projectIndex = 0;
  return experiences.map((entry) => {
    const full =
      entry.category === 'employment'
        ? work?.[workIndex++]
        : entry.category === 'project'
          ? projects?.[projectIndex++]
          : undefined;
    return full?.length
      ? full.flatMap(detailLines)
      : detailLines(entry.description.value);
  });
}

/**
 * Jobs, degrees and projects on their latest CV (or added to the profile
 * since) with fewer than two detail lines, leaving out any they've
 * already told her about; degrees first, then in CV order. An entry rich
 * anywhere (say, rewritten in the profile) isn't thin.
 */
export async function thinEntries(): Promise<ThinEntry[]> {
  const [cv, experiences] = await Promise.all([
    latestCv().catch(() => null),
    listExperiences().catch(() => []),
  ]);
  const found = new Map<string, ThinEntry & { rich: boolean }>();
  const add = (
    title: string | null,
    organisation: string | null,
    category: string,
    lines: string[],
  ) => {
    const kind = KIND_OF_CATEGORY[category];
    if (!title?.trim() || !kind) return;

    const place = {
      title: title.trim(),
      organisation: organisation?.trim() || null,
    };
    const key = placeKey(place);
    const rich = lines.length >= THIN_LINES || Boolean(found.get(key)?.rich);
    found.set(key, {
      place: found.get(key)?.place ?? place,
      kind,
      rich,
    });
  };

  if (cv) {
    const lines = linesOfCv(cv);
    cv.experiences.forEach((entry, index) =>
      add(
        entry.roleTitle.value,
        entry.organisation.value,
        entry.category,
        lines[index],
      ),
    );
  }
  for (const experience of experiences)
    add(
      experience.roleTitle,
      experience.organisation,
      experience.category,
      detailLines(experience.description),
    );

  // A story already filed under an entry ("At: <entry>") has told her.
  const stories = experiences
    .filter((experience) => experience.category === 'other')
    .map((experience) => experience.description.toLowerCase());
  const toldAbout = (place: Place) =>
    stories.some((story) =>
      story.startsWith(`at: ${placeName(place).toLowerCase()}\n`),
    );

  return [...found.values()]
    .filter((entry) => !entry.rich && !toldAbout(entry.place))
    .map(({ place, kind }) => ({ place, kind }))
    .sort((a, b) => ASK_ORDER.indexOf(a.kind) - ASK_ORDER.indexOf(b.kind));
}

/** What she asks about a thin entry (the entry is shown under it). */
export function entryQuestion(entry: ThinEntry): string {
  if (entry.kind === 'degree')
    return 'Tell me about your degree 🎓 Any projects or modules you loved?';
  if (entry.kind === 'project')
    return 'This one looks a bit quiet on your CV 👀 What did you do on it?';
  return 'This one looks a bit quiet on your CV 👀 What did you get up to there?';
}

export const placeName = (place: Place) =>
  place.organisation ? `${place.title}, ${place.organisation}` : place.title;

/**
 * The story as saved: its first line says which role (or degree, or
 * project) it happened in, so the CV writer can put it under that entry.
 */
export function storyAt(place: Place | null, story: string): string {
  return place ? `At: ${placeName(place)}\n${story.trim()}` : story.trim();
}

/** The opening question, in the companion's voice. */
export function opener(skill: string): string {
  const kind = kindOf(skill);
  if (kind === 'skill') return `Hey, heard of ${skill.trim()} before? 👀`;
  if (kind === 'strength') return 'Quick one 👀 is this one of your strengths?';
  return 'Quick one 👀 does this sound like you?';
}

/** The yes and no to the opening question. */
export function openerChoices(skill: string): [string, string] {
  const kind = kindOf(skill);
  if (kind === 'skill') return ['👍 Yep', '🙅 Nope'];
  if (kind === 'strength') return ['💪 Yep, it’s a strength', '🙅 Not really'];
  return ['👍 Yep, that’s me', '🙅 Not really'];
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
/** A little longer than the engine's own limit (two minutes). */
const MAX_WAIT_MS = 305_000;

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
    if (Date.now() - started > MAX_WAIT_MS) throw new Error('timed_out');
    await new Promise((done) => window.setTimeout(done, POLL_MS));
    job = await audioSttJobsGet(job.id);
  }
  if (job.status === 'succeeded' && !job.transcriptId) throw new Error('empty');
  if (job.status !== 'succeeded' || !job.transcriptId)
    throw new Error(job.errorCode ?? 'failed');
  const words = spoken((await audioSttTranscriptsGet(job.transcriptId)).text);
  if (!words) throw new Error('empty');
  return words;
}

/**
 * The words in a transcript, without the engine's notes on sounds that
 * aren't speech ("[Music]", "[BLANK_AUDIO]", "(wind blowing)").
 */
export function spoken(text: string): string {
  return text
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|♪+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Why voice didn't give words, in her voice. */
export function voiceTrouble(code: string): string {
  if (code === 'empty' || code === 'no_audio')
    return 'I didn’t hear any words 🤔 Is the right mic picked? Try again or type it';
  if (code === 'timed_out')
    return 'That took too long to write down ⏳ Try a shorter answer, or type it';
  if (
    code === 'executable_missing' ||
    code === 'model_missing' ||
    code === 'model_corrupt' ||
    code === 'provider_unavailable' ||
    code === 'unsupported_platform'
  )
    return 'Voice isn’t set up properly on this computer 🎙️ Type it for now?';
  return 'Something went wrong writing that down 😅 Try again, or type it';
}
