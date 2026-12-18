import { z } from 'zod';
import { EmailError } from '../email.error';

const root = 'https://graph.microsoft.com/v1.0/me';
const maxUrlBytes = 8192;
const maxResponseBytes = 4 * 1024 * 1024;
const maxRequests = 100;

const collection = z.object({
  value: z.array(z.unknown()).max(2000),
  '@odata.nextLink': z.string().optional(),
  '@odata.count': z.int().nonnegative().optional(),
});

export function endpoint(path: string, select: string): URL {
  const url = new URL(`${root}/${path}`);
  url.searchParams.set('$select', select);

  return url;
}

export async function graphJson(
  response: Response,
  budget = maxResponseBytes,
): Promise<{ data: unknown; bytes: number }> {
  const reader = response.body?.getReader();
  if (!reader) throw new EmailError('PROVIDER_ERROR');

  const chunks: Uint8Array[] = [];
  let bytes = 0;

  while (true) {
    const { done, value } = await reader.read().catch(() => {
      throw new EmailError('CONNECTION_FAILED');
    });
    if (done) break;

    bytes += value.byteLength;
    if (bytes > budget) {
      await reader.cancel();
      throw new EmailError('PROVIDER_ERROR');
    }

    chunks.push(value);
  }

  const text = new TextDecoder('utf8', { fatal: true }).decode(
    Buffer.concat(chunks),
  );
  const data: unknown = JSON.parse(text);

  return { data, bytes };
}

// Keep the original string for fetch. Compare the raw route before URL can
// normalise dot segments, backslashes or credentials away.
function matchesRoute(first: URL, link: string): boolean {
  // Inspect the raw path before URL can normalize away dot segments. Split
  // before decoding so an encoded slash inside an opaque ID stays in that ID.
  const route = /^https:\/\/graph\.microsoft\.com(?::443)?\/([^?]*)/i.exec(
    link,
  );
  if (!route) return false;

  let parts: string[];
  try {
    parts = route[1].replace(/\/$/, '').split('/').map(decodeURIComponent);
  } catch {
    return false;
  }

  const [version, scope, resource, id, collection] = first.pathname
    .slice(1)
    .split('/');
  if (parts[0] !== version || parts[1]?.toLowerCase() !== scope) return false;

  // Graph can spell an OData key as either /mailFolders/id or /mailFolders('id').
  const keyed = /^(mailFolders|messages)\('([^']+)'\)$/i.exec(parts[2] ?? '');
  if (keyed) parts.splice(2, 1, keyed[1], keyed[2]);

  return (
    parts.length === (id === undefined ? 3 : 5) &&
    parts[2].toLowerCase() === resource.toLowerCase() &&
    parts[4]?.toLowerCase() === collection?.toLowerCase() &&
    (id === undefined || parts[3] === decodeURIComponent(id))
  );
}

