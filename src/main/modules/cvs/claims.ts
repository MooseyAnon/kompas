/**
 * Checks one CV line against the evidence it cites. These are exactness
 * checks, not proof of meaning: they catch numbers, names, tools,
 * eligibility claims, lost qualifiers, inflated ownership, team results
 * credited to one person, unfinished degrees written as finished, and
 * lines mostly made of words the cited lines don't contain. Semantics and
 * scope beyond that are for the separate reviewer pass or the candidate.
 */

const NUMBER_WORDS: Record<string, string> = {
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  eleven: '11',
  twelve: '12',
  fifteen: '15',
  twenty: '20',
};
const NUMBER_WORD = new RegExp(
  `\\b(${Object.keys(NUMBER_WORDS).join('|')})\\b`,
  'gi',
);

/** A number with its currency and unit, e.g. £75,000 or 46% or 2bn. */
const NUMBER = /[£$€]?\d+(?:[.,]\d+)*(?:%|k\b|m\b|bn\b)?/gi;
/** The same, but only standing on its own (not part of "GA4"). */
const STANDALONE_NUMBER =
  /(?<![A-Za-z\d])[£$€]?\d+(?:[.,]\d+)*(?:%|k\b|m\b|bn\b)?/gi;

/** Words that make a sentence say the opposite ("never used SQL"). */
const NEGATION = /\b(never|no|not|without|none)\b|n['’]t\b/i;

/** Claims that need direct proof: eligibility, licences, credentials. */
const GATES = [
  /right to work/i,
  /sponsorship/i,
  /\bvisa\b/i,
  /licen[cs]e/i,
  /eligib/i,
  /security clearance/i,
  /\bchartered\b/i,
  /\bcertified\b/i,
];

/** Whether a line talks about an eligibility gate or credential. */
export const mentionsGate = (text: string) =>
  GATES.some((gate) => gate.test(text));

const MUST = /\b(must|required|essential|need to|you will need)\b/i;

/**
 * The advert's sentences that set an eligibility gate, e.g. "Applicants
 * must have unrestricted UK right to work." These need the candidate's
 * own answer, never an inference.
 */
export function gatesIn(advert: string): string[] {
  return advert
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => mentionsGate(sentence) && MUST.test(sentence));
}

/**
 * Words that change what a number means. A line that reuses a number from
 * a sentence with one of these must keep a word from the same family.
 */
const QUALIFIERS = [
  /forecast|estimat|projected|predict/i,
  /\bpilot/i,
  /prototype/i,
  /\bmock\b/i,
  /coursework|course|module|assessed/i,
];

/** Ownership words a line may only use when the evidence does. */
const OWNERSHIP = [
  /\b(led|lead|leading|leads)\b/i,
  /\bmanag(e|ed|es|ing)\b/i,
  /\bhead(ed|ing)?\b(?! of)/i,
  /\bown(ed|ing|s)?\b/i,
  /\bdirect(ed|ing)\b/i,
  /\bsupervis/i,
  /\bspearhead/i,
];

/** A sentence that credits its result to a group, not the candidate. */
const TEAM_RESULT = /\b(the|our|a) ([\w-]+ )?team\b|\bwe\b/i;
const TEAM = /\bteam\b/i;

/** A degree that isn't finished yet ("2024–2027 (expected)"). */
const UNFINISHED = /\bexpected\b|final[- ]year|not (yet )?complet|in progress/i;
const DEGREE = /\b(BSc|BA|MSc|MA|BEng|MEng|PhD|degree|diploma|graduate)\b/i;
/** Words that say a degree is finished, whatever else the line says. */
const FINISHED = /\b(graduate[ds]?|holds?|holder)\b/i;

/**
 * Words that carry no fact of their own, left out when measuring how
 * much of a line its evidence supports.
 */
const FILLER = new Set(
  (
    'a an the and or of for to in on at by with from into as via per its ' +
    'their our my i we it this that these those was were is are be been ' +
    'has have had after before during over up than then which who while ' +
    'also both each all more out'
  ).split(' '),
);
/**
 * A line is made up when more than this share of its content words, and
 * at least MIN_UNSUPPORTED of them, appear nowhere in what it cites. The
 * kit's gold lines stay under half; made-up lines from a 4B model ran
 * from three quarters up.
 */
const MAX_UNSUPPORTED_SHARE = 0.5;
const MIN_UNSUPPORTED = 3;
/** Words this long compare by their first letters ("designed" = "design"). */
const STEM_LENGTH = 5;

/** Common capitalised words that aren't names or tools. */
const PLAIN_WORDS = new Set(['I', 'A', 'An', 'The', 'And', 'Or']);

