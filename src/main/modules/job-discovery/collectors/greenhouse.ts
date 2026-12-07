import { decodeHtmlEntities } from '../job-content';
import {
  BOARD_SEGMENT,
  canonicalUrl,
  identityKey,
  isHostedUrl,
  names,
  posting,
  record,
  string,
  type AtsProvider,
} from './ats-shared';

const JOB_PATH = new RegExp(`^/(${BOARD_SEGMENT})/jobs/(\\d{1,16})/?$`);

function publicId(value: unknown): string | null {
  if (
    typeof value !== 'number' &&
    !(typeof value === 'string' && /^\d{1,16}$/.test(value))
  )
    return null;

  const numeric = Number(value);
  return Number.isSafeInteger(numeric) && numeric > 0 ? String(numeric) : null;
}

export const greenhouse: AtsProvider = {
  recognize(url) {
    if (
      !isHostedUrl(url) ||
      !['boards.greenhouse.io', 'job-boards.greenhouse.io'].includes(
        url.hostname,
      )
    )
      return null;

    const match = JOB_PATH.exec(url.pathname);
    const jobId = match && publicId(match[2]);
    return match && jobId
      ? { provider: 'greenhouse', region: 'global', board: match[1], jobId }
      : null;
  },

  endpoint: ({ board, jobId }) =>
    `https://boards-api.greenhouse.io/v1/boards/${board}/jobs/${jobId}`,

  boardSource: ({ board }) => ({
    url: `https://boards.greenhouse.io/${board}`,
    identifier: board,
  }),

  parse(value, identity) {
    const job = record(value);
    if (publicId(job.id) !== identity.jobId) return null;

    const title = string(job.title);
    const url = canonicalUrl(job.absolute_url);
    const content = string(job.content);
    if (!title || !url || !content) return null;

    const canonical = new URL(url);
    if (canonical.hostname.endsWith('.greenhouse.io')) {
      const canonicalIdentity = greenhouse.recognize(canonical);
      if (
        !canonicalIdentity ||
        identityKey(canonicalIdentity) !== identityKey(identity)
      )
        return null;
    }

    // Public IDs, not internal_job_id or requisition_id, identify this posting.
    return posting(identity, {
      title,
      url,
      html: decodeHtmlEntities(content),
      company: string(job.company_name),
      locations: names([job.location]),
      metadata: {
        departments: names(job.departments),
        first_published: string(job.first_published),
        updated_at: string(job.updated_at),
      },
    });
  },
};
