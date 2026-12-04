import { WEB_LIMITS } from '../../../shared/contracts';
import { classifyReadUrl, type HostLookup } from '../web/url-safety';

export const ATS_MAX_RESPONSE_BYTES = WEB_LIMITS.maxHtmlBytes;
const ATS_TIMEOUT_MS = 10_000;
const API_HOSTS = new Set([
  'boards-api.greenhouse.io',
  'api.lever.co',
  'api.eu.lever.co',
  'api.ashbyhq.com',
  'apply.workable.com',
]);

export interface AtsRequestOptions {
  signal: AbortSignal;
  deadline: number;
}

export interface AtsResponse {
  data: unknown;
  bytes: number;
}

export type AtsTransport = (
  endpoint: string,
  options: AtsRequestOptions,
) => Promise<AtsResponse>;

export class AtsRetrievalError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** No redirects, retries or unbounded JSON buffering. DNS uses Web's guard. */
export function createAtsTransport(
  fetcher: typeof fetch = fetch,
  lookup?: HostLookup,
  now: () => number = Date.now,
): AtsTransport {
  return async (endpoint, options) => {
    const url = new URL(endpoint);
    if (
      url.protocol !== 'https:' ||
      !API_HOSTS.has(url.hostname) ||
      url.username ||
      url.password ||
      url.port
    )
      throw new AtsRetrievalError('ATS_UNSAFE_URL');

    const remaining = Math.min(ATS_TIMEOUT_MS, options.deadline - now());
    if (remaining <= 0) throw new AtsRetrievalError('ATS_DEADLINE');

    const controller = new AbortController();
    const signal = AbortSignal.any([options.signal, controller.signal]);
    const timer = setTimeout(() => controller.abort(), remaining);
    const aborted = new Promise<never>((_, reject) => {
      signal.addEventListener(
        'abort',
        () => {
          reject(
            new AtsRetrievalError(
              options.signal.aborted ? 'ATS_CANCELLED' : 'ATS_TIMEOUT',
            ),
          );
        },
        { once: true },
      );
    });

    try {
      signal.throwIfAborted();
      return await Promise.race([
        retrieve(endpoint, signal, fetcher, lookup),
        aborted,
      ]);
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  };
}

async function retrieve(
  endpoint: string,
  signal: AbortSignal,
  fetcher: typeof fetch,
  lookup?: HostLookup,
): Promise<AtsResponse> {
  const safety = await classifyReadUrl(endpoint, { lookup });
  signal.throwIfAborted();
  if (!safety.ok) throw new AtsRetrievalError('ATS_UNSAFE_URL');

  const response = await fetcher(endpoint, {
    signal,
    redirect: 'error',
    headers: { Accept: 'application/json' },
  });
  if (response.redirected) {
    await response.body?.cancel();
    throw new AtsRetrievalError('ATS_REDIRECT_BLOCKED');
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new AtsRetrievalError(`ATS_HTTP_${response.status}`);
  }

  const declaredBytes = Number(response.headers.get('content-length'));
  if (declaredBytes > ATS_MAX_RESPONSE_BYTES) {
    await response.body?.cancel();
    throw new AtsRetrievalError('ATS_RESPONSE_TOO_LARGE');
  }
  if (!response.body) throw new AtsRetrievalError('ATS_EMPTY_RESPONSE');

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;

  try {
    while (true) {
      signal.throwIfAborted();
      const part = await reader.read();
      if (part.done) break;

      bytes += part.value.byteLength;
      if (bytes > ATS_MAX_RESPONSE_BYTES) {
        throw new AtsRetrievalError('ATS_RESPONSE_TOO_LARGE');
      }
      chunks.push(part.value);
    }

    signal.throwIfAborted();
    return { data: JSON.parse(Buffer.concat(chunks).toString('utf8')), bytes };
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
}
