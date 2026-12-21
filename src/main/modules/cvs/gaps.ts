import type { CvContent } from '../../../shared/contracts';
import type { RoleBrief } from './tailor';

/** At most this many questions about one role at a time. */
const MAX_GAPS = 3;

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

/** Everything the CV says, as one lower-case haystack. */
function evidence(cv: CvContent): string {
  return [
    cv.headline,
    cv.summary,
    ...cv.skills,
    ...cv.entries.flatMap((entry) => [
      entry.title,
      entry.organisation ?? '',
      ...entry.bullets,
    ]),
    ...cv.stories.flatMap((story) => [story.topic, story.text]),
  ]
    .join(' \n ')
    .toLowerCase();
}

/**
 * Does the text show this requirement? A short skill counts when it's
 * named (or all its words appear); a requirement sentence counts when most
 * of its key words do. `haystack` is lower case.
 */
export function shows(haystack: string, requirement: string): boolean {
  const name = requirement.trim().toLowerCase();
  if (!name) return true;
  if (haystack.includes(name)) return true;
  const key = [...new Set(words(name))];
  if (!key.length) return true;
  const found = key.filter((word) => haystack.includes(word)).length;
  return name.length <= 40 ? found === key.length : found / key.length >= 0.6;
}

/**
 * What the role asks for that the CV doesn't show yet, most important
 * first (required before preferred), for the companion to ask about while
 * the CV is written.
 */
export function gapsFor(cv: CvContent, role: RoleBrief): string[] {
  const haystack = evidence(cv);
  const seen = new Set<string>();
  const gaps: string[] = [];
  for (const requirement of [...role.requiredSkills, ...role.preferredSkills]) {
    const key = requirement.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (!shows(haystack, requirement)) gaps.push(requirement.trim());
    if (gaps.length === MAX_GAPS) break;
  }
  return gaps;
}