function validateLink(first: URL, link: string): void {
  const invalid = new EmailError('PROVIDER_ERROR');

  if (
    Buffer.byteLength(link) > maxUrlBytes ||
    /[\s#\\]|%(?![\da-f]{2})/i.test(link) ||
    !matchesRoute(first, link)
  ) {
    throw invalid;
  }

  const params = new URL(link).searchParams;
  for (const [key, value] of first.searchParams) {
    if (params.get(key) !== value) throw invalid;
  }

  let paging = false;
  for (const [key, value] of params) {
    if (params.getAll(key).length !== 1) throw invalid;
    if (first.searchParams.has(key)) continue;
    if (paging || !value || !/^\$(skip|skiptoken)$/i.test(key)) {
      throw invalid;
    }
    paging = true;
  }

  if (!paging) throw invalid;
}

function httpError(response: Response, path: string): EmailError {
  switch (response.status) {
    case 400:
    case 501:
      return new EmailError('UNSUPPORTED_OPERATION');
    case 401:
      return new EmailError('AUTHENTICATION_FAILED');
    case 403:
      return new EmailError('PERMISSION_DENIED');
    case 404:
      return new EmailError(
        path.startsWith('/v1.0/me/messages/')
          ? 'MESSAGE_NOT_FOUND'
          : 'FOLDER_NOT_FOUND',
      );
    case 429: {
      const delay = response.headers.get('retry-after') ?? '';
      return new EmailError('RATE_LIMITED', {
        retryAfterMs: /^\d+$/.test(delay) ? Number(delay) * 1000 : undefined,
      });
    }
    default:
      return new EmailError(
        response.status >= 500 ? 'CONNECTION_FAILED' : 'PROVIDER_ERROR',
      );
  }
}

/** One operation, one aggregate budget and at most one silent refresh. */
export class Graph {
  private remaining = maxResponseBytes;
  private requests = 0;
  private refreshed = false;
  private token?: string;

  constructor(
    private readonly transport: typeof fetch,
    private readonly signal: AbortSignal,
    private readonly check: () => void,
    private readonly acquire: (force: boolean) => Promise<string>,
  ) {}

  async get(first: URL, link?: string): Promise<unknown> {
    const url = link ?? first.href;
    if (
      !first.href.startsWith(`${root}/`) ||
      Buffer.byteLength(url) > maxUrlBytes
    ) {
      throw new EmailError('UNSUPPORTED_OPERATION');
    }
    if (link !== undefined) validateLink(first, link);

    // Text search can ignore ImmutableId. Request default REST IDs consistently
    // and translate the whole page before exposing references.
    const read = /^\/v1\.0\/me\/messages\/[^/]+$/.test(first.pathname);
    const headers: Record<string, string> = {};
    if (!first.searchParams.has('$search')) {
      headers.Prefer =
        'IdType="ImmutableId"' +
        (read ? ', outlook.body-content-type="text"' : '');
    }
    return this.request(url, { method: 'GET', headers });
  }

  translateExchangeIds(inputIds: string[]): Promise<unknown> {
    return this.request(`${root}/translateExchangeIds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        inputIds,
        sourceIdType: 'restId',
        targetIdType: 'restImmutableEntryId',
      }),
    });
  }

  private async request(url: string, init: RequestInit): Promise<unknown> {
    this.check();
    if (++this.requests > maxRequests) {
      throw new EmailError('UNSUPPORTED_OPERATION');
    }

    this.token ??= await this.acquire(false);
    this.check();

    const response = await this.transport(url, {
      ...init,
      redirect: 'error',
      signal: this.signal,
      headers: {
        ...init.headers,
        Authorization: `Bearer ${this.token}`,
      },
    }).catch(() => {
      throw new EmailError('CONNECTION_FAILED');
    });

    if (response.redirected || response.status !== 200) {
      await response.body?.cancel();
      this.check();
      if (response.redirected) throw new EmailError('PROVIDER_ERROR');

      if (response.status === 401 && !this.refreshed) {
        this.refreshed = true;
        this.token = await this.acquire(true);
        return this.request(url, init);
      }

      throw httpError(response, new URL(url).pathname);
    }

    const { data, bytes } = await graphJson(response, this.remaining);
    this.remaining -= bytes;
    this.check();

    return data;
  }

  async page(
    first: URL,
    link?: string,
  ): Promise<{ rows: unknown[]; next?: string; count?: number }> {
    const result = collection.parse(await this.get(first, link));
    const next = result['@odata.nextLink'];
    if (next !== undefined) {
      validateLink(first, next);
      if (next === link) throw new EmailError('PROVIDER_ERROR');
    }

    return { rows: result.value, next, count: result['@odata.count'] };
  }

  async *rows(first: URL): AsyncGenerator<unknown, void, unknown> {
    let link: string | undefined;
    do {
      const page = await this.page(first, link);
      yield* page.rows;
      link = page.next;
    } while (link);
  }
}
