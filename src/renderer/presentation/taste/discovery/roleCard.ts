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

/** Website menus and buttons captured with the posting, not about the role. */
const PAGE_CHROME =
  /skip to (main )?content|sign in|log in|create (a )?free account|cookie|home \/|\bjobs \/|apply now/i;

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

/** The first sentence or two of the posting, kept short. */
export function summaryOf(postingText: string | null): string | null {
  if (!postingText) return null;

  const sentences = postingText
    .replace(/\s+/g, ' ')
    .trim()
    .split(SENTENCE_END)
    .filter((sentence) => sentence.split(' ').length >= 6)
    .filter((sentence) => !PAGE_CHROME.test(sentence));

  let summary = '';
  for (const sentence of sentences) {
    const next = summary ? `${summary} ${sentence}` : sentence;
    if (next.length > MAX_SUMMARY_CHARS) break;
    summary = next;
  }

  if (!summary && sentences[0])
    return `${sentences[0].slice(0, MAX_SUMMARY_CHARS - 1).trimEnd()}…`;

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
    summary: summaryOf(role.postingText),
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
