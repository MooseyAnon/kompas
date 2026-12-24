import type { OpportunityDetail } from '../../../../shared/contracts/job-discovery';

/** How each tag on the card is drawn (salary, place, setup, contract). */
export type TagKind = 'salary' | 'location' | 'arrangement' | 'employment';

export interface RoleTag {
  kind: TagKind;
  text: string;
}

/** A list line: an optional bold lead-in, then the rest. */
export interface RoleLine {
  lead: string | null;
  rest: string;
}

/** Everything the Taste role card shows, read from a role's details. */
export interface RoleCard {
  title: string;
  company: string | null;
  matchPercent: number | null;
  tags: RoleTag[];
  summary: string | null;
  doing: RoleLine[];
  learning: RoleLine[];
  lookingFor: string[];
}

const MAX_DOING = 4;
const MAX_LEARNING = 3;
const MAX_LOOKING_FOR = 4;
const MAX_SUMMARY_CHARS = 220;

/** "Research - interview users" → lead "Research", rest "interview users". */
const LEAD_SEPARATOR = /\s+[-–—]\s+|:\s+/;
const MAX_LEAD_WORDS = 4;

const SENTENCE_END = /(?<=[.!?])\s+/;

export function roleLine(text: string): RoleLine {
  const clean = text.trim();
  const separator = LEAD_SEPARATOR.exec(clean);
  const lead = separator ? clean.slice(0, separator.index) : '';
  const leadIsShort =
    lead.length > 0 && lead.split(/\s+/).length <= MAX_LEAD_WORDS;

  if (!separator || !leadIsShort) return { lead: null, rest: clean };

  return {
    lead,
    rest: clean.slice(separator.index + separator[0].length),
  };
}

/** Website menus and buttons captured with the posting, not about the role. */
const PAGE_CHROME =
  /skip to (main )?content|sign in|log in|create (a )?free account|cookie|home \/|\bjobs \/|apply now|©|all rights reserved|privacy policy|terms of (use|service)/i;

/** About applying, not about the role: hiring steps, forms, legal lines. */
const ABOUT_APPLYING =
  /hiring process|interview (process|stage|round)|\bstage \d|your application|application (process|form)|\bapply\b|\bapplicants?\b|recruit(er|ment)|equal opportunit|accommodations?\b|right to work|be in touch|closing date/i;

/** Clearly about the work again, after a section about applying. */
const BACK_TO_THE_ROLE =
  /\b(you(['’]ll| will)|we(['’]re| are)|join|this role|the role|mission|about (us|the role))\b/i;

/** Lines that read as being about the work or the company. */
const ABOUT_THE_ROLE =
  /\b(you(['’]ll| will)?|your|we(['’]re| are)?|our|join|role|team|mission|build(ing)?|help(ing)?)\b/i;

/** Four or more Capitalised Words in a row: a menu, not a sentence. */
const MENU_RUN = /(?:\b[A-Z][a-z]+\b[\s•|·/]+){4,}/;

/** Menus split on these as well as on full stops. */
const SEGMENT_BREAK = /(?<=[.!?])\s+|\s+[•|·]\s+/;

const startsWith = (text: string, prefix: string | null | undefined) =>
  !!prefix && text.toLowerCase().startsWith(prefix.toLowerCase() + ' ');

type Verdict = string | 'applying' | null;