/** Compares words without case or a plural "s" ("Systems" = "system"). */
const wordKey = (word: string) => word.toLowerCase().replace(/s$/, '');

const withDigits = (text: string) =>
  text.replace(NUMBER_WORD, (word) => NUMBER_WORDS[word.toLowerCase()]);

const normalNumber = (token: string) =>
  token.toLowerCase().replace(/,/g, '').replace(/[.]$/, '');

function numbersIn(text: string, pattern: RegExp): Set<string> {
  return new Set(
    (withDigits(text).match(pattern) ?? []).map((token) => normalNumber(token)),
  );
}

function sentencesOf(quotes: string[]): string[] {
  return quotes.flatMap((quote) =>
    quote.split(/(?<=[.!?])\s+/).filter(Boolean),
  );
}

const affirmed = (sentences: string[]) =>
  sentences.filter((sentence) => !NEGATION.test(sentence));

/**
 * Capitalised words in a line (names, tools, places), skipping the first
 * word of each sentence, which is capitalised anyway.
 */
function namesIn(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .flatMap((sentence) => sentence.split(/\s+/).slice(1))
    .map((word) => word.replace(/^[("'‘“]+|[)"'’”.,;:!?]+$/g, ''))
    .filter((word) => /^[A-Z]/.test(word) && !PLAIN_WORDS.has(word));
}

/**
 * Words the evidence lets a line use: every word of the cited sentences,
 * plus the spelled-out form of an acronym they use (e.g. "Google
 * Analytics 4" for "GA4"), when the line spells it out.
 */
function allowedNames(line: string, sentences: string[]): Set<string> {
  const allowed = new Set(
    sentences.flatMap((sentence) =>
      sentence.split(/[^A-Za-z0-9+#&-]+/).map(wordKey),
    ),
  );
  const acronyms = new Set(
    sentences
      .flatMap((sentence) => sentence.match(/\b[A-Z]{2,}\d*\b/g) ?? [])
      .map((acronym) => acronym.replace(/\d+$/, '')),
  );

  // Any stretch of a run of capitalised words can spell an acronym out
  // ("Used Google Analytics" contains "Google Analytics" for GA).
  const runs = line.match(/(?:\b[A-Z][a-z]+\b\s?)+/g) ?? [];
  for (const run of runs)
    for (const word of spelledOut(run.trim().split(/\s+/), acronyms))
      allowed.add(wordKey(word));
  return allowed;
}

/** The words of any stretch of `words` whose initials make an acronym. */
function spelledOut(words: string[], acronyms: Set<string>): string[] {
  const found: string[] = [];
  for (let start = 0; start < words.length; start += 1)
    for (let end = start + 2; end <= words.length; end += 1) {
      const stretch = words.slice(start, end);
      const initials = stretch.map((word) => word[0]).join('');
      if (acronyms.has(initials)) found.push(...stretch);
    }
  return found;
}

/** A word's comparable form: lower case, common endings off, shortened. */
function stemOf(word: string): string {
  const bare = word.toLowerCase().replace(/(ing|ed|es|s|ly)$/, '');
  return bare.length >= STEM_LENGTH ? bare.slice(0, STEM_LENGTH) : bare;
}

/** The words of a text that could carry a fact. */
const contentWords = (text: string) =>
  (text.match(/[A-Za-z][A-Za-z'’-]*/g) ?? [])
    .map((word) => word.replace(/['’]s$/, ''))
    .filter((word) => word.length > 2 && !FILLER.has(word.toLowerCase()));

/**
 * Flags a line mostly made of words its evidence doesn't contain, such as
 * "Validated cleaned datasets against schema expectations" written from
 * "I used Python with pandas to clean 6,000 comments". Rewording is fine;
 * new activity is not.
 */
function madeUp(text: string, sentences: string[]): string[] {
  const allowed = allowedNames(text, sentences);
  const known = new Set(
    contentWords(sentences.join(' '))
      .flatMap((word) => word.split('-'))
      .map(stemOf),
  );
  const supported = (word: string) =>
    allowed.has(wordKey(word)) ||
    word.split('-').every((part) => known.has(stemOf(part)));

  const words = contentWords(text);
  const missing = words.filter((word) => !supported(word));
  const mostlyNew =
    missing.length >= MIN_UNSUPPORTED &&
    missing.length > words.length * MAX_UNSUPPORTED_SHARE;
  return mostlyNew
    ? [`mostly says things the evidence does not (${missing.join(', ')})`]
    : [];
}

/** A number from a team's result must stay credited to the team. */
function lostTeam(text: string, sentences: string[]): string[] {
  if (TEAM.test(text)) return [];

  const numbers = numbersIn(text, STANDALONE_NUMBER);
  const fromTeam = sentences.some(
    (sentence) =>
      TEAM_RESULT.test(sentence) &&
      [...numbersIn(sentence, NUMBER)].some((number) => numbers.has(number)),
  );
  return fromTeam ? ['credits a team result to the candidate alone'] : [];
}

/** An unfinished degree must not read as finished. */
function finishedTooSoon(text: string, citedText: string): string[] {
  const claimsFinished = FINISHED.test(text) && DEGREE.test(text);
  return claimsFinished && UNFINISHED.test(citedText)
    ? ['says an unfinished degree is finished']
    : [];
}

/** Past forms that don't just add "-ed" ("took" for "take"). */
const IRREGULAR_PAST: Record<string, string> = {
  begin: 'began',
  bring: 'brought',
  build: 'built',
  choose: 'chose',
  do: 'did',
  draw: 'drew',
  drive: 'drove',
  find: 'found',
  get: 'got',
  give: 'gave',
  grow: 'grew',
  hold: 'held',
  keep: 'kept',
  know: 'knew',
  lead: 'led',
  make: 'made',
  meet: 'met',
  oversee: 'oversaw',
  run: 'ran',
  see: 'saw',
  sell: 'sold',
  send: 'sent',
  speak: 'spoke',
  spend: 'spent',
  take: 'took',
  teach: 'taught',
  think: 'thought',
  undertake: 'undertook',
  win: 'won',
  write: 'wrote',
};

function pastFormsOf(verb: string): string[] {
  const forms = [`${verb}ed`, `${verb}d`];
  if (/[^aeiou]y$/.test(verb)) forms.push(`${verb.slice(0, -1)}ied`);
  if (/[^aeiou][aeiou][bdgklmnprt]$/.test(verb))
    forms.push(`${verb}${verb.slice(-1)}ed`);
  if (IRREGULAR_PAST[verb]) forms.push(IRREGULAR_PAST[verb]);
  return forms;
}

/**
 * A line that opens with a verb the evidence put in the past ("Aligned",
 * "Took") must keep it there: "Align" and "Take" read as if the candidate
 * still does it, which a small model slips into.
 */
function presentForPast(text: string, citedText: string): string[] {
  const first = /^[A-Za-z]+/.exec(text.trim())?.[0];
  if (!first) return [];

  const verb = first.toLowerCase();
  const cited = new Set(citedText.toLowerCase().match(/[a-z]+/g) ?? []);
  if (cited.has(verb)) return [];

  const past = pastFormsOf(verb).find((form) => cited.has(form));
  return past ? [`puts "${past}" from the evidence in the present tense`] : [];
}

/**
 * What's wrong with a CV line, given the quotes it cites. An empty list
 * means the line passed every check.
 */
export function claimProblems(text: string, citedQuotes: string[]): string[] {
  if (!citedQuotes.length) return [`"${text}" cites no evidence`];

  const problems: string[] = [];
  const sentences = sentencesOf(citedQuotes);
  const supported = affirmed(sentences);
  const supportedText = supported.join(' ');

  const known = numbersIn(citedQuotes.join(' '), NUMBER);
  for (const number of numbersIn(text, STANDALONE_NUMBER))
    if (!known.has(number))
      problems.push(`"${number}" is not in the cited evidence`);

  const allowed = allowedNames(text, supported);
  for (const name of namesIn(text))
    if (!allowed.has(wordKey(name)))
      problems.push(`"${name}" is not in the cited evidence`);

  for (const gate of GATES)
    if (gate.test(text) && !gate.test(supportedText))
      problems.push('eligibility or credential claim without direct evidence');

  for (const owner of OWNERSHIP)
    if (owner.test(text) && !owner.test(supportedText))
      problems.push('claims ownership or leadership the evidence does not');

  problems.push(
    ...lostQualifiers(text, sentences),
    ...lostTeam(text, sentences),
    ...finishedTooSoon(text, citedQuotes.join(' ')),
    ...presentForPast(text, citedQuotes.join(' ')),
    ...madeUp(text, sentences),
  );
  return problems;
}

/** A number reused from a forecast, pilot or prototype must say so. */
function lostQualifiers(text: string, sentences: string[]): string[] {
  const numbers = numbersIn(text, STANDALONE_NUMBER);
  const problems: string[] = [];

  for (const sentence of sentences) {
    const shared = [...numbersIn(sentence, NUMBER)].some((number) =>
      numbers.has(number),
    );
    if (!shared) continue;

    for (const qualifier of QUALIFIERS)
      if (qualifier.test(sentence) && !qualifier.test(text))
        problems.push(
          `drops "${sentence.match(qualifier)?.[0]}" from the evidence`,
        );
  }
  return problems;
}
