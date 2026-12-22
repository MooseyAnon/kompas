/**
 * Whether a candidate's own text shows a requirement from a job advert,
 * by plain word matching. Shared so the CV writer (what to ask about while
 * writing) and the companion (what not to ask at all) agree.
 */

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
  if (haystack.includes(name)) return true;
  const key = [...new Set(words(name))];
  if (!key.length) return true;
  const found = key.filter((word) => haystack.includes(word)).length;
  return name.length <= 40 ? found === key.length : found / key.length >= 0.6;
}
