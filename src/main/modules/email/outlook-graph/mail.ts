import { createHmac } from 'node:crypto';
import { parseFragment } from 'parse5';
import { z } from 'zod';
import {
  emailIdentifierSchema,
  emailTimestampSchema,
  type EmailFolder,
  type EmailMessage,
  type EmailSummary,
} from '../../../../shared/contracts/email';
import { EmailError } from '../email.error';
import { endpoint, type Graph } from './graph';

const id = z
  .string()
  .max(1536)
  .regex(/^[\w+-][\w+/=-]*$/);

const identity = z.object({ id });

const folder = identity.extend({
  displayName: z.string(),
  parentFolderId: id,
  childFolderCount: z.int().nonnegative(),
  isHidden: z.boolean().optional(),
  '@odata.type': z.string().optional(),
});

const roles = {
  inbox: 'inbox',
  sentitems: 'sent',
  drafts: 'drafts',
  archive: 'archive',
  deleteditems: 'trash',
  junkemail: 'spam',
} as const;

const recipient = z
  .object({
    emailAddress: z.object({
      address: emailIdentifierSchema,
      name: z.string().nullish(),
    }),
  })
  .transform(({ emailAddress }) => ({
    address: emailAddress.address,
    displayName: emailAddress.name ?? undefined,
  }));

const recipients = z.array(recipient).default([]);

const summary = identity.extend({
  parentFolderId: id,
  subject: z.string(),
  from: recipient.nullish(),
  toRecipients: recipients,
  receivedDateTime: emailTimestampSchema,
  sentDateTime: emailTimestampSchema.nullish(),
  isRead: z.boolean(),
  hasAttachments: z.boolean().optional(),
  internetMessageId: z.string().nullish(),
  conversationId: z.string().nullish(),
});

const message = summary.extend({
  ccRecipients: recipients,
  bccRecipients: recipients,
  replyTo: recipients,
  body: z.object({
    contentType: z.enum(['text', 'html']),
    content: z.string(),
  }),
});

const attachment = identity.extend({
  name: z.string(),
  contentType: z.string().nullish(),
  size: z.int().nonnegative().nullish(),
  isInline: z.boolean().optional(),
  contentBytes: z.never().optional(),
  item: z.never().optional(),
  contentLocation: z.never().optional(),
  '@microsoft.graph.downloadUrl': z.never().optional(),
  sourceUrl: z.never().optional(),
});

export const summaryFields = Object.keys(summary.shape).join(',');

export function parseSummary(raw: unknown, expectedFolder?: string) {
  const row = summary.parse(raw);
  if (expectedFolder && row.parentFolderId !== expectedFolder) {
    throw new EmailError('UNSUPPORTED_OPERATION');
  }
  return row;
}

const translations = z.object({
  value: z.array(
    z.object({
      sourceId: id,
      targetId: id,
      errorDetails: z.null().optional(),
    }),
  ),
});

export async function normalizeSearchIds(
  graph: Graph,
  rows: z.infer<typeof summary>[],
): Promise<void> {
  const sources = new Set(rows.map((row) => row.id));
  if (!sources.size) return;

  const result = translations.safeParse(
    await graph.translateExchangeIds([...sources]),
  );
  if (!result.success || result.data.value.length !== sources.size) {
    throw new EmailError('PROVIDER_ERROR');
  }

  // Graph returns source/target pairs, not a positional mapping.
  const mapped = new Map<string, string>();
  const targets = new Set<string>();
  for (const { sourceId, targetId } of result.data.value) {
    if (!sources.delete(sourceId) || targets.has(targetId)) {
      throw new EmailError('PROVIDER_ERROR');
    }
    mapped.set(sourceId, targetId);
    targets.add(targetId);
  }
  for (const row of rows) row.id = mapped.get(row.id)!;
}

// Stable across reopen, distinct across accounts and resource kinds. This is
// an opaque reference, not an authorization boundary: Graph still uses /me.
export class References {
  constructor(
    readonly accountId: string,
    private readonly accountKey: string,
  ) {}

  encode(
    kind: 'folder' | 'message' | 'attachment' | 'virtual',
    value: string,
  ): string {
    const tag = createHmac('sha256', this.accountKey)
      .update(JSON.stringify([this.accountId, kind, value]))
      .digest('base64url');
    return `${tag}.${Buffer.from(value).toString('base64url')}`;
  }

  decode(kind: 'folder' | 'message', ref: string): string {
    if (ref.length <= 2100) {
      const value = Buffer.from(ref.slice(44), 'base64url').toString();

      if (id.safeParse(value).success && ref === this.encode(kind, value))
        return value;
    }

    throw new EmailError(
      kind === 'folder' ? 'FOLDER_NOT_FOUND' : 'MESSAGE_NOT_FOUND',
    );
  }

