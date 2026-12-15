import { z } from 'zod';
import type {
  EmailAccountStatus,
  EmailFolder,
  EmailListQuery,
  EmailMessage,
  EmailPage,
  EmailSearchQuery,
  EmailSummary,
} from '../../../src/shared/contracts/email';
import type {
  EmailAccountContext,
  EmailConnection,
  EmailConnector,
  EmailOperationContext,
} from '../../../src/main/modules/email/connector';
import { EmailError } from '../../../src/main/modules/email/email.error';

const setupSchema = z.object({ identity: z.string().min(1) }).strict();
const CHECKED_AT = '2026-01-10T00:00:00.000Z';

interface Mailbox {
  identity: string;
  status: EmailAccountStatus;
  messages: EmailMessage[];
}

/** Synthetic, offline fixture data only. No production selection imports this. */
export class FakeEmailConnector implements EmailConnector {
  readonly mailboxes = new Map<string, Mailbox>();
  readonly folders: EmailFolder[] = [
    { id: 'root', name: 'Root', selectable: false },
    { id: 'primary', name: 'Inbox', role: 'inbox', selectable: true },
    { id: 'archive', name: 'Archive', role: 'archive', selectable: true },
    { id: 'nested', name: 'Nested', parentId: 'archive', selectable: true },
  ];
  readonly calls = {
    connect: 0,
    rollback: 0,
    disconnect: 0,
    status: 0,
    test: 0,
    dispose: 0,
  };
  readonly cursors = new Map<string, { binding: string; offset: number }>();
  private sequence = 0;

  constructor(
    readonly id: string,
    private readonly supportsBody = true,
  ) {}

  async connect(
    account: EmailAccountContext,
    input: unknown,
    ctx: EmailOperationContext,
  ): Promise<EmailConnection> {
    this.check(ctx);
    this.calls.connect++;
    const parsed = setupSchema.safeParse(input);
    if (!parsed.success) throw new EmailError('AUTHENTICATION_FAILED');
    const identity = parsed.data.identity;
    const status: EmailAccountStatus = { state: 'connected' };
    this.mailboxes.set(account.accountId, {
      identity,
      status,
      messages: seedMessages(account.accountId),
    });
    return {
      accountKey: identity,
      emailAddress: `${identity}@example.test`,
      displayName: 'Synthetic mailbox',
      status,
    };
  }

  async abortConnect(account: EmailAccountContext, ctx: EmailOperationContext) {
    this.check(ctx);
    this.calls.rollback++;
    this.mailboxes.delete(account.accountId);
  }

  async disconnect(account: EmailAccountContext, ctx: EmailOperationContext) {
    this.check(ctx);
    this.calls.disconnect++;
    this.mailboxes.delete(account.accountId);
  }

  async status(account: EmailAccountContext, ctx: EmailOperationContext) {
    this.check(ctx);
    this.calls.status++;
    return structuredClone(this.mailbox(account).status);
  }

  async testConnection(
    account: EmailAccountContext,
    ctx: EmailOperationContext,
  ) {
    this.check(ctx);
    this.calls.test++;
    const mailbox = this.mailbox(account);
    mailbox.status = { state: 'connected', lastCheckedAt: CHECKED_AT };
    return structuredClone(mailbox.status);
  }

  async list(
    account: EmailAccountContext,
    query: EmailListQuery,
    ctx: EmailOperationContext,
  ): Promise<EmailPage> {
    this.check(ctx);
    return this.page('list', account, query);
  }

  async search(
    account: EmailAccountContext,
    query: EmailSearchQuery,
    ctx: EmailOperationContext,
  ): Promise<EmailPage> {
    this.check(ctx);
    if (query.body && !this.supportsBody) {
      throw new EmailError('UNSUPPORTED_OPERATION');
    }
    return this.page('search', account, query);
  }

  async listFolders(account: EmailAccountContext, ctx: EmailOperationContext) {
    this.check(ctx);
    this.mailbox(account);
    return structuredClone(this.folders);
  }

  async read(
    account: EmailAccountContext,
    messageId: string,
    ctx: EmailOperationContext,
  ) {
    this.check(ctx);
    const message = this.mailbox(account).messages.find(
      (m) => m.id === messageId,
    );
    if (!message) throw new EmailError('MESSAGE_NOT_FOUND');
    return structuredClone(message);
  }

  async dispose(ctx: EmailOperationContext) {
    this.check(ctx);
    this.calls.dispose++;
    // Resource release is intentionally distinct from credential/account removal.
  }

