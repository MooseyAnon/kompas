import type {
  CvContent,
  CvDraft,
  CvEntry,
  CvImport,
  Experience,
  Profile,
} from '../../../shared/contracts';
import { CV_LIMITS } from '../../../shared/contracts';

/** What the base CV is rebuilt from. */
export interface BaseCvSources {
  profile: Profile | null;
  /** The latest CV import that was read (ready or partial), if any. */
  cvImport: CvImport | null;
  /** Experience confirmed in the profile (including companion stories). */
  experiences: Experience[];
  confirmedSkills: string[];
}

const KIND_BY_CATEGORY = {
  employment: 'work',
  education: 'education',
  project: 'project',
  other: 'other',
} as const;

const clip = (text: string | null | undefined, max: number) =>
  (text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Splits a description into bullet lines, dropping list markers. */
export function bulletsOf(text: string | null | undefined): string[] {
  return (text ?? '')
    .split(/\n+|(?:^|\s)[•▪●◦]\s+/)
    .map((line) => clip(line.replace(/^[-–*•▪●◦]\s*/, ''), 400))
    .filter((line) => line.length > 2)
    .slice(0, CV_LIMITS.maxBullets * 2);
}

const keyOf = (title: string, organisation: string | null) =>
  `${title}|${organisation ?? ''}`.toLowerCase().replace(/\s+/g, ' ');

const normalised = (text: string) =>
  text.toLowerCase().replace(/\s+/g, ' ').trim();

type DraftCategory = CvDraft['experiences'][number]['category'];

/** A CV import entry with the full text it was read from. */
type DraftEntry = { entry: CvEntry; fullText: string };

/**
 * The full lines behind each draft experience, in draft order. The draft's
 * own descriptions are clipped (to 1,000 characters each), but the import
 * keeps every line of work and project detail in `details`. Those lists
 * follow the employment and project entries in order, so they are only
 * used when their counts match.
 */
function fullLinesOf(draft: CvDraft): (string[] | null)[] {
  const details = draft.details;
  const ofCategory = (category: DraftCategory) =>
    draft.experiences.filter((entry) => entry.category === category).length;
  const work =
    details && details.work.length === ofCategory('employment')
      ? details.work
      : null;
  const projects =
    details && details.projects.length === ofCategory('project')
      ? details.projects.map((project) => project.description)
      : null;

  let workIndex = 0;
  let projectIndex = 0;
  return draft.experiences.map((entry) => {
    if (entry.category === 'employment') return work?.[workIndex++] ?? null;
    if (entry.category === 'project') return projects?.[projectIndex++] ?? null;
    return null;
  });
}

function draftEntries(draft: CvDraft): DraftEntry[] {
  const fullLines = fullLinesOf(draft);
  return draft.experiences.flatMap((entry, index) => {
    if (!entry.roleTitle.value) return [];
    const lines = fullLines[index];
    const text = lines?.length
      ? lines.join('\n')
      : (entry.description.value ?? '');
    return [
      {
        entry: {
          kind: KIND_BY_CATEGORY[entry.category],
          title: clip(entry.roleTitle.value, 200),
          organisation: clip(entry.organisation.value, 200) || null,
          start: clip(entry.startDate.value, 40) || null,
          end: clip(entry.endDate.value, 40) || null,
          bullets: bulletsOf(text),
        },
        fullText: text,
      },
    ];
  });
}

/**
 * Whether the person rewrote this job in their profile. Applying a CV
 * import copies its (clipped) description into the profile, so a profile
 * description that the import's full text already contains is just that
 * copy, and the fuller import text is kept.
 */
function editedInProfile(experience: Experience, fullText: string): boolean {
  const description = normalised(experience.description);
  return Boolean(description) && !normalised(fullText).includes(description);
}

/**
 * Rebuilds the person's CV as data: their latest CV import gives the
 * shape (jobs with all their lines, education, projects, contact details);
 * the profile adds anything entered since, and a job they rewrote in the
 * profile uses their version. Experience they told the companion about
 * ("other", with no organisation) becomes evidence for tailoring rather
 * than an entry. Returns null with nothing to work from.
 */
export function buildBaseCv(sources: BaseCvSources): CvContent | null {
  const draft = sources.cvImport?.draft ?? null;
  const imported = draft ? draftEntries(draft) : [];
  const entries = imported.map((item) => item.entry);
  const byKey = new Map(
    imported.map((item) => [
      keyOf(item.entry.title, item.entry.organisation),
      item,
    ]),
  );
  const known = new Set(byKey.keys());
  const stories: CvContent['stories'] = [];

  for (const experience of sources.experiences) {
    if (experience.category === 'other' && !experience.organisation) {
      if (experience.description.trim())
        stories.push({
          topic: clip(experience.roleTitle, 200),
          text: experience.description.trim().slice(0, 4000),
        });
      continue;
    }
    const key = keyOf(experience.roleTitle, experience.organisation);
    const match = byKey.get(key);
    if (match && editedInProfile(experience, match.fullText))
      match.entry.bullets = bulletsOf(experience.description);

    if (known.has(key)) continue;
    known.add(key);
    entries.push({
      kind: KIND_BY_CATEGORY[experience.category],
      title: clip(experience.roleTitle, 200),
      organisation: clip(experience.organisation, 200) || null,
      start: clip(experience.startDate, 40) || null,
      end: clip(experience.endDate, 40) || null,
      bullets: bulletsOf(experience.description),
    });
  }

  if (!entries.length) return null;

  const skills: string[] = [];
  for (const skill of [
    ...sources.confirmedSkills,
    ...(draft?.extras.skills.map((candidate) => candidate.value ?? '') ?? []),
  ]) {
    const name = clip(skill, 120);
    if (name && !skills.some((s) => s.toLowerCase() === name.toLowerCase()))
      skills.push(name);
  }

  const profile = sources.profile;
  const firstJob = entries.find((entry) => entry.kind === 'work');
  // Name and place come from the CV first: the profile's are what Kompas
  // calls you ("Cil"), not what an employer should see ("Cil Poon").
  return {
    name:
      clip(draft?.profile.displayName.value, 200) ||
      clip(profile?.displayName, 200),
    headline:
      clip(profile?.currentRole, 200) || clip(firstJob?.title, 200) || '',
    email: clip(draft?.extras.email.value, 200) || null,
    phone: clip(draft?.extras.phone.value, 60) || null,
    location:
      clip(draft?.profile.location.value, 200) ||
      clip(profile?.location, 200) ||
      null,
    summary:
      clip(profile?.summary, 2000) || clip(draft?.profile.summary.value, 2000),
    entries: entries.slice(0, CV_LIMITS.maxEntries),
    skills: skills.slice(0, CV_LIMITS.maxSkills),
    stories: stories.slice(-CV_LIMITS.maxStories),
  };
}

/** Years worked, from the work entries' dates (overlaps aren't merged). */
export function yearsOfWork(cv: CvContent, now = new Date()): number {
  let months = 0;
  for (const entry of cv.entries) {
    if (entry.kind !== 'work') continue;
    const start = yearMonth(entry.start);
    const end = yearMonth(entry.end) ?? (start ? toIndex(now) : null);
    if (start !== null && end !== null && end >= start) months += end - start;
  }
  return months / 12;
}

const toIndex = (date: Date) => date.getFullYear() * 12 + date.getMonth();

function yearMonth(text: string | null): number | null {
  if (!text) return null;
  if (/present|current|now/i.test(text)) return null;
  const year = /(19|20)\d{2}/.exec(text);
  if (!year) return null;
  const months = [
    'jan',
    'feb',
    'mar',
    'apr',
    'may',
    'jun',
    'jul',
    'aug',
    'sep',
    'oct',
    'nov',
    'dec',
  ];
  const named = months.findIndex((month) => text.toLowerCase().includes(month));
  const numeric = /\b(\d{4})-(\d{2})\b/.exec(text);
  const month = numeric ? Number(numeric[2]) - 1 : Math.max(named, 0);
  return Number(year[0]) * 12 + month;
}
