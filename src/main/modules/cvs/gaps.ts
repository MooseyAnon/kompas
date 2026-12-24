import { showsRequirement, type CvContent } from '../../../shared/contracts';
import type { RoleBrief } from './tailor';

/** At most this many questions about one role at a time. */
const MAX_GAPS = 3;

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
    if (!showsRequirement(haystack, requirement)) gaps.push(requirement.trim());
    if (gaps.length === MAX_GAPS) break;
  }
  return gaps;
}
