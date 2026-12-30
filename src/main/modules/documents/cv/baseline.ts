import {
  CLASSIC_CV_TEMPLATE_ID,
  cvSnapshotSchema,
  type CvContent,
  type CvEntry,
  type CvSnapshot,
} from '../../../../shared/contracts/cv';
import { normalizeExperienceDate } from '../../../../shared/contracts/experience-dates';
import type {
  Experience,
  Profile,
} from '../../../../shared/contracts/identity';

export interface BaselineCvInput {
  profile: Profile;
  experiences: readonly Experience[];
  skills: readonly string[];
}

const BULLET_PREFIX = /^(?:[•●▪◦‣]\s*|(?:[*–—-]|\d+[.)])\s+)/u;

/** A self-contained working copy; preserves Profile's order and date precision. */
export function buildBaselineCv(input: BaselineCvInput): CvSnapshot {
  const { profile, experiences, skills } = input;
  const content: CvContent = { version: 1 };
  const name = profile.displayName.trim();
  const location = profile.location?.trim();
  const summary = profile.summary?.trim();

  if (name || location) {
    content.personal = { ...(name && { name }), ...(location && { location }) };
  }
  if (summary) content.summary = summary;
  if (skills.length) content.skills = [...skills];

  for (const experience of experiences) {
    if (
      experience.profileId !== profile.id ||
      experience.verificationStatus !== 'user_confirmed'
    )
      continue;

    switch (experience.category) {
      case 'employment':
        (content.experience ??= []).push(toEntry(experience));
        break;
      case 'education':
        (content.education ??= []).push(toEntry(experience));
        break;
      case 'project':
        (content.projects ??= []).push(toEntry(experience));
        break;
    }
  }

  return cvSnapshotSchema.parse({
    displayName: name || 'CV',
    templateId: CLASSIC_CV_TEMPLATE_ID,
    content,
  });
}

function toEntry(experience: Experience): CvEntry {
  const organisation = experience.organisation?.trim();
  const startDate = normalizeExperienceDate(experience.startDate ?? '');
  const endDate = normalizeExperienceDate(experience.endDate ?? '');
  const bullets = experience.description
    .split(/\r\n?|\n/)
    .map((line): string => line.trim().replace(BULLET_PREFIX, ''))
    .filter(Boolean);

  return {
    id: experience.id,
    profileExperienceId: experience.id,
    title: experience.roleTitle,
    ...(organisation && { organisation }),
    ...(startDate && { startDate }),
    ...(endDate && { endDate }),
    ...(bullets.length && { bullets }),
  };
}