  summary(row: z.infer<typeof summary>): EmailSummary {
    return {
      id: this.encode('message', row.id),
      accountId: this.accountId,
      folderIds: [this.encode('folder', row.parentFolderId)],
      subject: row.subject,
      from: row.from ?? undefined,
      to: row.toRecipients,
      receivedAt: row.receivedDateTime,
      sentAt: row.sentDateTime ?? undefined,
      isRead: row.isRead,
      hasAttachments: row.hasAttachments,
      internetMessageId: row.internetMessageId ?? undefined,
      threadId: row.conversationId ?? undefined,
    };
  }
}

export async function folderIdentity(
  graph: Graph,
  name: keyof typeof roles,
): Promise<string> {
  return identity.parse(await graph.get(endpoint(`mailFolders/${name}`, 'id')))
    .id;
}

export async function folders(
  graph: Graph,
  refs: References,
): Promise<EmailFolder[]> {
  const known = new Map<string, EmailFolder['role']>();
  for (const name of Object.keys(roles) as (keyof typeof roles)[]) {
    try {
      known.set(await folderIdentity(graph, name), roles[name]);
    } catch (error) {
      if (!(error instanceof EmailError && error.code === 'FOLDER_NOT_FOUND')) {
        throw error;
      }
    }
  }

  const result = new Map<string, EmailFolder>();
  const parents: (string | undefined)[] = [undefined];
  for (const parent of parents) {
    const path = parent
      ? `mailFolders/${encodeURIComponent(parent)}/childFolders`
      : 'mailFolders';
    const url = endpoint(
      path,
      'id,displayName,parentFolderId,childFolderCount,isHidden',
    );

    for await (const raw of graph.rows(url)) {
      const row = folder.parse(raw);
      if (row.isHidden) continue;

      if (result.has(row.id) || (parent && row.parentFolderId !== parent)) {
        throw new EmailError('PROVIDER_ERROR');
      }

      if (result.size >= 2000) throw new EmailError('UNSUPPORTED_OPERATION');

      const virtual = row['@odata.type']?.endsWith('.mailSearchFolder');
      result.set(row.id, {
        id: refs.encode(virtual ? 'virtual' : 'folder', row.id),
        name: row.displayName,
        parentId: parent ? result.get(parent)?.id : undefined,
        selectable: !virtual,
        role: known.get(row.id),
      });
      if (row.childFolderCount) parents.push(row.id);
    }
  }

  return [...result.values()];
}

function htmlText(html: string): string {
  const stack = [...parseFragment(html).childNodes].reverse();
  const parts: string[] = [];

  while (stack.length) {
    const node = stack.pop()!;
    if ('value' in node) parts.push(node.value);

    if (
      !('childNodes' in node) ||
      ['script', 'style', 'template', 'noscript'].includes(node.nodeName)
    ) {
      continue;
    }

    if (['p', 'div', 'li', 'tr', 'br'].includes(node.nodeName))
      parts.push('\n');

    for (let i = node.childNodes.length - 1; i >= 0; i--)
      stack.push(node.childNodes[i]);
  }

  return parts.join('').trim();
}

export async function readMessage(
  graph: Graph,
  refs: References,
  ref: string,
): Promise<EmailMessage> {
  const key = refs.decode('message', ref);
  const path = `messages/${encodeURIComponent(key)}`;
  const raw = await graph.get(
    endpoint(path, Object.keys(message.shape).join(',')),
  );
  const row = message.parse(raw);
  if (row.id !== key) throw new EmailError('PROVIDER_ERROR');

  // Even a message with hasAttachments=false can have inline attachments.
  const attachments: EmailMessage['attachments'] = [];
  const url = endpoint(
    `${path}/attachments`,
    'id,name,contentType,size,isInline',
  );
  for await (const data of graph.rows(url)) {
    if (attachments.length >= 500) {
      throw new EmailError('UNSUPPORTED_OPERATION');
    }

    const file = attachment.parse(data);
    attachments.push({
      id: refs.encode('attachment', file.id),
      filename: file.name,
      mimeType: file.contentType ?? undefined,
      sizeBytes: file.size ?? undefined,
    });
  }

  return {
    ...refs.summary(row),
    cc: row.ccRecipients,
    bcc: row.bccRecipients,
    replyTo: row.replyTo,
    attachments,
    bodyText:
      row.body.contentType === 'html'
        ? htmlText(row.body.content)
        : row.body.content,
  };
}
