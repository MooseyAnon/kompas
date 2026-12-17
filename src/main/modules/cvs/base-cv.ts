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

function draftEntries(draft: CvDraft): CvEntry[] {
  return draft.experiences
    .filter((entry) => entry.roleTitle.value)
    .map((entry) => ({
      kind: KIND_BY_CATEGORY[entry.category],
      title: clip(entry.roleTitle.value, 200),
      organisation: clip(entry.organisation.value, 200) || null,
      start: clip(entry.startDate.value, 40) || null,
      end: clip(entry.endDate.value, 40) || null,
      bullets: bulletsOf(entry.description.value),
    }));
}

/**
 * Rebuilds the person's CV as data: their latest CV import gives the
 * shape (jobs with their bullets, education, projects, contact details);
 * the profile adds anything entered since. Experience they told the
 * companion about ("other", with no organisation) becomes evidence for
 * tailoring rather than an entry. Returns null with nothing to work from.
 */
export function buildBaseCv(sources: BaseCvSources): CvContent | null {
  const draft = sources.cvImport?.draft ?? null;
  const entries = draft ? draftEntries(draft) : [];
  const known = new Set(entries.map((e) => keyOf(e.title, e.organisation)));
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
  return {
    name:
      clip(profile?.displayName, 200) ||
      clip(draft?.profile.displayName.value, 200),
    headline:
      clip(profile?.currentRole, 200) || clip(firstJob?.title, 200) || '',
    email: clip(draft?.extras.email.value, 200) || null,
    phone: clip(draft?.extras.phone.value, 60) || null,
    location:
      clip(profile?.location, 200) ||
      clip(draft?.profile.location.value, 200) ||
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
