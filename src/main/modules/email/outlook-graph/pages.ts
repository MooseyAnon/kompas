import { randomUUID } from 'node:crypto';
import type {
  EmailPage,
  EmailSearchQuery,
} from '../../../../shared/contracts/email';
import { EmailError } from '../email.error';
import { endpoint, type Graph } from './graph';
import {
  folderIdentity,
  normalizeSearchIds,
  parseSummary,
  type References,
  summaryFields,
} from './mail';

const searchCeiling = 1000;
const retentionMs = 5 * 60_000;
const maxCursors = 256;

interface Cursor {
  accountId: string;
  binding: string;
  link: string;
  expires: number;
  seen: number;
  total?: number;
  folder?: string;
}

function searchExpression(query: EmailSearchQuery): string | undefined {
  const terms: string[] = [];
  for (const field of ['from', 'to', 'subject', 'body', 'query'] as const) {
    const text = query[field];
    if (text === undefined) continue;

    // Only emit simple KQL atoms or quoted phrases. Reject syntax rather
    // than attempting to pass arbitrary expressions through two parsers.
    if (
      text.length > 512 ||
      !/^[\p{L}\p{N}_][\p{L}\p{N}\p{M}_@.+ -]*$/u.test(text) ||
      /(?:^| )(?:and|or|not|near|onear|xrank)(?: |$)/i.test(text) ||
      text.includes('..')
    ) {
      throw new EmailError('UNSUPPORTED_OPERATION');
    }
    const value = text.includes(' ') ? `\\"${text}\\"` : text;
    terms.push(field === 'query' ? value : `${field}:${value}`);
  }

  return terms.length ? `"${terms.join(' AND ')}"` : undefined;
}

function messageUrl(
  folder: string,
  query: EmailSearchQuery,
  expression?: string,
): URL {
  const url = endpoint(
    `mailFolders/${encodeURIComponent(folder)}/messages`,
    summaryFields,
  );
  url.searchParams.set('$top', String(query.limit));
  if (expression) {
    url.searchParams.set('$search', expression);
  } else {
    const bounds: string[] = [];
    if (query.receivedAfter)
      bounds.push(`receivedDateTime ge ${query.receivedAfter}`);
    if (query.receivedBefore)
      bounds.push(`receivedDateTime lt ${query.receivedBefore}`);
    if (bounds.length) url.searchParams.set('$filter', bounds.join(' and '));
  }

  return url;
}

function cursorBinding(
  operation: 'list' | 'search',
  query: EmailSearchQuery,
): string {
  return JSON.stringify([
    operation,
    query.accountId,
    query.folderId,
    query.limit,
    query.receivedAfter,
    query.receivedBefore,
    query.from,
    query.to,
    query.subject,
    query.body,
    query.query,
  ]);
}

export class Pages {
  private readonly cursors = new Map<string, Cursor>();

  clear(accountId?: string): void {
    for (const [key, value] of this.cursors) {
      if (!accountId || value.accountId === accountId) this.cursors.delete(key);
    }
  }

  async fetch(
    graph: Graph,
    refs: References,
    operation: 'list' | 'search',
    query: EmailSearchQuery,
  ): Promise<EmailPage> {
    const { cursor, accountId } = query;
    if (accountId !== refs.accountId) throw new EmailError('ACCOUNT_NOT_FOUND');

    const binding = cursorBinding(operation, query);

    for (const [key, value] of this.cursors) {
      if (value.expires <= Date.now()) this.cursors.delete(key);
    }

    const prior = cursor ? this.cursors.get(cursor) : undefined;
    if (cursor && prior?.binding !== binding) {
      throw new EmailError('INVALID_CURSOR');
    }

    const expression = searchExpression(query);
    let folder = prior?.folder;

    if (query.folderId) folder = refs.decode('folder', query.folderId);

    // Verify even implicit inbox scope against returned search hits.
    if (expression && !folder) folder = await folderIdentity(graph, 'inbox');

    const url = messageUrl(
      query.folderId ? folder! : 'inbox',
      query,
      expression,
    );
    const { rows, next, count } = await graph.page(url, prior?.link);
    const seen = (prior?.seen ?? 0) + rows.length;
    const total = Math.max(count ?? 0, prior?.total ?? 0);

    if (
      rows.length > query.limit ||
      (expression && seen >= searchCeiling) ||
      (!next && seen < total)
    ) {
      throw new EmailError('UNSUPPORTED_OPERATION');
    }

    const summaries = rows
      .map((row) => parseSummary(row, folder))
      .filter(
        ({ receivedDateTime }) =>
          (!query.receivedAfter || receivedDateTime >= query.receivedAfter) &&
          (!query.receivedBefore || receivedDateTime < query.receivedBefore),
      );

    if (expression) await normalizeSearchIds(graph, summaries);
    const items = summaries.map((row) => refs.summary(row));

    if (!next) return { items, nextCursor: null };

    // Keep the input cursor retryable even on late cancellation.
    const nextCursor = randomUUID();
    if (this.cursors.size >= maxCursors)
      this.cursors.delete(this.cursors.keys().next().value!);
    this.cursors.set(nextCursor, {
      accountId,
      binding,
      link: next,
      seen,
      total,
      folder,
      expires: Date.now() + retentionMs,
    });

    return { items, nextCursor };
  }
}
