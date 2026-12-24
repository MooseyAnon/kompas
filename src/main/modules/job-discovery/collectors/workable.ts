import { isDeepStrictEqual } from 'node:util';
import {
  array,
  BOARD_SEGMENT,
  canonicalUrl,
  identityKey,
  isHostedUrl,
  posting,
  record,
  string,
  strings,
  type AtsProvider,
} from './ats-shared';

const JOB_PATH = new RegExp(
  `^/(${BOARD_SEGMENT})/j/([A-Z0-9]{10})(?:/apply)?/?$`,
);

const LOCATION_FIELDS = new Set([
  'city',
  'region',
  'state',
  'country',
  'countryCode',
  'locations',
]);

function location(value: unknown): string {
  const item = record(value);
  return strings([item.city, item.region ?? item.state, item.country]).join(
    ', ',
  );
}

function jobLocations(job: Record<string, unknown>): string[] {
  const locations = strings(array(job.locations).map(location));

  return locations.length ? locations : strings([location(job)]);
}

function postingFields(job: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(job).filter(
      ([key]) => key !== 'description' && !LOCATION_FIELDS.has(key),
    ),
  );
}

/** Workable repeats multi-location postings with the same shortcode. */
function matchingJobs(
  value: unknown,
  jobId: string,
): Record<string, unknown>[] {
  const jobs = array(record(value).jobs)
    .map(record)
    .filter((job) => job.shortcode === jobId);
  const first = jobs[0];

  if (!first || first.hidden === true) return [];

  if (jobs.some((job) => !string(job.description))) return [];

  // Use the first variant's HTML without comparing large descriptions.
  const fields = postingFields(first);
  const conflicting = jobs.some(
    (job) => !isDeepStrictEqual(postingFields(job), fields),
  );

  return conflicting ? [] : jobs;
}

export const workable: AtsProvider = {
  recognize(url) {
    if (!isHostedUrl(url) || url.hostname !== 'apply.workable.com') return null;

    const match = JOB_PATH.exec(url.pathname);
    return match
      ? {
          provider: 'workable',
          region: 'global',
          board: match[1],
          jobId: match[2],
        }
      : null;
  },

  endpoint: ({ board }) =>
    `https://apply.workable.com/api/v1/widget/accounts/${board}?details=true`,

  validateBoard: (value) => Array.isArray(record(value).jobs),

  boardSource: ({ board }) => ({
    url: `https://apply.workable.com/${board}`,
    identifier: board,
  }),

  parse(value, identity) {
    const jobs = matchingJobs(value, identity.jobId);
    const job = jobs[0];

    if (!job) return null;

    const title = string(job.title);
    const url = canonicalUrl(job.url) ?? canonicalUrl(job.shortlink);
    const html = string(job.description);
    if (!title || !url || !html) return null;

    const canonical = new URL(url);
    const canonicalIdentity = workable.recognize(canonical);
    const boardlessJob =
      canonical.hostname === 'apply.workable.com' &&
      canonical.pathname.replace(/\/$/, '') === `/j/${identity.jobId}`;
    if (
      !boardlessJob &&
      (!canonicalIdentity ||
        identityKey(canonicalIdentity) !== identityKey(identity))
    )
      return null;

    return posting(identity, {
      title,
      url,
      html,
      company: string(record(value).name),
      locations: strings(jobs.flatMap(jobLocations)),
      metadata: {
        department: string(job.department),
        function: string(job.function),
        employmentType: string(job.employment_type),
        telecommuting:
          typeof job.telecommuting === 'boolean'
            ? job.telecommuting
            : undefined,
        published_on: string(job.published_on),
        created_at: string(job.created_at),
        applyUrl: canonicalUrl(job.application_url),
      },
    });
  },
};
