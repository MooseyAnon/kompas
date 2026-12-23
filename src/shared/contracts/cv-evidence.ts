/**
 * Whether a candidate's own text shows a requirement from a job advert,
 * by plain word matching. Shared so the CV writer (what to ask about while
 * writing) and the companion (what not to ask at all) agree. Sentences
 * that only say what the candidate hasn't done ("I have never used SQL")
 * show nothing, and the CV writer leaves them off the page for the same
 * reason.
 */

/** "didn't" as "did not", so one pattern finds both. */
const spelledOut = (text: string) =>
  text.replace(/\b(\w+)n['’]t\b/gi, '$1 not');

/** "I", "we" or no subject at all, as CVs often leave it out. */
const SUBJECT = '^(?:(?:i|we) )?';

/**
 * Sentences that only report missing experience or something that didn't
 * happen. Only these known shapes count: many negatives are achievements
 * ("I never exceeded budget", "I made no errors in 400 audits").
 */
const NEVER_DID = new RegExp(
  SUBJECT +
    '(?:(?:have|had|did) )?(?:never|not) (?:yet )?' +
    '(?:use|work|tr(?:y|ied)|learn|stud(?:y|ied)|complete|finish|r[ua]n)' +
    '(?:d|ed|t)?\\b',
  'i',
);
const LACKS = new RegExp(
  SUBJECT +
    '(?:(?:have|had) )?no (?:\\w+ )?(?:experience|knowledge|training)\\b',
  'i',
);
const RAN_NONE = new RegExp(SUBJECT + '(?:ran|did) no\\b', 'i');
const NOT_RELEASED = new RegExp(
  '^(?:it|this|(?:the|our) [\\w-]+) (?:did|was|were|has|had) not ' +
    '(?:yet )?(?:been )?(?:launch|ship|deploy|release|publish|go live)',
  'i',
);
const NOT_DONE = [NEVER_DID, LACKS, RAN_NONE, NOT_RELEASED];

/** The sentence goes on to say what they did do. */
const TURNS_POSITIVE = /\b(but|however|instead|although|though)\b/i;

/** Whether a sentence only says what the candidate hasn't done. */
export function saysOnlyWhatWasNotDone(sentence: string): boolean {
  const plain = spelledOut(sentence.trim());
  if (TURNS_POSITIVE.test(plain)) return false;
  return NOT_DONE.some((shape) => shape.test(plain));
}

/** Where one claim ends and the next begins ("…Figma, but never SQL"). */
const CLAUSE_BREAK =
  /(?<=[.!?;])\s+|\s*\n\s*|,?\s+(?:but|however|although|though)\s+/i;

/** The text without the clauses that only say what wasn't done. */
const affirmed = (text: string) =>
  text
    .split(CLAUSE_BREAK)
    .filter((clause) => !saysOnlyWhatWasNotDone(clause))
    .join(' \n ');

/** Words too common to show a requirement on their own. */
const STOP = new Set(
  (
    'and or the a an of to in for with on at by from as is are be you your ' +
    'our we will can have has using use experience strong knowledge ' +
    'ability skills skill working work years year plus etc'
  ).split(' '),
);

const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9+#.]+/)
    .map((word) => word.replace(/^\.+|\.+$/g, ''))
    .filter((word) => word.length > 1 && !STOP.has(word));

/**
 * Does the text show this requirement? A short skill counts when it's
 * named (or all its words appear); a requirement sentence counts when most
 * of its key words do. `haystack` is lower case.
 */
export function showsRequirement(
  haystack: string,
  requirement: string,
): boolean {
  const name = requirement.trim().toLowerCase();
  if (!name) return true;

  const text = affirmed(haystack);
  if (text.includes(name)) return true;

  const key = [...new Set(words(name))];
  if (!key.length) return true;
  const found = key.filter((word) => text.includes(word)).length;
  return name.length <= 40 ? found === key.length : found / key.length >= 0.6;
}
