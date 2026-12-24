import type { CvContent, CvEntry } from '../../../shared/contracts';
import { yearsOfWork } from './base-cv';

/** What the role asks for, from its job description. */
export interface RoleBrief {
  title: string;
  company: string | null;
  responsibilities: string[];
  requiredSkills: string[];
  preferredSkills: string[];
  /** The posting text, for employer instructions and eligibility gates. */
  advert?: string;
}

/**
 * How much to try to fit: one page, or two with 8+ years of work. These
 * are starting points; the service renders the CV and trims a step at a
 * time (`tighter`) until it fits its pages, so a CV fills its page with
 * whatever the person has to show.
 */
export interface CvBudget {
  pages: 1 | 2;
  /** Jobs and projects shown; education is always shown on top of these. */
  maxEntries: number;
  /** Bullets for the most recent job; each older job gets one fewer. */
  maxBullets: number;
  maxSkills: number;
}

const YEARS_FOR_TWO_PAGES = 8;
const ONE_PAGE: CvBudget = {
  pages: 1,
  maxEntries: 6,
  maxBullets: 5,
  maxSkills: 16,
};
const TWO_PAGES: CvBudget = {
  pages: 2,
  maxEntries: 9,
  maxBullets: 6,
  maxSkills: 20,
};

/** No job or project is cut below this many bullets for being older. */
const MIN_BULLETS = 2;
/** Projects stay short: the jobs carry the CV. */
const MAX_PROJECT_BULLETS = 3;
/** Room for a grade and a project or two: graduates lean on their degree. */
const MAX_EDUCATION_BULLETS = 3;

export function budgetFor(cv: CvContent, now = new Date()): CvBudget {
  return yearsOfWork(cv, now) >= YEARS_FOR_TWO_PAGES ? TWO_PAGES : ONE_PAGE;
}

/**
 * Bullets an entry gets: the most recent job the most, each older job one
 * fewer (down to a floor), projects a few, education a line or two.
 */
export function bulletsFor(
  budget: CvBudget,
  kind: CvEntry['kind'],
  workPosition: number,
): number {
  if (kind === 'education') return MAX_EDUCATION_BULLETS;
  if (kind !== 'work') return Math.min(MAX_PROJECT_BULLETS, budget.maxBullets);
  const floor = Math.min(MIN_BULLETS, budget.maxBullets);
  return Math.max(floor, budget.maxBullets - workPosition);
}

/** Trimming stops here: fewer jobs than this and the CV says too little. */
const MIN_ENTRIES = 2;

/** One step tighter, for when a draft runs over its pages. */
export function tighter(budget: CvBudget): CvBudget | null {
  if (budget.maxBullets > MIN_BULLETS)
    return { ...budget, maxBullets: budget.maxBullets - 1 };
  if (budget.maxEntries > MIN_ENTRIES)
    return { ...budget, maxEntries: budget.maxEntries - 1 };
  return null;
}

