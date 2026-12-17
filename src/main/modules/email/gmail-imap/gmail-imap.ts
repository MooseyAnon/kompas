import { createHash, randomUUID } from 'node:crypto';
import type {
  FetchMessageObject,
  ImapFlow,
  ImapFlowOptions,
  ListResponse,
  MailboxObject,
  SearchObject,
} from 'imapflow';
import { z } from 'zod';
import {
  GMAIL_CONNECTOR_ID,
  gmailSetupSchema,
} from '../../../../shared/contracts/email-settings';
import type {
  EmailAccountStatus,
  EmailFolder,
  EmailListQuery,
  EmailMessage,
  EmailPage,
  EmailSearchQuery,
  EmailSummary,
} from '../../../../shared/contracts/email';
import type { SecureStorage } from '../../secure-storage/secure-storage';
import { SecureStorageError } from '../../secure-storage/secure-storage.error';
import type {
  EmailAccountContext,
  EmailConnection,
  EmailConnector,
  EmailOperationContext,
} from '../connector';
import { EmailError } from '../email.error';
import type {
  EmailAccountRegistration,
  EmailAccountRegistry,
} from '../registries';
import { checkOperation, gmailError } from './errors';
import { folderId, folderPath, messageReference } from './identity';
import {
  addresses,
  decodeBodyParts,
  MAX_TEXT_BYTES,
  mimeParts,
  summary,
} from './mail';
import { GmailSession, type GmailCredentials } from './session';

interface GmailImapOptions {
  secrets: Pick<SecureStorage, 'get' | 'set' | 'delete'>;
  accounts: EmailAccountRegistry;
  /** Trusted main-process test seam; defaults use verified Gmail TLS. */
  createClient?: (options: ImapFlowOptions) => ImapFlow;
}

interface Cursor {
  accountId: string;
  binding: string;
  path: string;
  validity: string;
  uids: Uint32Array;
  offset: number;
  expires: number;
}

type MailboxMissingCode =
  | 'MESSAGE_NOT_FOUND'
  | 'FOLDER_NOT_FOUND'
  | 'INVALID_CURSOR';

type MessageBody = Pick<EmailMessage, 'bodyText' | 'bodyHtml' | 'attachments'>;

const NAMESPACE = 'email.gmail-imap.v1';
const JOURNAL = 'pending-setups';
const MAX_UID = 0xffff_ffff;
const METADATA_BATCH_SIZE = 25;
const MAX_SESSIONS = 8;
const MAX_FOLDERS = 1024;
const MAX_CURSORS = 128;
const MAX_RETAINED_UID_BYTES = 1024 * 1024;
const CURSOR_TTL_MS = 5 * 60_000;
const MAX_QUERY_LENGTH = 1024;
const MAX_PENDING_SETUPS = 4096;
const DAY_MS = 86_400_000;

const METADATA = {
  uid: true,
  flags: true,
  envelope: true,
  internalDate: true,
  bodyStructure: true,
};

const FOLDER_ROLES: Record<string, EmailFolder['role']> = {
  '\\Inbox': 'inbox',
  '\\Sent': 'sent',
  '\\Drafts': 'drafts',
  '\\Archive': 'archive',
  '\\All': 'archive',
  '\\Trash': 'trash',
  '\\Junk': 'spam',
};

const CREDENTIAL_STORAGE_ERRORS = [
  'DECRYPTION_FAILED',
  'CORRUPT_DATA',
  'MISSING_KEY',
];

const credentialSchema = z
  .object({ version: z.literal(1), ...gmailSetupSchema.shape })
  .strict();

const journalSchema = z.array(z.string().uuid()).max(MAX_PENDING_SETUPS);

function connected(): EmailAccountStatus {
  return { state: 'connected', lastCheckedAt: new Date().toISOString() };
}

function parseCredentials(stored: string | undefined): GmailCredentials {
  if (stored === undefined) {
    throw new EmailError('AUTHENTICATION_FAILED');
  }

  try {
    return credentialSchema.parse(JSON.parse(stored));
  } catch {
    // Both invalid JSON and invalid credential fields require reauthentication.
    throw new EmailError('AUTHENTICATION_FAILED');
  }
}

