/**
 * Turns a line the candidate wrote about themselves into a CV line, for
 * when their own words are printed instead of the model's. It only takes
 * words away (and capitalises what's left), so the result says nothing
 * the original doesn't. Anything it isn't sure of is left as written.
 */

import { saysOnlyWhatWasNotDone } from '../../../shared/contracts';

const SENTENCE_BREAK = /(?<=[.!?])\s+(?=[A-Z])/;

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
