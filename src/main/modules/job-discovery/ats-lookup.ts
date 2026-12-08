import type { PageReadResult } from '../../../shared/contracts';
import { WEB_LIMITS } from '../../../shared/contracts';
import { safeUrl } from './collectors/shared';
import { greenhouse } from './collectors/greenhouse';
import { lever } from './collectors/lever';
import { ashby } from './collectors/ashby';
import { workable } from './collectors/workable';
import {
  escapeHtml,
  type AtsIdentity,
  type AtsPosting,
  type AtsProvider,
} from './collectors/ats-shared';
import {
  ATS_MAX_RESPONSE_BYTES,
  AtsRetrievalError,
  createAtsTransport,
  type AtsRequestOptions,
  type AtsTransport,
} from './ats-transport';

const PROVIDERS = [greenhouse, lever, ashby, workable];
const MAX_CACHED_BYTES = 4 * ATS_MAX_RESPONSE_BYTES;

export interface AtsTarget {
  provider: AtsProvider;
  identity: AtsIdentity;
}

export function atsTarget(raw: string): AtsTarget | null {
  const url = safeUrl(raw);
  if (!url) return null;

  for (const provider of PROVIDERS) {
    const identity = provider.recognize(url);
    if (identity) return { provider, identity };
  }

  return null;
}

/** Identify our internal adaptation without accepting arbitrary null-status pages. */
export function isAtsCapture(page: PageReadResult): boolean {
  const target = atsTarget(page.requestedUrl);
  return (
    target !== null &&
    page.status === null &&
    page.browserId === 'none' &&
    page.providerId === `ats-${target.identity.provider}`
  );
}

/** One active run or explicit resolution invocation owns this bounded cache. */
export class AtsLookup {
  private readonly boards = new Map<string, { data: unknown; bytes: number }>();

  private bytes = 0;

  constructor(
    private readonly transport: AtsTransport = createAtsTransport(),
    private readonly now: () => number = Date.now,
  ) {}

  clear(): void {
    this.boards.clear();
    this.bytes = 0;
  }

  async lookup(
    target: AtsTarget,
    options: AtsRequestOptions,
  ): Promise<AtsPosting | null> {
    const { provider, identity } = target;
    const endpoint = provider.endpoint(identity);
    const cached = this.boards.get(endpoint);
    options.signal.throwIfAborted();
    if (this.now() >= options.deadline)
      throw new AtsRetrievalError('ATS_DEADLINE');

    const response = cached ?? (await this.transport(endpoint, options));
    options.signal.throwIfAborted();
    if (this.now() >= options.deadline)
      throw new AtsRetrievalError('ATS_DEADLINE');

    if (provider.validateBoard) {
      if (!provider.validateBoard(response.data)) {
        throw new AtsRetrievalError('ATS_INVALID_BOARD');
      }
      if (!cached) this.cache(endpoint, response);
    }

    return provider.parse(response.data, identity);
  }

  private cache(key: string, response: { data: unknown; bytes: number }): void {
    if (response.bytes > ATS_MAX_RESPONSE_BYTES) return;

    while (this.bytes + response.bytes > MAX_CACHED_BYTES) {
      const oldest = this.boards.entries().next().value;
      if (!oldest) break;

      this.boards.delete(oldest[0]);
      this.bytes -= oldest[1].bytes;
    }

    this.boards.set(key, response);
    this.bytes += response.bytes;
  }
}

/**
 * A passive ATS-derived document in the existing capture envelope. `null`
 * status and `none` browser deliberately make no browser-response claim.
 * Metadata is observed posting data, never the surrounding board payload.
 */
export function atsCapture(
  posting: AtsPosting,
  requestedUrl: string,
  endpoint: string,
): PageReadResult | null {
  const { applyUrl, ...observedMetadata } = posting.metadata;
  const details = {
    ...(posting.company ? { company: posting.company } : {}),
    locations: posting.locations,
    ...observedMetadata,
  };
  const metadata = JSON.stringify(details, null, 2);
  // Retrieval and application URLs are provenance, not company-name evidence.
  const provenance =
    `<meta name="ats-retrieved-from" content="${escapeHtml(endpoint)}">` +
    (typeof applyUrl === 'string'
      ? `<link rel="application" href="${escapeHtml(applyUrl)}">`
      : '');
  const html =
    provenance +
    `<main><h1>${escapeHtml(posting.title)}</h1>` +
    `<pre>${escapeHtml(metadata)}</pre>${posting.html}</main>`;
  // Keep the original JD prefix intact for closed-role/employer contradiction
  // checks. The title is already supplied through the document title field.
  const locations = posting.locations.map(
    (location) => `Location: ${location}`,
  );
  const text = [posting.text, ...locations, metadata].join('\n');

  if (
    Buffer.byteLength(html) > WEB_LIMITS.maxHtmlBytes ||
    text.length > WEB_LIMITS.maxTextChars
  )
    return null;

  return {
    requestedUrl,
    url: posting.url,
    title: posting.title,
    status: null,
    html,
    text,
    providerId: `ats-${posting.provider}`,
    browserId: 'none',
    truncated: { html: false, text: false },
  };
}