function folderSummary(folder: ListResponse): EmailFolder {
  // listOnly returns before ImapFlow assigns its inferred specialUse.
  const inferredRole =
    FOLDER_ROLES[folder.specialUse ?? ''] ??
    [...folder.flags].map((flag) => FOLDER_ROLES[flag]).find(Boolean) ??
    'other';

  return {
    id: folderId(folder.path),
    name: folder.name,
    ...(folder.parentPath ? { parentId: folderId(folder.parentPath) } : {}),
    role: folder.path.toUpperCase() === 'INBOX' ? 'inbox' : inferredRole,
    selectable:
      !folder.flags.has('\\Noselect') && !folder.flags.has('\\NonExistent'),
  };
}

function imapDay(instant: number): string {
  const day = new Date(instant).toISOString().slice(0, 10);

  // Padded days outside IMAP's four-digit year range cannot be encoded.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new EmailError('UNSUPPORTED_OPERATION');
  }

  return day;
}

function searchCriteria(query: EmailSearchQuery): SearchObject {
  const search: SearchObject = {};

  // INTERNALDATE calendar comparisons ignore its timezone. Pad a day on both
  // sides; local filtering below enforces exact UTC instants.
  if (query.receivedAfter) {
    const instant = new Date(query.receivedAfter).getTime();
    search.since = imapDay(instant - DAY_MS);
  }

  if (query.receivedBefore) {
    const instant = new Date(query.receivedBefore).getTime();
    const paddedDay = (Math.ceil(instant / DAY_MS) + 1) * DAY_MS;
    search.before = imapDay(paddedDay);
  }

  // The SDK encodes each string as data; simultaneous keys are ANDed by IMAP.
  if (query.from) search.from = query.from;
  if (query.to) search.to = query.to;
  if (query.subject) search.subject = query.subject;
  if (query.body) search.body = query.body;
  if (query.query) search.text = query.query;

  return search;
}

function validateQuery(query: EmailSearchQuery): void {
  const textFilters = [
    query.from,
    query.to,
    query.subject,
    query.body,
    query.query,
  ];

  for (const value of textFilters) {
    const invalidText =
      value &&
      (value.length > MAX_QUERY_LENGTH || /[\p{Cc}\p{Cs}]/u.test(value));

    if (invalidText) {
      throw new EmailError('INVALID_QUERY');
    }
  }
}

/** Gmail app-password connector. Await open() before constructing EmailService. */
export class GmailImapConnector implements EmailConnector {
  readonly id = GMAIL_CONNECTOR_ID;

  private readonly sessions = new Map<GmailSession, string>();

  private readonly cursors = new Map<string, Cursor>();

  private pending: string[] = [];

  private queue: Promise<unknown> = Promise.resolve();

  private disposed = false;

  private constructor(private readonly options: GmailImapOptions) {}

  static async open(options: GmailImapOptions): Promise<GmailImapConnector> {
    const connector = new GmailImapConnector(options);

    try {
      await connector.reconcile();

      return connector;
    } catch (error) {
      throw gmailError(error);
    }
  }

  /** Full reset only, after the live connector has drained its writes. */
  static async eraseForReset(
    options: GmailImapOptions,
    ctx: EmailOperationContext,
  ) {
    const connector = new GmailImapConnector(options);
    const entries = options.accounts.list();

    if (entries.some(({ account }) => account.connectorId !== connector.id)) {
      throw new EmailError('CONNECTOR_NOT_FOUND');
    }

    await connector.reconcile(ctx);

    for (const entry of entries) {
      checkOperation(ctx);
      options.accounts.update({
        ...entry,
        usable: false,
        account: { ...entry.account, status: { state: 'unavailable' } },
      });
      await options.secrets.delete(NAMESPACE, entry.account.id);
      checkOperation(ctx);
      options.accounts.remove(entry.account.id);
    }

    checkOperation(ctx);
    await options.secrets.delete(NAMESPACE, JOURNAL);
  }

  async connect(
    account: EmailAccountContext,
    setup: unknown,
    ctx: EmailOperationContext,
  ): Promise<EmailConnection> {
    this.active(ctx);

    const parsed = gmailSetupSchema.safeParse(setup);

    if (!parsed.success) {
      throw new EmailError('INVALID_QUERY');
    }

    const credentials = parsed.data;

    await this.saveProvisionalCredentials(account.accountId, credentials, ctx);

    const status = await this.withSession(
      account.accountId,
      ctx,
      async (session) => {
        await this.openMailbox(session, 'INBOX');

        return connected();
      },
      true,
    );

    return {
      accountKey: credentials.emailAddress,
      emailAddress: credentials.emailAddress,
      status,
    };
  }

