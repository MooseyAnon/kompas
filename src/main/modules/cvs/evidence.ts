import type { CvContent, CvEntry } from '../../../shared/contracts';

/**
 * The evidence register: every line the candidate gave us, numbered E1,
 * E2, … in order. Kompas builds it (not the model), so every quote is
 * exactly the candidate's own text; the model only cites the IDs. Lines
 * come from the CV (as Kompas holds it) and from answers the candidate
 * confirmed to Kopi.
 */

export type EvidenceSource = 'candidate_cv' | 'verified_answers';

/** What a line is, so a CV line can only cite the right kind of line. */
export type EvidenceRole =
  | 'name'
  | 'contact'
  | 'headline'
  | 'summary'
  | 'heading'
  | 'detail'
  | 'skills'
  | 'answer';

export interface Evidence {
  id: string;
  source: EvidenceSource;
  quote: string;
  role: EvidenceRole;
  /**
   * The CV entry a heading or detail line belongs to, or the entry an
   * answer was filed under (null: it can support any entry).
   */
  entryIndex: number | null;
}

export interface EvidenceRegister {
  items: Evidence[];
  byId: Map<string, Evidence>;
  /** The candidate's CV as one text, which every CV quote is part of. */
  cvText: string;
  answers: string[];
}

type Line = Omit<Evidence, 'id' | 'source'>;

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const LINK = /\bhttps?:\/\/\S+|\bwww\.\S+/i;
const PHONE = /^\+?[\d ()-]{7,}$/;
const YEAR = /\b(19|20)\d{2}\b/;

/** A Kopi story's first line names where it happened. */
const STORY_PLACE = /^At: (.+)\n/;

/** "Product Designer, Wharf Finch", as Kopi names a job when filing. */
const placeOf = (entry: CvEntry) =>
  (entry.organisation
    ? `${entry.title}, ${entry.organisation}`
    : entry.title
  ).toLowerCase();

/**
 * The CV entry a story was filed under ("At: Product Designer, Wharf
 * Finch"), or null when it names none or a place not on the CV.
 */
export function storyEntry(cv: CvContent, story: string): number | null {
  const place = STORY_PLACE.exec(story)?.[1]?.trim().toLowerCase();
  if (!place) return null;

  const index = cv.entries.findIndex((entry) => placeOf(entry) === place);
  return index < 0 ? null : index;
}

function register(
  lines: Line[],
  answers: string[],
  /** The entry each answer was filed under (null: any entry). */
  answerEntries: (number | null)[] = [],
): EvidenceRegister {
  const items: Evidence[] = [
    ...lines.map((line) => ({ ...line, source: 'candidate_cv' as const })),
    ...answers.map((answer, index) => ({
      quote: answer,
      role: 'answer' as const,
      entryIndex: answerEntries[index] ?? null,
      source: 'verified_answers' as const,
    })),
  ].map((item, index) => ({ id: `E${index + 1}`, ...item }));

  return {
    items,
    byId: new Map(items.map((item) => [item.id, item])),
    cvText: lines.map((line) => line.quote).join('\n'),
    answers,
  };
}

/**
 * An entry's heading line, e.g.
 * "Product Designer, Wharf Finch | 2022 – 2023".
 */
export function headingOf(entry: CvEntry): string {
  const name = [entry.title, entry.organisation].filter(Boolean).join(', ');
  const dates = [entry.start, entry.end ?? (entry.start ? 'Present' : null)]
    .filter(Boolean)
    .join(' – ');
  return dates ? `${name} | ${dates}` : name;
}

/** The skills line, as printed on the CV. */
export const skillsLineOf = (skills: string[]) => skills.join(' · ');

/** The register for a CV as Kompas holds it, plus the candidate's stories. */
export function registerFromCv(cv: CvContent): EvidenceRegister {
  const lines: Line[] = [];
  const add = (quote: string | null, role: EvidenceRole, entry = -1) => {
    if (quote?.trim())
      lines.push({ quote, role, entryIndex: entry < 0 ? null : entry });
  };

  add(cv.name, 'name');
  for (const contact of [cv.location, cv.email, cv.phone])
    add(contact, 'contact');
  add(cv.headline, 'headline');
  add(cv.summary, 'summary');
  cv.entries.forEach((entry, index) => {
    add(headingOf(entry), 'heading', index);
    for (const bullet of entry.bullets) add(bullet, 'detail', index);
  });
  if (cv.skills.length) add(skillsLineOf(cv.skills), 'skills');

  return register(
    lines,
    cv.stories.map((story) => story.text),
    cv.stories.map((story) => storyEntry(cv, story.text)),
  );
}

/**
 * The register for a CV given as plain text (as in the kit's cases): the
 * first line is the name, contact lines are found by shape, a line with a
 * " | " and a year starts an entry, and other lines belong to the entry
 * above them.
 */
export function registerFromText(
  cvText: string,
  answers: string[],
): EvidenceRegister {
  const quotes = cvText
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  let entry = -1;
  const lines = quotes.map((quote, index): Line => {
    const role = textRoleOf(quote, index);
    if (role === 'heading') entry += 1;
    const inEntry = role === 'heading' || role === 'detail';
    return { quote, role, entryIndex: inEntry && entry >= 0 ? entry : null };
  });

  return register(lines, answers);
}

function textRoleOf(quote: string, index: number): EvidenceRole {
  if (index === 0) return 'name';

  const isContact = EMAIL.test(quote) || LINK.test(quote) || PHONE.test(quote);
  if (isContact) return 'contact';

  const isHeading = quote.includes(' | ') && YEAR.test(quote);
  return isHeading ? 'heading' : 'detail';
}
