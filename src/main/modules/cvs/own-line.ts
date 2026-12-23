/**
 * Turns a line the candidate wrote about themselves into a CV line, for
 * when their own words are printed instead of the model's. It only takes
 * words away (and capitalises what's left), so the result says nothing
 * the original doesn't. Anything it isn't sure of is left as written.
 */

const SENTENCE_BREAK = /(?<=[.!?])\s+(?=[A-Z])/;

/** "didn't" as "did not", so one pattern finds both. */
const spelledOut = (text: string) =>
  text.replace(/\b(\w+)n['’]t\b/gi, '$1 not');

/**
 * Sentences that only report missing experience or something that didn't
 * happen. Only these known shapes are dropped: many negatives are
 * achievements ("I never exceeded budget", "I made no errors in 400
 * audits"), and losing one is worse than printing a caveat.
 */
const NEVER_DID = new RegExp(
  '^(?:i|we) (?:(?:have|had|did) )?(?:never|not) (?:yet )?' +
    '(?:use|work|tr(?:y|ied)|learn|stud(?:y|ied)|complete|finish|r[ua]n)' +
    '(?:d|ed|t)?\\b',
  'i',
);
const LACKS =
  /^(?:i|we) (?:have|had) no (?:\w+ )?(?:experience|knowledge|training)\b/i;
const RAN_NONE = /^(?:i|we) (?:ran|did) no\b/i;
const NOT_RELEASED = new RegExp(
  '^(?:it|this|(?:the|our) [\\w-]+) (?:did|was|were|has|had) not ' +
    '(?:yet )?(?:been )?(?:launch|ship|deploy|release|publish|go live)',
  'i',
);
const NOT_DONE = [NEVER_DID, LACKS, RAN_NONE, NOT_RELEASED];

/** The sentence goes on to say what they did do. */
const TURNS_POSITIVE = /\b(but|however|instead|although|though)\b/i;

function saysOnlyWhatWasNotDone(sentence: string): boolean {
  const plain = spelledOut(sentence);
  if (TURNS_POSITIVE.test(plain)) return false;
  return NOT_DONE.some((shape) => shape.test(plain));
}

/** Past forms that can follow "I have" or "I was" and stand alone. */
const PAST = '(?:\\w+ed|led|built|run|written|made|taught|won|responsible)\\b';
const OPENING_HAVE = new RegExp(
  `^(?:I have|I['’]ve|I was) (?:also |since |then )?(?=${PAST})`,
);
/** "I", unless what follows only makes sense with it ("I am a …"). */
const OPENING_I =
  /^I (?:also |then )?(?!(?:am|was|have|had|can|could|will|would|do|did)\b)(?=[a-z])/;

const capitalised = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);

function withoutFirstPerson(sentence: string): string {
  const shorter = sentence.replace(OPENING_HAVE, '').replace(OPENING_I, '');
  return shorter === sentence ? sentence : capitalised(shorter);
}

/**
 * The line as a CV would print it: no opening "I", and no sentences that
 * only say what the candidate hasn't done. Null when nothing is left.
 */
export function asCvLine(text: string): string | null {
  const kept = text
    .split(SENTENCE_BREAK)
    .filter((sentence) => !saysOnlyWhatWasNotDone(sentence))
    .map(withoutFirstPerson);
  return kept.join(' ').trim() || null;
}