  async abortConnect(
    account: EmailAccountContext,
    ctx: EmailOperationContext,
  ): Promise<void> {
    checkOperation(ctx);

    // A disposed owner leaves its journal for startup recovery. Late service
    // rollback must not overwrite a replacement owner's index.
    if (this.disposed) {
      return;
    }

    this.cancelAccount(account.accountId);

    await this.serial(async () => {
      checkOperation(ctx);

      if (this.disposed) {
        return;
      }

      // A retained durable registration is never provisional cleanup authority.
      if (this.options.accounts.get(account.accountId)) {
        return;
      }

      if (!this.pending.includes(account.accountId)) {
        return;
      }

      await this.options.secrets.delete(NAMESPACE, account.accountId);

      checkOperation(ctx);

      if (this.disposed) {
        return;
      }

      await this.saveJournal(
        this.pending.filter((id) => id !== account.accountId),
      );
    });
  }

  async disconnect(
    account: EmailAccountContext,
    ctx: EmailOperationContext,
  ): Promise<void> {
    this.active(ctx);

    const entry = this.options.accounts.get(account.accountId);

    if (entry && entry.account.connectorId !== this.id) {
      throw new EmailError('CONFLICT');
    }

    this.cancelAccount(account.accountId);

    await this.serial(async () => {
      this.active(ctx);

      await this.options.secrets.delete(NAMESPACE, account.accountId);

      this.active(ctx);

      await this.saveJournal(
        this.pending.filter((id) => id !== account.accountId),
      );
    });
  }

  async status(
    account: EmailAccountContext,
    ctx: EmailOperationContext,
  ): Promise<EmailAccountStatus> {
    this.active(ctx);

    return this.registration(account.accountId).account.status;
  }

  async testConnection(
    account: EmailAccountContext,
    ctx: EmailOperationContext,
  ): Promise<EmailAccountStatus> {
    return this.withSession(account.accountId, ctx, async (session) => {
      await this.openMailbox(session, 'INBOX');

      return connected();
    });
  }

  async list(
    account: EmailAccountContext,
    query: EmailListQuery,
    ctx: EmailOperationContext,
  ): Promise<EmailPage> {
    return this.page('list', account, query, ctx);
  }

  async search(
    account: EmailAccountContext,
    query: EmailSearchQuery,
    ctx: EmailOperationContext,
  ): Promise<EmailPage> {
    return this.page('search', account, query, ctx);
  }

  async listFolders(
    account: EmailAccountContext,
    ctx: EmailOperationContext,
  ): Promise<EmailFolder[]> {
    return this.withSession(account.accountId, ctx, async (session) => {
      const folders = await session.request(() =>
        session.client.list({ listOnly: true }),
      );

      if (folders.length > MAX_FOLDERS) {
        throw new EmailError('UNSUPPORTED_OPERATION');
      }

      return folders.map(folderSummary);
    });
  }

  async read(
    account: EmailAccountContext,
    id: string,
    ctx: EmailOperationContext,
  ): Promise<EmailMessage> {
    // Reject malformed and cross-account IDs before secrets or sockets.
    const reference = messageReference(id, account.accountId);

    return this.withSession(account.accountId, ctx, async (session) => {
      const mailbox = await this.openMailbox(
        session,
        reference.path,
        'MESSAGE_NOT_FOUND',
      );

      if (mailbox.uidValidity.toString() !== reference.validity) {
        throw new EmailError('MESSAGE_NOT_FOUND');
      }

      const raw = await session.request(() =>
        session.client.fetchOne(reference.uid, METADATA, { uid: true }),
      );

      if (!raw) {
        throw new EmailError('MESSAGE_NOT_FOUND');
      }

      if (raw.uid !== reference.uid) {
        throw new EmailError('PROVIDER_ERROR');
      }

      const parts = mimeParts(raw.bodyStructure);
      const metadata = summary(
        raw,
        account.accountId,
        reference.path,
        reference.validity,
        parts.hasAttachments,
      );
      const content = await this.body(session, raw, parts);

      return {
        ...metadata,
        ...content,
        cc: addresses(raw.envelope?.cc),
        bcc: addresses(raw.envelope?.bcc),
        replyTo: addresses(raw.envelope?.replyTo),
      };
    });
  }

  async dispose(ctx: EmailOperationContext): Promise<void> {
    checkOperation(ctx);

    this.disposed = true;

    for (const session of this.sessions.keys()) {
      session.cancel();
    }

    this.cursors.clear();

    await this.drainWrites(ctx);
  }

