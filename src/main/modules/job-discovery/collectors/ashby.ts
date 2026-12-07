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
  UUID_SEGMENT,
  type AtsProvider,
} from './ats-shared';

const JOB_PATH = new RegExp(
  `^/(${BOARD_SEGMENT})/(${UUID_SEGMENT})(?:/application)?/?$`,
);

function address(value: unknown): string | undefined {
  const postal = record(record(value).postalAddress);
  return (
    strings([
      postal.addressLocality,
      postal.addressRegion,
      postal.addressCountry,
    ]).join(', ') || undefined
  );
}

function compensation(value: unknown): Record<string, unknown> | undefined {
  const observed = record(value);
  if (!Object.keys(observed).length) return undefined;

  const component = (value: unknown) => {
    const item = record(value);
    return {
      summary: string(item.summary),
      type: string(item.compensationType),
      currency: string(item.currencyCode),
      interval: string(item.interval),
      min: typeof item.minValue === 'number' ? item.minValue : undefined,
      max: typeof item.maxValue === 'number' ? item.maxValue : undefined,
    };
  };

  return {
    summary: string(observed.compensationTierSummary),
    salarySummary: string(observed.scrapeableCompensationSalarySummary),
    components: array(observed.summaryComponents).map(component),
    tiers: array(observed.compensationTiers).map((value) => {
      const tier = record(value);
      return {
        summary: string(tier.tierSummary),
        title: string(tier.title),
        additionalInformation: string(tier.additionalInformation),
        components: array(tier.components).map(component),
      };
    }),
  };
}

export const ashby: AtsProvider = {
  recognize(url) {
    if (!isHostedUrl(url) || url.hostname !== 'jobs.ashbyhq.com') return null;

    const match = JOB_PATH.exec(url.pathname);
    return match
      ? {
          provider: 'ashby',
          region: 'global',
          board: match[1],
          jobId: match[2],
        }
      : null;
  },

  endpoint: ({ board }) =>
    `https://api.ashbyhq.com/posting-api/job-board/${board}` +
    '?includeCompensation=true',

  validateBoard: (value) => Array.isArray(record(value).jobs),

  boardSource: ({ board }) => ({
    url: `https://jobs.ashbyhq.com/${board}`,
    identifier: board,
  }),

  parse(value, identity) {
    const job = exactJob(value, 'id', identity.jobId);
    if (!job || job.isListed === false) return null;

    const title = string(job.title);
    const url = canonicalUrl(job.jobUrl);
    const html = string(job.descriptionHtml);
    if (!title || !url || !html) return null;

    const canonicalIdentity = ashby.recognize(new URL(url));
    if (
      !canonicalIdentity ||
      identityKey(canonicalIdentity) !== identityKey(identity)
    )
      return null;

    return posting(identity, {
      title,
      url,
      html,
      text: string(job.descriptionPlain),
      locations: strings([
        job.location,
        address(job.address),
        ...array(job.secondaryLocations).flatMap((value) => {
          const location = record(value);
          return [location.location, address(location.address)];
        }),
      ]),
      metadata: {
        department: string(job.department),
        team: string(job.team),
        employmentType: string(job.employmentType),
        workplaceType:
          string(job.workplaceType) ??
          (job.isRemote === true ? 'Remote' : undefined),
        publishedAt: string(job.publishedAt),
        applyUrl: canonicalUrl(job.applyUrl),
        compensation:
          job.shouldDisplayCompensationOnJobPostings === true
            ? compensation(job.compensation)
            : undefined,
      },
    });
  },
};
