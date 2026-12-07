import { WEB_LIMITS } from '../../../../shared/contracts';
import { classifyExternalUrl } from '../../web/url-safety';
import { readableJobHtml } from '../job-content';
import { providerOf, safeUrl } from './shared';

export interface AtsIdentity {
  provider: 'greenhouse' | 'lever' | 'ashby' | 'workable';
  region: 'global' | 'eu';
  board: string;
  jobId: string;
}

export interface AtsPosting extends AtsIdentity {
  title: string;
  url: string;
  html: string;
  text: string;
  company?: string;
  locations: string[];
  /** Observed fields only. Labels preserve date and compensation semantics. */
  metadata: Record<string, unknown>;
}

export interface AtsProvider {
  recognize(url: URL): AtsIdentity | null;
  endpoint(identity: AtsIdentity): string;
  /** Navigable board identity, independent of a posting or retrieval cache. */
  boardSource(identity: AtsIdentity): {
    url: string;
    identifier: string;
  } | null;
  validateBoard?: (value: unknown) => boolean;
  parse(value: unknown, identity: AtsIdentity): AtsPosting | null;
}

export const BOARD_SEGMENT = '[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}';
export const UUID_SEGMENT =
  '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-' +
  '[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';

export function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function string(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function strings(values: unknown[]): string[] {
  return [...new Set(values.map(string).filter((item) => item !== undefined))];
}

export function names(value: unknown): string[] {
  return strings(array(value).map((item) => record(item).name));
}

export function isHostedUrl(url: URL): boolean {
  return (
    url.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    !url.port &&
    classifyExternalUrl(url.toString()).ok
  );
}

export function canonicalUrl(value: unknown): string | undefined {
  const url = typeof value === 'string' ? safeUrl(value) : null;
  if (!url || !isHostedUrl(url) || providerOf(url)) return undefined;
  if (
    /^(?:boards-api\.greenhouse\.io|api\.(?:eu\.)?lever\.co|api\.ashbyhq\.com)$/.test(
      url.hostname,
    )
  )
    return undefined;
  if (url.hostname === 'apply.workable.com' && url.pathname.startsWith('/api/'))
    return undefined;

  return url.toString();
}

export function identityKey(identity: AtsIdentity): string {
  return [
    identity.provider,
    identity.region,
    identity.board,
    identity.jobId,
  ].join(':');
}

/** Duplicate IDs remain ambiguous even if one of the records is malformed. */
export function exactJob(
  value: unknown,
  field: string,
  jobId: string,
): Record<string, unknown> | null {
  const matches = array(record(value).jobs).filter(
    (item) => record(item)[field] === jobId,
  );

  return matches.length === 1 ? record(matches[0]) : null;
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Reject incomplete content rather than silently truncating a posting. */
export function posting(
  identity: AtsIdentity,
  fields: Omit<AtsPosting, keyof AtsIdentity | 'text'> & { text?: string },
): AtsPosting | null {
  const htmlText = readableJobHtml(fields.html);
  const text = fields.text ?? htmlText;
  if (
    !fields.title ||
    fields.title.length > WEB_LIMITS.maxPageTitleChars ||
    !fields.html.trim() ||
    !htmlText.trim() ||
    !text.trim() ||
    Buffer.byteLength(fields.html) > WEB_LIMITS.maxHtmlBytes ||
    text.length > WEB_LIMITS.maxTextChars
  )
    return null;

  return { ...identity, ...fields, text };
}