  private active(ctx: EmailOperationContext): void {
    checkOperation(ctx);

    if (this.disposed) {
      throw new EmailError('CANCELLED');
    }
  }

  private async drainWrites(ctx: EmailOperationContext): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort = () => {};

    const stopped = new Promise<never>((_, reject) => {
      onAbort = () => reject(new EmailError('CANCELLED'));
      ctx.signal.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(
        () => reject(new EmailError('TIMEOUT')),
        Math.max(0, ctx.deadline - Date.now()),
      );
    });

    try {
      let current: Promise<unknown>;

      do {
        current = this.queue;

        // Operation failures are already returned to their callers. This is a
        // resource barrier, preserving failed journals for startup recovery.
        await Promise.race([current.catch(() => {}), stopped]);

        checkOperation(ctx);
      } while (current !== this.queue);
    } finally {
      clearTimeout(timer);
      ctx.signal.removeEventListener('abort', onAbort);
    }
  }

  private registration(id: string): EmailAccountRegistration {
    const entry = this.options.accounts.get(id);

    if (!entry || entry.account.connectorId !== this.id) {
      throw new EmailError('ACCOUNT_NOT_FOUND');
    }

    if (!entry.usable) {
      throw new EmailError('CONFLICT');
    }

    return entry;
  }

  private async reconcile(ctx?: EmailOperationContext): Promise<void> {
    const value = await this.options.secrets.get(NAMESPACE, JOURNAL);
    if (ctx) checkOperation(ctx);
    const pending =
      value === undefined ? [] : journalSchema.parse(JSON.parse(value));

    // Validate the entire ownership set before performing any deletion.
    for (const id of pending) {
      const entry = this.options.accounts.get(id);

      if (entry && entry.account.connectorId !== this.id) {
        throw new EmailError('CONFLICT');
      }
    }

    for (const id of pending) {
      if (ctx) checkOperation(ctx);
      if (!this.options.accounts.get(id)) {
        await this.options.secrets.delete(NAMESPACE, id);
      }
    }

    if (pending.length) {
      if (ctx) checkOperation(ctx);
      await this.saveJournal([]);
    }
  }

  private async saveProvisionalCredentials(
    accountId: string,
    credentials: GmailCredentials,
    ctx: EmailOperationContext,
  ): Promise<void> {
    await this.serial(async () => {
      this.active(ctx);

      if (this.options.accounts.get(accountId)) {
        throw new EmailError('CONFLICT');
      }

      // Keep in-flight IDs journaled. Only registered entries can be pruned.
      const pending = this.pending.filter((id) => {
        const registered = this.options.accounts.get(id);

        if (registered && registered.account.connectorId !== this.id) {
          throw new EmailError('CONFLICT');
        }

        return !registered;
      });

      if (!pending.includes(accountId)) {
        pending.push(accountId);
      }

      if (!journalSchema.safeParse(pending).success) {
        throw new EmailError('CONFLICT');
      }

      await this.saveJournal(pending);

      this.active(ctx);

      await this.options.secrets.set(
        NAMESPACE,
        accountId,
        JSON.stringify({ version: 1, ...credentials }),
      );

      this.active(ctx);
    });
  }

  private async saveJournal(ids: string[]): Promise<void> {
    // A post-publication fsync failure can reject after writing the new journal.
    // Retain the union in memory until success, so rollback still owns that ID.
    this.pending = [...new Set([...this.pending, ...ids])];

    await this.options.secrets.set(NAMESPACE, JOURNAL, JSON.stringify(ids));

    this.pending = ids;
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    // The failed operation reports to its caller; later cleanup must still run.
    const pending = this.queue
      .catch(() => {})
      .then(work)
      .catch((error) => {
        throw gmailError(error);
      });

    this.queue = pending;

    return pending;
  }

  private cancelAccount(id: string): void {
    for (const [session, accountId] of this.sessions) {
      if (accountId === id) {
        session.cancel();
      }
    }

    for (const [key, cursor] of this.cursors) {
      if (cursor.accountId === id) {
        this.cursors.delete(key);
      }
    }
  }

  private async withSession<T>(
    id: string,
    ctx: EmailOperationContext,
    work: (session: GmailSession) => Promise<T>,
    provisional = false,
  ): Promise<T> {
    this.active(ctx);

    if (!provisional) {
      this.registration(id);
    }

    let session: GmailSession | undefined;

    try {
      const stored = await this.credentials(id);

      this.active(ctx);

      if (!provisional) {
        this.registration(id);
      }

      const credentials = parseCredentials(stored);

      if (
        !provisional &&
        credentials.emailAddress !== this.registration(id).accountKey
      ) {
        throw new EmailError('AUTHENTICATION_FAILED');
      }

      if (this.sessions.size >= MAX_SESSIONS) {
        throw new EmailError('RATE_LIMITED');
      }

      session = new GmailSession(ctx, credentials, this.options.createClient);
      this.sessions.set(session, id);

      await session.connect();

      const result = await work(session);

      session.checkActive();

      return result;
    } catch (error) {
      throw gmailError(error);
    } finally {
      if (session) {
        session.close();
        this.sessions.delete(session);
      }
    }
  }

  private async credentials(id: string): Promise<string | undefined> {
    try {
      return await this.options.secrets.get(NAMESPACE, id);
    } catch (error) {
      if (
        error instanceof SecureStorageError &&
        CREDENTIAL_STORAGE_ERRORS.includes(error.code)
      ) {
        throw new EmailError('AUTHENTICATION_FAILED');
      }

      throw error;
    }
  }

  private async openMailbox(
    session: GmailSession,
    path: string,
    missingCode: MailboxMissingCode = 'FOLDER_NOT_FOUND',
  ): Promise<MailboxObject> {
    try {
      const mailbox = await session.request(() =>
        session.client.mailboxOpen(path, { readOnly: true }),
      );

      const invalidMailbox =
        !mailbox.readOnly || !mailbox.uidValidity || mailbox.path !== path;

      if (invalidMailbox) {
        throw new EmailError('PROVIDER_ERROR');
      }

      return mailbox;
    } catch (error) {
      const mailboxMissing =
        error &&
        typeof error === 'object' &&
        'mailboxMissing' in error &&
        error.mailboxMissing;
      const continuationFolderMissing =
        missingCode === 'INVALID_CURSOR' &&
        error instanceof EmailError &&
        error.code === 'FOLDER_NOT_FOUND';

      if (mailboxMissing || continuationFolderMissing) {
        throw new EmailError(missingCode);
      }

      throw error;
    }
  }

  private async candidates(
    session: GmailSession,
    query: EmailSearchQuery,
  ): Promise<Uint32Array> {
    const search = searchCriteria(query);
    const uids = await session.request(() =>
      session.client.search(search, { uid: true, strict: true }),
    );

    // ImapFlow returns false for a tagged refusal, not for a zero-hit search.
    if (!Array.isArray(uids)) {
      throw new EmailError('PROVIDER_ERROR');
    }

    const unique = new Set<number>();
    for (const uid of uids) {
      if (!Number.isInteger(uid) || uid <= 0 || uid > MAX_UID) {
        throw new EmailError('PROVIDER_ERROR');
      }

      unique.add(uid);
    }

    // ImapFlow returns ascending UIDs. Reverse for approximate recency only.
    return Uint32Array.from(unique).reverse();
  }

  private async fetchMetadata(
    session: GmailSession,
    uids: Uint32Array,
  ): Promise<FetchMessageObject[]> {
    const results: FetchMessageObject[] = [];

    for (let start = 0; start < uids.length; start += METADATA_BATCH_SIZE) {
      const batch = Array.from(
        uids.subarray(start, start + METADATA_BATCH_SIZE),
      );
      const rows = await session.request(() =>
        session.client.fetchAll(batch, METADATA, { uid: true }),
      );

      const byUid = new Map(rows.map((row) => [row.uid, row]));

      if (rows.length !== batch.length || byUid.size !== batch.length) {
        throw new EmailError('PROVIDER_ERROR');
      }

      for (const uid of batch) {
        const row = byUid.get(uid);
        if (!row) {
          // An expunged UID and an incomplete FETCH can look identical.
          throw new EmailError('PROVIDER_ERROR');
        }

        results.push(row);
      }
    }

    return results;
  }

  private async page(
    kind: 'list' | 'search',
    account: EmailAccountContext,
    query: EmailSearchQuery,
    ctx: EmailOperationContext,
  ): Promise<EmailPage> {
    this.active(ctx);

    const { cursor: token, ...filters } = query;
    const binding = createHash('sha256')
      .update(JSON.stringify([kind, filters]))
      .digest('hex');
    const cursor = token ? this.cursors.get(token) : undefined;

    if (
      token &&
      (!cursor ||
        cursor.accountId !== account.accountId ||
        cursor.binding !== binding ||
        cursor.expires <= Date.now())
    ) {
      throw new EmailError('INVALID_CURSOR');
    }

    validateQuery(query);

    const path =
      cursor?.path ?? (query.folderId ? folderPath(query.folderId) : 'INBOX');
    const offset = cursor?.offset ?? 0;

    const page = await this.withSession(
      account.accountId,
      ctx,
      async (session) => {
        const mailbox = await this.openMailbox(
          session,
          path,
          cursor ? 'INVALID_CURSOR' : 'FOLDER_NOT_FOUND',
        );
        const validity = mailbox.uidValidity.toString();

        if (cursor && cursor.validity !== validity) {
          if (token) this.cursors.delete(token);
          throw new EmailError('INVALID_CURSOR');
        }

        const uids = cursor?.uids ?? (await this.candidates(session, query));
        const batch = uids.subarray(offset, offset + query.limit);
        const rows = await this.fetchMetadata(session, batch);
        const items = this.filteredSummaries(
          rows,
          account.accountId,
          path,
          validity,
          query,
        );

        return { items, uids, validity, offset: offset + batch.length };
      },
    );

    this.active(ctx);
    this.registration(account.accountId);

    const now = Date.now();
    this.pruneExpiredCursors(now);

    // Only a successful page consumes its token. Concurrent use, eviction or
    // cleanup while fetching must not resurrect a traversal.
    if (token && this.cursors.get(token) !== cursor) {
      throw new EmailError('INVALID_CURSOR');
    }

    if (page.offset === page.uids.length) {
      if (token) this.cursors.delete(token);
      return { items: page.items, nextCursor: null };
    }

    const nextCursor = `gc1.${randomUUID()}`;
    if (token) {
      this.cursors.delete(token);
    } else {
      this.reserveCursor(page.uids.byteLength);
    }

    this.cursors.set(nextCursor, {
      accountId: account.accountId,
      binding,
      path,
      validity: page.validity,
      uids: page.uids,
      offset: page.offset,
      expires: now + CURSOR_TTL_MS,
    });

    return { items: page.items, nextCursor };
  }

  private filteredSummaries(
    candidates: FetchMessageObject[],
    accountId: string,
    path: string,
    validity: string,
    query: EmailSearchQuery,
  ): EmailSummary[] {
    const items: EmailSummary[] = [];

    for (const message of candidates) {
      const { hasAttachments } = mimeParts(message.bodyStructure, false);
      const item = summary(message, accountId, path, validity, hasAttachments);

      if (query.receivedAfter && item.receivedAt < query.receivedAfter) {
        continue;
      }

      if (query.receivedBefore && item.receivedAt >= query.receivedBefore) {
        continue;
      }

      items.push(item);
    }

    return items;
  }

  private pruneExpiredCursors(now: number): void {
    for (const [key, cursor] of this.cursors) {
      if (cursor.expires <= now) {
        this.cursors.delete(key);
      }
    }
  }

  private reserveCursor(bytes: number): void {
    const oldest =
      this.cursors.size >= MAX_CURSORS
        ? this.cursors.keys().next().value
        : undefined;
    let total = bytes;

    for (const [key, cursor] of this.cursors) {
      if (key !== oldest) total += cursor.uids.byteLength;
    }

    if (total > MAX_RETAINED_UID_BYTES) {
      throw new EmailError('UNSUPPORTED_OPERATION');
    }

    if (oldest) this.cursors.delete(oldest);
  }

  private async body(
    session: GmailSession,
    raw: FetchMessageObject,
    { text, attachments }: ReturnType<typeof mimeParts>,
  ): Promise<MessageBody> {
    const encodedSize = text.reduce(
      (size, part) => size + (part.size ?? MAX_TEXT_BYTES),
      0,
    );

    if (encodedSize > MAX_TEXT_BYTES) {
      throw new EmailError('UNSUPPORTED_OPERATION');
    }

    if (!text.length) {
      return { bodyText: '', attachments };
    }

    const bodyParts = text.map((part) => ({
      key: part.part ?? '1',
      maxLength: MAX_TEXT_BYTES + 1,
    }));
    const fetched = await session.request(() =>
      session.client.fetchOne(raw.uid, { bodyParts }, { uid: true }),
    );

    if (!fetched) {
      throw new EmailError('MESSAGE_NOT_FOUND');
    }

    if (fetched.uid !== raw.uid) {
      throw new EmailError('PROVIDER_ERROR');
    }

    const content = await decodeBodyParts(text, fetched, session.ctx);

    return {
      ...content,
      attachments,
    };
  }
}
