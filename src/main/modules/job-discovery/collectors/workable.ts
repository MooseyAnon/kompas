import {
  array,
  BOARD_SEGMENT,
  canonicalUrl,
  exactJob,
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

function location(value: unknown): string {
  const item = record(value);
  return strings([item.city, item.region ?? item.state, item.country]).join(
    ', ',
  );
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
    const job = exactJob(value, 'shortcode', identity.jobId);
    if (!job || job.hidden === true) return null;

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

    const locations = strings(array(job.locations).map(location));
    return posting(identity, {
      title,
      url,
      html,
      company: string(record(value).name),
      locations: locations.length ? locations : strings([location(job)]),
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