const WORD = /[a-z][a-z+#.]{1,}/g;
const STOP = new Set([
  'and',
  'the',
  'with',
  'for',
  'you',
  'your',
  'our',
  'will',
  'are',
  'who',
  'can',
  'from',
  'that',
  'this',
  'have',
  'experience',
  'years',
  'work',
  'working',
  'team',
  'strong',
]);

function wordsOf(text: string): Set<string> {
  return new Set(
    (text.toLowerCase().match(WORD) ?? []).filter((word) => !STOP.has(word)),
  );
}

function overlap(text: string, terms: Set<string>): number {
  let score = 0;
  for (const word of wordsOf(text)) if (terms.has(word)) score += 1;
  return score;
}

function termsOf(role: RoleBrief): Set<string> {
  return wordsOf(
    [
      role.title,
      ...role.requiredSkills,
      ...role.preferredSkills,
      ...role.responsibilities,
    ].join(' '),
  );
}

/** A line repeats another when this share of its words are in it. */
const REPEAT_SHARE = 0.6;
/** Lines shorter than this many words are too short to call repeats. */
const REPEAT_MIN_WORDS = 4;

/** A line's words and numbers ("26,600", "46%"), for spotting repeats. */
function termsOfLine(text: string): Set<string> {
  const numbers = text.match(/\d[\d,.]*%?/g) ?? [];
  return new Set([...wordsOf(text), ...numbers]);
}

function repeatsLine(line: string, others: Set<string>[]): boolean {
  const terms = termsOfLine(line);
  if (terms.size < REPEAT_MIN_WORDS) return false;
  return others.some((other) => {
    let shared = 0;
    for (const term of terms) if (other.has(term)) shared += 1;
    return shared / terms.size >= REPEAT_SHARE;
  });
}

/**
 * Whether a project only retells work already on the CV: most of its lines
 * repeat a line under one of the jobs. Case studies of the candidate's own
 * jobs often do, and the CV then says the same thing twice.
 */
export function repeatsWork(project: CvEntry, work: CvEntry[]): boolean {
  if (!project.bullets.length) return false;
  const workLines = work.flatMap((entry) => entry.bullets.map(termsOfLine));
  const repeated = project.bullets.filter((line) =>
    repeatsLine(line, workLines),
  );
  return repeated.length * 2 >= project.bullets.length;
}

/**
 * The candidate's projects (and other entries), the ones that speak to the
 * role first. Ties keep their CV order.
 */
export function projectsByRelevance(
  entries: CvEntry[],
  role: RoleBrief,
): { entry: CvEntry; score: number }[] {
  const terms = termsOf(role);
  return entries
    .filter((entry) => entry.kind === 'project' || entry.kind === 'other')
    .map((entry) => ({
      entry,
      score: overlap(`${entry.title} ${entry.bullets.join(' ')}`, terms),
    }))
    .sort((a, b) => b.score - a.score);
}

/** Projects that speak to the role can take up to this many places. */
const MAX_RELEVANT_PROJECTS = 2;
/** ...but never push the CV below this many jobs. */
const MIN_JOBS = 3;

/**
 * Jobs first (most recent first), with room kept for the projects that
 * speak to the role; any places left go to the other projects.
 */
function chooseEntries(
  work: CvEntry[],
  projects: { entry: CvEntry; score: number }[],
  maxEntries: number,
): CvEntry[] {
  const room = Math.max(1, maxEntries);
  const relevant = projects
    .filter((project) => project.score > 0)
    .slice(0, MAX_RELEVANT_PROJECTS)
    .map((project) => project.entry);
  const jobRoom = Math.max(
    Math.min(MIN_JOBS, work.length),
    room - relevant.length,
  );

  const chosen = [...work.slice(0, jobRoom), ...relevant].slice(0, room);
  for (const { entry } of projects) {
    if (chosen.length >= room) break;
    if (!chosen.includes(entry)) chosen.push(entry);
  }
  return chosen;
}

/**
 * Kompas's own tailoring, used without a local model and as the fallback:
 * keeps every fact as written, but leads each job with the bullets that
 * speak to the role, keeps the most relevant projects, and puts the skills
 * the role asks for first. Education always stays.
 */
export function tailorByRules(
  cv: CvContent,
  role: RoleBrief,
  budget: CvBudget,
): CvContent {
  const terms = termsOf(role);
  const ranked = (bullets: string[]) =>
    bullets
      .map((bullet, index) => ({
        bullet,
        index,
        score: overlap(bullet, terms),
      }))
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, budget.maxBullets)
      .sort((a, b) => a.index - b.index)
      .map((item) => item.bullet);

  const work = cv.entries.filter((entry) => entry.kind === 'work');
  const education = cv.entries.filter((entry) => entry.kind === 'education');
  const projects = projectsByRelevance(cv.entries, role).filter(
    ({ entry }) => !repeatsWork(entry, work),
  );

  const chosen = chooseEntries(work, projects, budget.maxEntries);

  const entries: CvEntry[] = [
    ...chosen.map((entry) => ({ ...entry, bullets: ranked(entry.bullets) })),
    ...education.map((entry) => ({
      ...entry,
      bullets: entry.bullets.slice(0, MAX_EDUCATION_BULLETS),
    })),
  ];

  const asked = [...role.requiredSkills, ...role.preferredSkills].map((s) =>
    s.toLowerCase(),
  );
  const skills = [...cv.skills]
    .map((skill, index) => ({
      skill,
      index,
      wanted: asked.some(
        (want) =>
          want.includes(skill.toLowerCase()) ||
          skill.toLowerCase().includes(want),
      ),
    }))
    .sort((a, b) => Number(b.wanted) - Number(a.wanted) || a.index - b.index)
    .slice(0, budget.maxSkills)
    .map((item) => item.skill);

  return { ...cv, entries, skills };
}