  private check(ctx: EmailOperationContext): void {
    if (ctx.signal.aborted) throw new EmailError('CANCELLED');
    if (Date.now() >= ctx.deadline) throw new EmailError('TIMEOUT');
  }

  private mailbox(account: EmailAccountContext): Mailbox {
    const mailbox = this.mailboxes.get(account.accountId);
    if (!mailbox) throw new EmailError('ACCOUNT_NOT_FOUND');
    return mailbox;
  }

  private page(
    operation: 'list' | 'search',
    account: EmailAccountContext,
    query: EmailSearchQuery,
  ): EmailPage {
    const mailbox = this.mailbox(account);
    const folderId = query.folderId ?? 'primary';
    const folder = this.folders.find((f) => f.id === folderId);
    if (!folder || !folder.selectable) throw new EmailError('FOLDER_NOT_FOUND');
    const binding = JSON.stringify({
      operation,
      accountId: account.accountId,
      folderId,
      limit: query.limit,
      receivedAfter: query.receivedAfter,
      receivedBefore: query.receivedBefore,
      from: query.from,
      to: query.to,
      subject: query.subject,
      body: query.body,
      query: query.query,
    });
    let offset = 0;
    if (query.cursor) {
      const cursor = this.cursors.get(query.cursor);
      if (!cursor || cursor.binding !== binding) {
        throw new EmailError('INVALID_CURSOR');
      }
      offset = cursor.offset;
    }
    const filtered = mailbox.messages
      .filter(
        (message) =>
          message.folderIds.includes(folderId) &&
          (!query.receivedAfter || message.receivedAt >= query.receivedAfter) &&
          (!query.receivedBefore ||
            message.receivedAt < query.receivedBefore) &&
          (!query.from || message.from?.address === query.from) &&
          (!query.to || message.to.some((to) => to.address === query.to)) &&
          (!query.subject || message.subject.includes(query.subject)) &&
          (!query.body || message.bodyText.includes(query.body)) &&
          (!query.query ||
            `${message.subject} ${message.bodyText}`.includes(query.query)),
      )
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
    const items = filtered.slice(offset, offset + query.limit).map(summary);
    let nextCursor: string | null = null;
    if (offset + query.limit < filtered.length) {
      nextCursor = `continuation:${this.id}:${++this.sequence}`;
      this.cursors.set(nextCursor, { binding, offset: offset + query.limit });
    }
    return { items, nextCursor };
  }
}

function summary(message: EmailMessage): EmailSummary {
  const {
    bodyText: _text,
    bodyHtml: _html,
    cc: _cc,
    bcc: _bcc,
    replyTo: _replyTo,
    attachments: _attachments,
    ...result
  } = message;
  return structuredClone(result);
}

/** Shared seed semantics documented by the reusable contract harness. */
function seedMessages(accountId: string): EmailMessage[] {
  return [
    [
      'latest',
      'primary',
      '2026-01-03',
      'Interview next steps',
      'Bring portfolio',
    ],
    ['middle', 'primary', '2026-01-02', 'Interview invitation', 'Meeting link'],
    ['oldest', 'primary', '2026-01-01', 'Receipt', 'Application received'],
    ['archived', 'archive', '2026-01-04', 'Archived interview', 'Archive body'],
    ['child', 'nested', '2026-01-05', 'Nested interview', 'Child body'],
  ].map(([key, folderId, date, subject, bodyText]) => ({
    id: `opaque::${accountId}::${key}/?=`,
    accountId,
    folderIds: [folderId],
    subject,
    bodyText,
    ...(key === 'latest' ? { bodyHtml: '<p>Bring portfolio</p>' } : {}),
    from: {
      address: key === 'oldest' ? 'robot@example.test' : 'hr@example.test',
    },
    to: [{ address: 'candidate@example.test' }],
    receivedAt: `${date}T12:00:00.000Z`,
    isRead: false,
    cc: [],
    bcc: [],
    replyTo: [],
    hasAttachments: key === 'latest',
    attachments:
      key === 'latest'
        ? [
            {
              id: 'file/opaque',
              filename: 'brief.txt',
              mimeType: 'text/plain',
              sizeBytes: 12,
            },
          ]
        : [],
  }));
}

/** Cooperative delayed fixture; no live clock waits in fake-timer tests. */
export function waitForAbort(ctx: EmailOperationContext): Promise<never> {
  return new Promise((_, reject) => {
    const cancel = () => reject(new EmailError('CANCELLED'));
    if (ctx.signal.aborted) cancel();
    else ctx.signal.addEventListener('abort', cancel, { once: true });
  });
}
