import {
  array,
  BOARD_SEGMENT,
  canonicalUrl,
  escapeHtml,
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
  `^/(${BOARD_SEGMENT})/(${UUID_SEGMENT})(?:/apply)?/?$`,
);

function description(job: Record<string, unknown>): string | null {
  if (job.lists !== undefined && !Array.isArray(job.lists)) return null;

  const intro =
    string(job.description) ??
    [string(job.opening), string(job.descriptionBody)]
      .filter(Boolean)
      .join('\n');
  const sections: string[] = [intro];

  for (const value of array(job.lists)) {
    const list = record(value);
    const content = string(list.content);
    if (!content) return null;

    const heading = string(list.text);
    sections.push(
      `${heading ? `<h2>${escapeHtml(heading)}</h2>` : ''}<ul>${content}</ul>`,
    );
  }

  sections.push(string(job.additional) ?? '');
  return sections.join('\n');
}

export const lever: AtsProvider = {
  recognize(url) {
    if (
      !isHostedUrl(url) ||
      !['jobs.lever.co', 'jobs.eu.lever.co'].includes(url.hostname)
    )
      return null;

    const match = JOB_PATH.exec(url.pathname);
    return match
      ? {
          provider: 'lever',
          region: url.hostname === 'jobs.eu.lever.co' ? 'eu' : 'global',
          board: match[1],
          jobId: match[2],
        }
      : null;
  },

  endpoint: ({ region, board, jobId }) =>
    `https://api.${region === 'eu' ? 'eu.' : ''}lever.co` +
    `/v0/postings/${board}/${jobId}`,

  boardSource: ({ region, board }) => ({
    url: `https://jobs.${region === 'eu' ? 'eu.' : ''}lever.co/${board}`,
    identifier: `${region}:${board}`,
  }),

  parse(value, identity) {
    const job = record(value);
    if (job.id !== identity.jobId) return null;

    const title = string(job.text);
    const url = canonicalUrl(job.hostedUrl);
    const html = description(job);
    if (!title || !url || !html) return null;

    const canonicalIdentity = lever.recognize(new URL(url));
    if (
      !canonicalIdentity ||
      identityKey(canonicalIdentity) !== identityKey(identity)
    )
      return null;

    const categories = record(job.categories);
    return posting(identity, {
      title,
      url,
      html,
      locations: strings([
        categories.location,
        ...array(categories.allLocations),
        ...array(job.allLocations),
      ]),
      metadata: {
        department: string(categories.department),
        team: string(categories.team) ?? string(job.team),
        employmentType: string(categories.commitment),
        workplaceType: string(job.workplaceType),
        createdAtEpochMs:
          typeof job.createdAt === 'number' ? job.createdAt : undefined,
        applyUrl: canonicalUrl(job.applyUrl),
      },
    });
  },
};