/** A posting sentence worth showing on the card; 'applying' or null if not. */
function cleanSentence(
  raw: string,
  role: { title?: string | null; company?: string | null },
): Verdict {
  let sentence = raw.trim();
  // "Product Designer Our team…": a heading glued to the first sentence.
  for (const heading of [role.title, role.company])
    if (startsWith(sentence, heading))
      sentence = sentence.slice(heading!.length).trim();
  if (ABOUT_APPLYING.test(sentence)) return 'applying';
  if (sentence.split(' ').length < 6) return null;
  if (!/[a-z]/.test(sentence) || !/[.!?]$/.test(sentence)) return null;
  if (PAGE_CHROME.test(sentence)) return null;
  if (MENU_RUN.test(sentence)) return null;
  // Mostly emoji or symbols isn't a description.
  if ((sentence.match(/[^\w\s.,'’!?&()-]/g) ?? []).length > 4) return null;
  return sentence;
}

/**
 * The first sentence or two of the posting that are about the role or
 * the company, kept short. Menus, footers, hiring steps and headings
 * picked up with the page are skipped; nothing suitable gives null.
 */
export function summaryOf(
  postingText: string | null,
  role: { title?: string | null; company?: string | null } = {},
): string | null {
  if (!postingText) return null;

  const sentences: string[] = [];
  // After a bit about applying (hiring steps, a video from the lead…),
  // skip on until it's clearly about the work again.
  let applying = false;
  for (const line of postingText.split(/\n+/))
    for (const raw of line.replace(/\s+/g, ' ').trim().split(SEGMENT_BREAK)) {
      const verdict = cleanSentence(raw, role);
      if (verdict === 'applying') applying = true;
      else if (verdict && (!applying || BACK_TO_THE_ROLE.test(verdict))) {
        applying = false;
        sentences.push(verdict);
      }
    }

  // Start at the first one that sounds like it's about the job.
  const first = sentences.findIndex((sentence) =>
    ABOUT_THE_ROLE.test(sentence),
  );
  const picked = sentences.slice(Math.max(first, 0));

  let summary = '';
  for (const sentence of picked) {
    const next = summary ? `${summary} ${sentence}` : sentence;
    if (next.length > MAX_SUMMARY_CHARS) break;
    summary = next;
  }

  if (!summary && picked[0])
    return `${picked[0].slice(0, MAX_SUMMARY_CHARS - 1).trimEnd()}…`;

  return summary || null;
}

function sticker(text: string): string {
  return text.trim().replace(/\.$/, '');
}

/** Wording around a salary that the tag doesn't need. */
const SALARY_WORDS =
  /\b(annual salary|salary|per annum|p\.?a\.?|a year|per year|going rate)\b:?/gi;

const CURRENCIES: [RegExp, string][] = [
  [/£|\bGBP\b/i, '£'],
  [/\$|\bUSD\b/i, '$'],
  [/€|\bEUR\b/i, '€'],
];

/**
 * A salary as a short, even tag: "£52k – £54k" for yearly pay (rounded up
 * to the next thousand), "£15.50/hr" or "£450/day" for hourly or daily
 * rates. Text it can't read figures from is just tidied.
 */
export function salaryTag(text: string): string {
  const figures = [...text.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(k\b)?/gi)]
    .map(([, digits, thousands]) => {
      const value = Number(digits.replace(/,/g, ''));
      return thousands ? value * 1000 : value;
    })
    .filter((value) => Number.isFinite(value) && value > 0)
    .slice(0, 2);
  if (!figures.length) {
    return text
      .replace(SALARY_WORDS, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  const symbol = CURRENCIES.find(([pattern]) => pattern.test(text))?.[1] ?? '£';
  const rate = /\b(hour|hourly|hr)\b/i.test(text)
    ? '/hr'
    : /\b(day|daily)\b/i.test(text)
      ? '/day'
      : null;

  const shown = rate
    ? figures.map(
        (value) =>
          `${symbol}${Number.isInteger(value) ? value : value.toFixed(2)}`,
      )
    : figures.map((value) => `${symbol}${Math.ceil(value / 1000)}k`);
  const range = [...new Set(shown)].join(' – ');
  return rate ? `${range}${rate}` : range;
}

function tagsOf(role: OpportunityDetail): RoleTag[] {
  const jd = role.extraction?.jd;
  const candidates: [TagKind, string | null | undefined][] = [
    ['salary', jd?.salaryText ? salaryTag(jd.salaryText.text) : null],
    ['location', jd?.location?.text ?? role.location],
    ['arrangement', jd?.workArrangement?.text],
    ['employment', jd?.employmentType?.text],
  ];

  return candidates
    .filter((entry): entry is [TagKind, string] => Boolean(entry[1]?.trim()))
    .map(([kind, text]) => ({ kind, text: text.trim() }));
}

export function roleCardOf(role: OpportunityDetail): RoleCard {
  const jd = role.extraction?.jd ?? null;
  const benefits = [...(jd?.benefits ?? []), ...(jd?.otherCompensation ?? [])];
  const skills = jd?.requiredSkills.length
    ? jd.requiredSkills
    : (jd?.preferredSkills ?? []);
  const coverage = role.match?.coverage ?? role.coverage;

  return {
    title: role.title,
    company: role.company,
    matchPercent: coverage === null ? null : Math.round(coverage * 100),
    tags: tagsOf(role),
    summary: summaryOf(role.postingText, role),
    doing: (jd?.responsibilities ?? [])
      .slice(0, MAX_DOING)
      .map((item) => roleLine(item.text)),
    learning: benefits
      .slice(0, MAX_LEARNING)
      .map((item) => roleLine(item.text)),
    lookingFor: skills
      .slice(0, MAX_LOOKING_FOR)
      .map((item) => sticker(item.text)),
  };
}

const HIRING =
  /\b(hiring|careers?|jobs?|join (us|our team)|vacanc(y|ies)|apply|open roles?|we'?re growing)\b/i;

/**
 * Just the company's name, without what job boards tack on
 * ("Emma - we are hiring!", "Monzo | Careers", "Zinc is hiring").
 */
export function companyName(raw: string | null): string | null {
  if (!raw) return null;
  let name = raw.trim();
  // "Emma - we are hiring!", "Monzo | Careers", "Nevis: Join us"
  const parts = name.split(/\s+[-–—|:·•]\s+|\s*\|\s*/);
  if (parts.length > 1) {
    const kept = parts.filter((part) => !HIRING.test(part));
    name = (kept[0] ?? parts[0]).trim();
  }
  // "Zinc is hiring", "Zinc (we're hiring!)"
  name = name
    .replace(/\s*\((?=[^)]*\b(hiring|careers?|jobs?)\b)[^)]*\)\s*/i, ' ')
    .replace(/\s+(is|are)\s+hiring\b.*$/i, '')
    .replace(/[\s!.,]+$/, '')
    .trim();
  return name || raw.trim();
}
