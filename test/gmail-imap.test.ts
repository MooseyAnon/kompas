import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../src/main/core/db/database';
import type { SqliteDatabase } from '../src/main/core/db/connection';
import { SecureStorage } from '../src/main/modules/secure-storage/secure-storage';
import { GmailImapConnector } from '../src/main/modules/email/gmail-imap/gmail-imap';
import {
  folderId,
  messageReference,
} from '../src/main/modules/email/gmail-imap/identity';
import * as mail from '../src/main/modules/email/gmail-imap/mail';
import { EmailService } from '../src/main/modules/email/email.service';
import { EmailConnectorRegistry } from '../src/main/modules/email/registries';
import { SqliteEmailAccountRegistry } from '../src/main/modules/email/sqlite-account-registry';
import type { RecordRunInput } from '../src/main/modules/telemetry/telemetry.service';
import { SecureStorageError } from '../src/main/modules/secure-storage/secure-storage.error';
import { runEmailConnectorContract } from './fixtures/email/connector-contract';
import { ImapFixture } from './fixtures/email/imap-server';

const roots: string[] = [];
const databases: SqliteDatabase[] = [];
const servers: ImapFixture[] = [];
const services: EmailService[] = [];
const setup = {
  emailAddress: 'first@gmail.com',
  appPassword: 'abcdefghijklmnop',
};
const namespace = 'email.gmail-imap.v1';
const operation = () => ({
  signal: new AbortController().signal,
  deadline: Date.now() + 30_000,
});

async function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kompas-gmail-'));
  roots.push(root);
  const server = new ImapFixture();
  const runs: RecordRunInput[] = [];
  servers.push(server);
  const reopen = async () => {
    const { db } = openDatabase(path.join(root, 'app.sqlite'));
    databases.push(db);
    const accounts = new SqliteEmailAccountRegistry(db);
    const secrets = await SecureStorage.open({
      dataDir: root,
      protection: {
        mode: 'local-key',
        acknowledgeKeyAndCiphertextPermitDecryption: true,
      },
    });
    const connector = await GmailImapConnector.open({
      accounts,
      secrets,
      createClient: server.createClient,
    });
    const service = new EmailService({
      accounts,
      connectors: new EmailConnectorRegistry([connector]),
      telemetry: {
        record: (run) => {
          runs.push(run);
        },
      },
    });
    services.push(service);
    return { db, accounts, secrets, connector, service };
  };
  const current = await reopen();
  return {
    ...current,
    server,
    root,
    runs,
    reopen,
    connect: (input: unknown = setup) =>
      current.service.connect({ connectorId: 'gmail-imap', setup: input }),
  };
}

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await Promise.all(services.splice(0).map((s) => s.dispose()));
  for (const server of servers.splice(0)) server.close();
  for (const db of databases.splice(0)) if (db.open) db.close();
  for (const root of roots.splice(0))
    fs.rmSync(root, { recursive: true, force: true });
});

runEmailConnectorContract('gmail-imap / actual IMAP protocol', async () => {
  const f = await fixture();
  // Outcomes for the controlled conformance scenarios, not a search emulator.
  f.server.searchResults = (criteria) => {
    if (criteria.includes('BODY portfolio')) return [9];
    if (criteria === 'TEXT Meeting') return [30];
    if (criteria.endsWith('SUBJECT Interview')) {
      return criteria.includes('FROM robot@example.test') ? [] : [9, 30];
    }
  };
  return {
    connector: f.connector,
    accounts: f.accounts,
    setup,
    secondSetup: { ...setup, emailAddress: 'second@gmail.com' },
    inboxId: folderId('INBOX'),
    archiveId: folderId('Archive'),
    unsupportedSearch: () => {
      f.server.searchFailure = 'NO [BADCHARSET]';
      return { subject: 'café' };
    },
  };
});

describe('Gmail durable lifecycle and protocol safety', () => {
  it('maps undecryptable credentials safely and keeps diagnostics free of private values', async () => {
    const f = await fixture();
    const { id: accountId } = await f.connect();
    vi.spyOn(f.secrets, 'get').mockRejectedValueOnce(
      new SecureStorageError('DECRYPTION_FAILED'),
    );
    await expect(f.service.testConnection({ accountId })).rejects.toMatchObject(
      { code: 'AUTHENTICATION_FAILED' },
    );
    f.server.authFailure = true;
    await expect(f.service.testConnection({ accountId })).rejects.toMatchObject(
      { code: 'AUTHENTICATION_FAILED' },
    );
    const output = JSON.stringify(f.runs);
    for (const privateValue of [
      accountId,
      setup.emailAddress,
      setup.appPassword,
      f.server.privateFailure,
      'Interview next steps',
      'Bring portfolio',
    ])
      expect(output.includes(privateValue)).toBe(false);
    expect(f.accounts.list()).toHaveLength(1);
  });
  it('validates setup, canonicalizes whitespace/case, and never merges aliases', async () => {
    const f = await fixture();
    for (const invalid of [
      null,
      {},
      { ...setup, appPassword: 'primary password' },
      { ...setup, host: 'untrusted.test' },
      { ...setup, emailAddress: 'bad\r\naddress' },
    ]) {
      await expect(f.connect(invalid)).rejects.toMatchObject({
        code: 'INVALID_QUERY',
      });
    }
    expect(f.server.commands).toEqual([]);
    const account = await f.connect({
      emailAddress: ' First@GMAIL.com ',
      appPassword: 'abcd efgh ijkl mnop',
    });
    expect(account.emailAddress).toBe('first@gmail.com');
    const original = await f.secrets.get(namespace, account.id);
    const outcomes = await Promise.allSettled([f.connect(), f.connect()]);
    expect(
      outcomes.every(
        (r) => r.status === 'rejected' && r.reason.code === 'CONFLICT',
      ),
    ).toBe(true);
    expect(await f.secrets.get(namespace, account.id)).toBe(original);
    for (const address of [
      'fi.rst@gmail.com',
      'first+tag@gmail.com',
      'first@googlemail.com',
    ]) {
      await f.connect({ ...setup, emailAddress: address });
    }
    expect(f.accounts.list()).toHaveLength(4);
    expect(JSON.stringify(f.accounts.list())).not.toContain(setup.appPassword);
  });

  it('uses verified fixed TLS and only EXAMINE, metadata and selective PEEK, preserving unread', async () => {
    const f = await fixture();
    const { id: accountId } = await f.connect();
    let start = f.server.commands.length;
    const page = await f.service.list({ accountId });
    expect(f.server.commands.slice(start).join('\n')).not.toMatch(
      /BODY\.PEEK|BODY\[/,
    );
    start = f.server.commands.length;
    await f.service.listFolders({ accountId });
    expect(f.server.commands.slice(start).join('\n')).not.toMatch(
      /\b(?:FETCH|SEARCH|EXAMINE)\b/,
    );
    f.server.searchResults = () => [9];
    await f.service.search({ accountId, body: 'portfolio' });
    const latest = f.server.mailbox().INBOX[0];
    latest.structure = latest.structure.replace(
      '("TEXT" "PLAIN" ("NAME" "brief.txt") NIL NIL "7BIT" 12 1 NIL ("ATTACHMENT" ("FILENAME" "brief.txt")))',
      '("APPLICATION" "PDF" NIL NIL NIL "7BIT" 12 NIL ("ATTACHMENT" ("FILENAME" "brief.pdf")))',
    );
    start = f.server.commands.length;
    const message = await f.service.read({
      accountId,
      messageId: page.items.find((item) => item.subject === latest.subject)!.id,
    });
    expect(
      f.server.commands
        .slice(start)
        .join('\n')
        .match(/BODY\.PEEK\[[^\]]+\]/g),
    ).toEqual(['BODY.PEEK[1.1]', 'BODY.PEEK[1.2]']);
    expect(message.bodyHtml).toBe('<p>Bring portfolio</p>');
    expect(message.attachments).toEqual([
      {
        id: 'part:2',
        filename: 'brief.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 12,
      },
    ]);
    for (const options of f.server.options) {
      expect(options).toMatchObject({
        host: 'imap.gmail.com',
        port: 993,
        secure: true,
        servername: 'imap.gmail.com',
        tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
        logger: false,
        logRaw: false,
        emitLogs: false,
        disableAutoIdle: true,
        disableBinary: true,
      });
    }
    const transcript = f.server.commands.join('\n');
    expect(transcript).toContain('EXAMINE INBOX');
    expect(transcript).toContain('BODY.PEEK[1.1]<0.1048577>');
    expect(transcript).not.toMatch(
      /\b(?:SELECT|STORE|COPY|MOVE|EXPUNGE|APPEND|CREATE|DELETE|RENAME|SUBSCRIBE|CLOSE)\b/,
    );
    expect(transcript).not.toMatch(
      /BODY\.PEEK\[\]|BODY\.PEEK\[2\]|RFC822(?:\s|\))/,
    );
    expect(transcript).not.toContain(setup.appPassword);
    expect(f.server.mailbox().INBOX.every((m) => !m.seen)).toBe(true);
    expect(
      page.items.every((m) => !('bodyText' in m) && !('attachments' in m)),
    ).toBe(true);
  });

  it('restores without network, disposes resources only, then deletes selected credentials', async () => {
    const f = await fixture();
    const first = await f.connect();
    const second = await f.connect({
      ...setup,
      emailAddress: 'second@gmail.com',
    });
    await f.service.dispose();
    expect(await f.secrets.get(namespace, first.id)).toBeDefined();
    f.db.close();
    const count = f.server.commands.length;
    const next = await f.reopen();
    expect(await next.service.listAccounts()).toEqual([first, second]);
    await next.service.status({ accountId: first.id });
    await next.connector.status({ accountId: first.id }, operation());
    expect(f.server.commands).toHaveLength(count);
    await next.service.testConnection({ accountId: first.id });
    await next.service.list({ accountId: first.id });
    await next.service.disconnect({ accountId: first.id });
    expect(await next.secrets.get(namespace, first.id)).toBeUndefined();
    expect(await next.secrets.get(namespace, second.id)).toBeDefined();
    await expect(
      next.service.list({ accountId: first.id }),
    ).rejects.toMatchObject({ code: 'ACCOUNT_NOT_FOUND' });
  });

  it('reconciles only proven orphan credentials and retains pending disconnect across restart', async () => {
    const f = await fixture();
    const account = await f.connect();
    const orphan = crypto.randomUUID();
    await f.secrets.set(namespace, orphan, 'synthetic orphan');
    await f.secrets.set('unrelated', orphan, 'synthetic unrelated');
    await f.secrets.set(
      namespace,
      'pending-setups',
      JSON.stringify([orphan, account.id]),
    );
    const entry = f.accounts.get(account.id)!;
    f.accounts.update({ ...entry, usable: false });
    await f.service.dispose();
    const next = await f.reopen();
    expect(await next.secrets.get(namespace, orphan)).toBeUndefined();
    expect(await next.secrets.get('unrelated', orphan)).toBe(
      'synthetic unrelated',
    );
    expect(await next.secrets.get(namespace, account.id)).toBeDefined();
    await expect(
      next.service.list({ accountId: account.id }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await next.service.disconnect({ accountId: account.id });
    expect(next.accounts.list()).toEqual([]);
  });

  it('fails startup on journal ownership mismatch without sweeping another entry', async () => {
    const f = await fixture();
    const account = await f.connect();
    const orphan = crypto.randomUUID();
    await f.secrets.set(namespace, orphan, 'synthetic orphan');
    f.accounts.update({
      ...f.accounts.get(account.id)!,
      account: { ...account, connectorId: 'other' },
    });
    await f.secrets.set(
      namespace,
      'pending-setups',
      JSON.stringify([orphan, account.id]),
    );
    await f.service.dispose();
    await expect(f.reopen()).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await f.secrets.get(namespace, orphan)).toBe('synthetic orphan');
  });

  it('keeps failed local deletion non-usable and retryable after restart', async () => {
    const f = await fixture();
    const { id: accountId } = await f.connect();
    vi.spyOn(f.secrets, 'delete').mockRejectedValueOnce(
      new Error(f.server.privateFailure),
    );
    await expect(f.service.disconnect({ accountId })).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
    });
    expect(f.accounts.get(accountId)?.usable).toBe(false);
    await f.service.dispose();
    const next = await f.reopen();
    await next.service.disconnect({ accountId });
    expect(await next.secrets.get(namespace, accountId)).toBeUndefined();
    expect(next.accounts.list()).toEqual([]);
  });

  it('missing or corrupt credentials never use another account and auth failures retain registration', async () => {
    const f = await fixture();
    const { id: accountId } = await f.connect();
    await f.connect({ ...setup, emailAddress: 'second@gmail.com' });
    await f.secrets.delete(namespace, accountId);
    const count = f.server.commands.length;
    await expect(f.service.testConnection({ accountId })).rejects.toMatchObject(
      { code: 'AUTHENTICATION_FAILED' },
    );
    expect(f.server.commands).toHaveLength(count);
    expect(await f.service.status({ accountId })).toMatchObject({
      state: 'reauthentication_required',
    });
    expect(f.accounts.list()).toHaveLength(2);
    await f.secrets.set(namespace, accountId, 'not json');
    await expect(f.service.list({ accountId })).rejects.toMatchObject({
      code: 'AUTHENTICATION_FAILED',
    });
    expect(f.server.commands).toHaveLength(count);
  });

  it('isolates concurrent accounts and cancels selected work while another mailbox remains usable', async () => {
    const f = await fixture();
    const first = await f.connect();
    const second = await f.connect({
      ...setup,
      emailAddress: 'second@gmail.com',
    });
    f.server.mailbox('second@gmail.com').INBOX[0].subject =
      'Other account only';
    const pages = await Promise.all([
      f.service.list({ accountId: first.id }),
      f.service.list({ accountId: second.id }),
    ]);
    const firstMessage = pages[0].items.find(
      (item) => item.subject === 'Interview next steps',
    );
    expect(firstMessage).toBeDefined();
    expect(
      pages[0].items.some((item) => item.subject === 'Other account only'),
    ).toBe(false);
    expect(
      pages[1].items.some((item) => item.subject === 'Other account only'),
    ).toBe(true);
    f.server.hang = /UID FETCH/;
    const pending = f.service.read({
      accountId: first.id,
      messageId: firstMessage!.id,
    });
    const rejected = expect(pending).rejects.toMatchObject({
      code: 'CANCELLED',
    });
    await vi.waitFor(() => expect(f.server.sockets.size).toBe(1));
    await f.service.disconnect({ accountId: first.id });
    await rejected;
    f.server.hang = undefined;
    expect(
      (await f.service.list({ accountId: second.id })).items.map(
        (item) => item.subject,
      ),
    ).toContain('Other account only');
  });

  it('rolls back rejected registration and reconciles failed rollback on next startup', async () => {
    const f = await fixture();
    f.db.pragma('query_only = ON');
    vi.spyOn(f.secrets, 'delete').mockRejectedValueOnce(
      new Error('synthetic cleanup failure'),
    );
    await expect(f.connect()).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
    const pending: string[] = JSON.parse(
      (await f.secrets.get(namespace, 'pending-setups'))!,
    );
    expect(pending).toHaveLength(1);
    expect(await f.secrets.get(namespace, pending[0])).toBeDefined();
    await f.service.dispose();
    f.db.close();
    const next = await f.reopen();
    expect(next.accounts.list()).toEqual([]);
    expect(await next.secrets.get(namespace, pending[0])).toBeUndefined();
  });

  it('cleans after a cancelled credential write settles late, without racing another setup', async () => {
    const f = await fixture();
    const original = f.secrets.set.bind(f.secrets);
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    let writing = false;
    vi.spyOn(f.secrets, 'set').mockImplementation(async (ns, id, value) => {
      if (id !== 'pending-setups' && !writing) {
        writing = true;
        await blocked;
      }
      return original(ns, id, value);
    });
    const controller = new AbortController();
    const attempt = f.service.connect(
      { connectorId: 'gmail-imap', setup },
      { signal: controller.signal },
    );
    const rejected = expect(attempt).rejects.toMatchObject({
      code: 'CANCELLED',
    });
    await vi.waitFor(() => expect(writing).toBe(true));
    controller.abort();
    const other = f.connect({ ...setup, emailAddress: 'second@gmail.com' });
    release();
    await rejected;
    const retained = await other;
    expect(f.accounts.list().map((r) => r.account.id)).toEqual([retained.id]);
    const pending: string[] = JSON.parse(
      (await f.secrets.get(namespace, 'pending-setups'))!,
    );
    expect(pending).toEqual([retained.id]);
  });

  it('drains pending writes on dispose and prevents late rollback from touching a replacement journal', async () => {
    const f = await fixture();
    const original = f.secrets.set.bind(f.secrets);
    let release!: () => void;
    let writing = false;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(f.secrets, 'set').mockImplementation(async (ns, id, value) => {
      if (id !== 'pending-setups') {
        writing = true;
        await blocked;
      }
      await original(ns, id, value);
    });
    const attempt = f.connect();
    const rejected = expect(attempt).rejects.toMatchObject({
      code: 'CANCELLED',
    });
    await vi.waitFor(() => expect(writing).toBe(true));
    const pending: string[] = JSON.parse(
      (await f.secrets.get(namespace, 'pending-setups'))!,
    );
    let disposed = false;
    const disposal = f.service.dispose().then(() => {
      disposed = true;
    });
    await Promise.resolve();
    expect(disposed).toBe(false);
    release();
    await disposal;
    await rejected;
    const next = await f.reopen();
    expect(await next.secrets.get(namespace, pending[0])).toBeUndefined();
    const account = await next.service.connect({
      connectorId: 'gmail-imap',
      setup,
    });
    const journal = await next.secrets.get(namespace, 'pending-setups');
    await f.connector.abortConnect({ accountId: pending[0] }, operation());
    expect(await next.secrets.get(namespace, 'pending-setups')).toBe(journal);
    expect(await next.secrets.get(namespace, account.id)).toBeDefined();
  });

  it('retains cleanup authority when journal publication succeeds but reports flush failure', async () => {
    const f = await fixture();
    const original = f.secrets.set.bind(f.secrets);
    vi.spyOn(f.secrets, 'set').mockImplementationOnce(async (ns, id, value) => {
      await original(ns, id, value);
      throw new Error('synthetic flush failure');
    });
    await expect(f.connect()).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
    expect(await f.secrets.get(namespace, 'pending-setups')).toBe('[]');
    expect(f.server.commands).toEqual([]);
  });

  it('retries disconnect after secret deletion and failed metadata removal without authenticating', async () => {
    const f = await fixture();
    const { id: accountId } = await f.connect();
    f.db
      .exec(`CREATE TRIGGER reject_email_removal BEFORE DELETE ON email_accounts
      BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END;`);
    await expect(f.service.disconnect({ accountId })).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
    });
    expect(await f.secrets.get(namespace, accountId)).toBeUndefined();
    await f.service.dispose();
    const next = await f.reopen();
    next.db.exec('DROP TRIGGER reject_email_removal');
    const count = f.server.commands.length;
    await next.service.disconnect({ accountId });
    expect(next.accounts.list()).toEqual([]);
    expect(f.server.commands).toHaveLength(count);
  });

  it.each(['CERT_HAS_EXPIRED', 'ECONNREFUSED', 'ENOTFOUND'])(
    'redacts TLS/network failure %s and rolls back setup',
    async (code) => {
      const f = await fixture();
      f.server.connectionError = code;
      const error = await f.connect().catch((e: unknown) => e);
      expect(error).toMatchObject({ code: 'CONNECTION_FAILED' });
      expect(String(error)).not.toContain(f.server.privateFailure);
      expect(f.accounts.list()).toEqual([]);
      expect(await f.secrets.get(namespace, 'pending-setups')).toBe('[]');
    },
  );

  it('auth failure, cancellation and deadline close actual sockets and roll back provisional storage', async () => {
    const f = await fixture();
    f.server.authFailure = true;
    await expect(f.connect()).rejects.toMatchObject({
      code: 'AUTHENTICATION_FAILED',
    });
    f.server.authFailure = false;
    f.server.hang = /EXAMINE/;
    const controller = new AbortController();
    const pending = f.service.connect(
      { connectorId: 'gmail-imap', setup },
      { signal: controller.signal },
    );
    const rejected = expect(pending).rejects.toMatchObject({
      code: 'CANCELLED',
    });
    await vi.waitFor(() =>
      expect(f.server.commands.some((c) => c.includes('EXAMINE'))).toBe(true),
    );
    controller.abort('SYNTHETIC_SECRET_ABORT');
    await rejected;
    await expect(
      f.service.connect(
        { connectorId: 'gmail-imap', setup },
        { deadline: Date.now() + 50 },
      ),
    ).rejects.toMatchObject({ code: 'TIMEOUT' });
    await vi.waitFor(() => expect(f.server.sockets.size).toBe(0));
    expect(f.accounts.list()).toEqual([]);
    expect(await f.secrets.get(namespace, 'pending-setups')).toBe('[]');
  });
});

describe('Gmail retrieval regressions', () => {
  it('sends all search constraints as one scoped, data-only IMAP search', async () => {
    const f = await fixture();
    const { id: accountId } = await f.connect();
    f.server.searchResults = () => [];
    const start = f.server.commands.length;
    await expect(
      f.service.search({
        accountId,
        folderId: folderId('Archive'),
        from: 'Team HR',
        to: 'candidate@example.test',
        subject: '" OR ALL',
        body: 'portfolio',
        query: 'café',
        receivedAfter: '2026-01-03T12:00:00Z',
        receivedBefore: '2026-01-04T12:00:00Z',
      }),
    ).resolves.toEqual({ items: [], nextCursor: null });
    const commands = f.server.commands.slice(start);
    expect(commands).toContainEqual(expect.stringMatching(/ EXAMINE Archive$/));
    expect(commands.filter((c) => c.includes('UID SEARCH'))).toEqual([
      expect.stringMatching(
        / UID SEARCH CHARSET UTF-8 SINCE "?0?2-Jan-2026"? BEFORE "?0?6-Jan-2026"? FROM "Team HR" TO candidate@example\.test SUBJECT "\\" OR ALL" BODY portfolio TEXT \{5\+\}\r\ncafé$/,
      ),
    ]);
    expect(commands.join('\n')).not.toContain('UID FETCH');

    const beforeInvalid = f.server.commands.length;
    await expect(
      f.service.search({
        accountId,
        from: 'hr@example.test\r\nUID STORE 1 +FLAGS \\Seen',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_QUERY' });
    expect(f.server.commands).toHaveLength(beforeInvalid);
  });

  it('keeps exact inclusive/exclusive timestamp checks after coarse selection', async () => {
    const f = await fixture();
    const { id: accountId } = await f.connect();
    const latest = f.server.mailbox().INBOX[0];
    expect(
      (
        await f.service.list({
          accountId,
          receivedAfter: latest.date,
          receivedBefore: '2026-01-03T12:00:00.001Z',
        })
      ).items,
    ).toHaveLength(1);
    expect(
      (await f.service.search({ accountId, receivedBefore: latest.date }))
        .items,
    ).toHaveLength(2);
    expect(
      f.server.commands.filter((c) => c.includes('UID SEARCH')),
    ).toContainEqual(expect.stringMatching(/BEFORE "?0?5-Jan-2026/));
  });

  it('advances by candidate count through partial and empty timestamp-filtered pages', async () => {
    const f = await fixture();
    const { id: accountId } = await f.connect();
    const seed = f.server.mailbox().INBOX[1];
    const lower = '2026-01-02T12:00:00.000Z';
    const upper = '2026-01-03T12:00:00.000Z';
    f.server.mailbox().INBOX = [lower, upper, upper, upper, lower, upper].map(
      (date, i) => ({ ...seed, uid: i + 1, date }),
    );
    const request = {
      accountId,
      receivedAfter: lower,
      receivedBefore: upper,
      limit: 2,
    };
    const first = await f.service.list(request);
    expect(
      first.items.map((item) => messageReference(item.id, accountId).uid),
    ).toEqual([5]);
    expect(first.nextCursor).toEqual(expect.any(String));
    expect(f.server.metadataUids).toEqual([5, 6]);
    const middle = await f.service.list({
      ...request,
      cursor: first.nextCursor!,
    });
    expect(middle).toEqual({ items: [], nextCursor: expect.any(String) });
    expect(f.server.metadataUids).toEqual([5, 6, 3, 4]);
    const last = await f.service.list({
      ...request,
      cursor: middle.nextCursor!,
    });
    expect(
      last.items.map((item) => messageReference(item.id, accountId).uid),
    ).toEqual([1]);
    expect(last.nextCursor).toBeNull();
    expect(f.server.metadataUids).toEqual([5, 6, 3, 4, 1, 2]);
  });

  it('keeps the original candidates after arrivals and retries the same page after an incomplete FETCH', async () => {
    const f = await fixture();
    const { id: accountId } = await f.connect();
    const mailbox = f.server.mailbox().INBOX;
    const request = { accountId, limit: 2 };
    const first = await f.service.list(request);
    expect(first.nextCursor).toEqual(expect.any(String));
    const continuation = { ...request, cursor: first.nextCursor! };

    const missing = mailbox.shift()!;
    mailbox.push({ ...missing, uid: 51, subject: 'New arrival' });
    await expect(f.service.list(continuation)).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
    });
    mailbox.unshift(missing);

    const last = await f.service.list(continuation);
    expect(
      last.items.map((item) => messageReference(item.id, accountId).uid),
    ).toEqual([9]);
    expect(last.nextCursor).toBeNull();
    expect(
      f.server.commands.filter((c) => c.includes('UID SEARCH')),
    ).toHaveLength(1);
    expect(f.server.metadataUids).toEqual([30, 50, 9]);
    await expect(f.service.list(continuation)).rejects.toMatchObject({
      code: 'INVALID_CURSOR',
    });
    const fresh = await f.service.list(request);
    expect(fresh.items.some((item) => item.subject === 'New arrival')).toBe(
      true,
    );
  });

  it('accepts provider-selected address, subject and formatted-body hits without decoding', async () => {
    const f = await fixture();
    const { id: accountId } = await f.connect();
    const message = f.server.mailbox().INBOX[0];
    const text = Buffer.from('Kompas portfolio *fixture*');
    message.structure = message.structure.replace(
      `"8BIT" ${message.parts['1.1'].length} 1`,
      `"8BIT" ${text.length} 1`,
    );
    message.parts['1.1'] = text;
    f.server.searchResults = () => [9];
    const decode = vi.spyOn(mail, 'decodeBodyParts');
    const start = f.server.commands.length;
    // This is a scripted provider hit, not a claim about live Gmail matching.
    for (const predicate of [
      { body: 'kompas portfolio fixture' },
      { from: 'Team HR', to: 'Applicant' },
      { subject: 'steps, interview' },
      { query: 'searchable provider header' },
    ]) {
      const page = await f.service.search({ accountId, ...predicate });
      expect(page.items.map((item) => item.subject)).toEqual([message.subject]);
    }
    expect(f.server.commands.slice(start).join('\n')).not.toMatch(
      /BODY\.PEEK|BODY\[/,
    );
    expect(decode).not.toHaveBeenCalled();
  });

  it('rejects stale/missing identities before or after protocol selection, and expires cursors', async () => {
    const f = await fixture();
    const { id: accountId } = await f.connect();
    const page = await f.service.list({ accountId, limit: 1 });
    const count = f.server.commands.length;
    await expect(
      f.service.read({ accountId, messageId: 'gm1.bad' }),
    ).rejects.toMatchObject({ code: 'MESSAGE_NOT_FOUND' });
    expect(f.server.commands).toHaveLength(count);
    f.server.validity++;
    await expect(
      f.service.read({ accountId, messageId: page.items[0].id }),
    ).rejects.toMatchObject({ code: 'MESSAGE_NOT_FOUND' });
    await expect(
      f.service.list({ accountId, limit: 1, cursor: page.nextCursor! }),
    ).rejects.toMatchObject({ code: 'INVALID_CURSOR' });
    f.server.validity--;
    f.server.mailbox().INBOX.pop();
    await expect(
      f.service.read({ accountId, messageId: page.items[0].id }),
    ).rejects.toMatchObject({ code: 'MESSAGE_NOT_FOUND' });
    await expect(
      f.service.list({ accountId, limit: 1, cursor: page.nextCursor! }),
    ).rejects.toMatchObject({ code: 'INVALID_CURSOR' });
    const next = await f.service.list({ accountId, limit: 1 });
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 301_000);
    await expect(
      f.service.list({ accountId, limit: 1, cursor: next.nextCursor! }),
    ).rejects.toMatchObject({ code: 'INVALID_CURSOR' });
  });

  it('deduplicates search UIDs and preserves reverse UID order even when FETCH returns a different order', async () => {
    const f = await fixture();
    const { id: accountId } = await f.connect();
    f.server.searchResults = () => [9, 30, 30, 50, 50];
    const page = await f.service.search({ accountId, subject: 'scripted' });
    expect(f.server.metadataUids).toEqual([9, 30, 50]);
    expect(
      page.items.map((item) => messageReference(item.id, accountId).uid),
    ).toEqual([50, 30, 9]);
    expect(page.items[0].receivedAt < page.items[2].receivedAt).toBe(true);
    expect(page.nextCursor).toBeNull();
  });

  it('releases account cursors on disconnect and does not restore disposed cursors', async () => {
    const f = await fixture();
    const { id: first } = await f.connect();
    const { id: second } = await f.connect({
      ...setup,
      emailAddress: 'second@gmail.com',
    });
    const a = await f.service.list({ accountId: first, limit: 1 });
    const b = await f.service.list({ accountId: second, limit: 1 });
    await f.service.disconnect({ accountId: first });
    await expect(
      f.connector.list(
        { accountId: first },
        {
          accountId: first,
          limit: 1,
          cursor: a.nextCursor!,
        },
        operation(),
      ),
    ).rejects.toMatchObject({ code: 'INVALID_CURSOR' });
    const c = await f.service.list({
      accountId: second,
      limit: 1,
      cursor: b.nextCursor!,
    });
    expect(c.nextCursor).toEqual(expect.any(String));
    await f.service.dispose();
    const next = await f.reopen();
    await expect(
      next.service.list({ accountId: second, limit: 1, cursor: c.nextCursor! }),
    ).rejects.toMatchObject({ code: 'INVALID_CURSOR' });
  });

  it('fails safely on malformed search, partial fetch, and rate limiting', async () => {
    const f = await fixture();
    const { id: accountId } = await f.connect();
    f.server.malformedSearch = true;
    await expect(f.service.list({ accountId })).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
    });
    f.server.malformedSearch = false;
    f.server.truncateFetch = true;
    await expect(f.service.list({ accountId })).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
    });
    f.server.truncateFetch = false;
    f.server.throttle = true;
    await expect(f.service.list({ accountId })).rejects.toMatchObject({
      code: 'RATE_LIMITED',
    });
  });

  it('distinguishes rejected, unsupported and incomplete searches from empty results', async () => {
    const f = await fixture();
    const { id: accountId } = await f.connect();
    const start = f.server.commands.length;
    const request = { accountId, subject: 'café' };
    for (const [reply, code] of [
      ['NO', 'PROVIDER_ERROR'],
      ['NO [BADCHARSET]', 'UNSUPPORTED_OPERATION'],
      ['OK [MESSAGELIMIT 1]', 'UNSUPPORTED_OPERATION'],
    ] as const) {
      f.server.searchFailure = reply;
      await expect(f.service.search(request)).rejects.toMatchObject({ code });
    }
    f.server.searchFailure = undefined;
    f.server.omitSearchAnswer = true;
    await expect(f.service.search(request)).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
    });
    const transcript = f.server.commands.slice(start);
    expect(transcript.filter((c) => c.includes('UID SEARCH'))).toHaveLength(4);
    expect(transcript.join('\n')).not.toContain('UID FETCH');
    expect(JSON.stringify(f.runs)).not.toContain(f.server.privateFailure);
  });

  it('fails explicitly when SEARCH exceeds the provider response size budget', async () => {
    const f = await fixture();
    const { id: accountId } = await f.connect();
    // 7,000 ten-digit UIDs exceed the 64 KiB wire line limit.
    f.server.searchResults = () =>
      Array.from({ length: 7000 }, (_, i) => 1_000_000_000 + i);
    await expect(
      f.service.search({ accountId, subject: 'scripted', limit: 1 }),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_OPERATION' });
    expect(f.server.commands.join('\n')).not.toContain('UID FETCH');
  });

  it('rejects missing received dates instead of substituting header dates', async () => {
    const f = await fixture();
    const { id: accountId } = await f.connect();
    f.server.omitInternalDate = true;
    await expect(f.service.list({ accountId })).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
    });
  });

  it('measures one search and 300 metadata records across a stable traversal', async () => {
    const f = await fixture();
    const { id: accountId } = await f.connect();
    const seed = f.server.mailbox().INBOX[1];
    f.server.mailbox().INBOX = Array.from({ length: 300 }, (_, i) => ({
      ...seed,
      uid: i + 1,
    }));
    f.server.searchResults = () => f.server.mailbox().INBOX.map((m) => m.uid);
    const decode = vi.spyOn(mail, 'decodeBodyParts');
    const request = { accountId, body: 'Meeting', limit: 10 };
    let cursor: string | null = null;
    const uids: number[] = [];
    let pages = 0;
    do {
      const page = await f.service.search({
        ...request,
        cursor: cursor ?? undefined,
      });
      expect(page.items).toHaveLength(10);
      expect(f.server.metadataUids).toHaveLength(++pages * 10);
      expect(pages).toBeLessThanOrEqual(30);
      uids.push(
        ...page.items.map((item) => messageReference(item.id, accountId).uid),
      );
      cursor = page.nextCursor;
    } while (cursor !== null);

    expect(pages).toBe(30);
    expect(uids).toEqual(Array.from({ length: 300 }, (_, i) => 300 - i));
    expect(new Set(f.server.metadataUids).size).toBe(300);
    expect(
      f.server.commands.filter((c) => c.includes('UID SEARCH')),
    ).toHaveLength(1);
    expect(
      f.server.commands.filter((c) => c.includes('UID FETCH')),
    ).toHaveLength(30);
    expect(f.server.commands.join('\n')).not.toMatch(/BODY\.PEEK|BODY\[/);
    expect(decode).not.toHaveBeenCalled();
  });

  it('handles thousands of provider hits without fetching more than one page', async () => {
    const f = await fixture();
    const { id: accountId } = await f.connect();
    const seed = f.server.mailbox().INBOX[1];
    f.server.mailbox().INBOX = Array.from({ length: 5000 }, (_, i) => ({
      ...seed,
      uid: i + 1,
    }));
    const decode = vi.spyOn(mail, 'decodeBodyParts');
    const page = await f.service.list({ accountId, limit: 51 });
    expect(page.items).toHaveLength(51);
    expect(page.nextCursor).toEqual(expect.any(String));
    expect(f.server.metadataUids).toHaveLength(51);
    expect(
      f.server.commands.filter((c) => c.includes('UID FETCH')),
    ).toHaveLength(3);
    expect(f.server.commands.join('\n')).not.toMatch(/BODY\.PEEK|BODY\[/);
    expect(decode).not.toHaveBeenCalled();
  });

  it('bounds aggregate retained UID bytes and frees space on disconnect', async () => {
    const f = await fixture();
    const { id: accountId } = await f.connect();
    const { id: other } = await f.connect({
      ...setup,
      emailAddress: 'second@gmail.com',
    });
    const seed = f.server.mailbox().INBOX[1];
    const messages = Array.from({ length: 5000 }, (_, i) => ({
      ...seed,
      uid: i + 1,
    }));
    f.server.mailbox().INBOX = messages;
    f.server.mailbox('second@gmail.com').INBOX = messages;
    const request = { accountId, limit: 1 };
    // Each traversal retains 20,000 UID bytes. 52 fit within 1 MiB; 53 do not.
    for (let i = 0; i < 51; i++) {
      expect((await f.service.list(request)).nextCursor).not.toBeNull();
    }
    const otherRequest = { accountId: other, limit: 1 };
    const page = await f.service.list(otherRequest);
    await expect(f.service.list(request)).rejects.toMatchObject({
      code: 'UNSUPPORTED_OPERATION',
    });
    // Continuation reuses the same UID allocation, even at capacity.
    await expect(
      f.service.list({ ...otherRequest, cursor: page.nextCursor! }),
    ).resolves.toMatchObject({ nextCursor: expect.any(String) });
    await f.service.disconnect({ accountId });
    await expect(f.service.list(otherRequest)).resolves.toMatchObject({
      nextCursor: expect.any(String),
    });
  });

  it('stops metadata retrieval at the aggregate received-byte budget', async () => {
    const f = await fixture();
    const { id: accountId } = await f.connect();
    // Each line fits the SDK response ceiling; the total exceeds 8 MiB.
    f.server.fetchPaddingLines = 140;
    await expect(f.service.list({ accountId, limit: 1 })).rejects.toMatchObject(
      { code: 'UNSUPPORTED_OPERATION' },
    );
    expect(
      f.server.commands.filter((c) => c.includes('UID FETCH')),
    ).toHaveLength(1);
  });
});

describe('bounded selective MIME parsing', () => {
  async function messageFixture(
    structure: string,
    parts: Record<string, Buffer>,
  ) {
    const f = await fixture();
    const { id: accountId } = await f.connect();
    const latest = f.server.mailbox().INBOX[0];
    latest.structure = structure;
    latest.parts = parts;
    const { items } = await f.service.list({ accountId });
    const messageId = items.find(
      (item) => messageReference(item.id, accountId).uid === latest.uid,
    )!.id;
    return {
      ...f,
      latest,
      accountId,
      read: () => f.service.read({ accountId, messageId }),
    };
  }

  it('decodes Unicode headers, base64 UTF-8 and quoted-printable legacy charsets', async () => {
    const content = Buffer.from(Buffer.from('Привет café').toString('base64'));
    const f = await messageFixture(
      `("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "BASE64" ${content.length} 1)`,
      { '1': content },
    );
    f.latest.subject = '=?UTF-8?B?0J/RgNC40LLQtdGC?=';
    f.latest.fromName = '=?UTF-8?Q?Ren=C3=A9e?=';
    expect(await f.read()).toMatchObject({
      subject: 'Привет',
      from: { displayName: 'Renée' },
      bodyText: 'Привет café',
    });
    const qp = Buffer.from('caf=E9');
    f.latest.structure = `("TEXT" "PLAIN" ("CHARSET" "ISO-8859-1") NIL NIL "QUOTED-PRINTABLE" ${qp.length} 1)`;
    f.latest.parts = { '1': qp };
    expect((await f.read()).bodyText).toBe('café');
  });

  it('normalizes HTML-only text and links without loading resources or executing markup', async () => {
    const html =
      '<p>Hello <a href="https://example.test/info">details</a></p>' +
      '<img src="https://example.test/private"><script>throw new Error("never")</script>';
    const f = await messageFixture(
      `("TEXT" "HTML" ("CHARSET" "UTF-8") NIL NIL "8BIT" ${Buffer.byteLength(html)} 1)`,
      { '1': Buffer.from(html) },
    );
    const request = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('Unexpected resource fetch'));
    const message = await f.read();
    expect(message.bodyText).toBe('Hello details (https://example.test/info)');
    expect(message.bodyHtml).toBe(html);
    expect(request).not.toHaveBeenCalled();
  });

  it('preserves independent mixed text while preferring plain text inside alternatives', async () => {
    const plain = Buffer.from('Plain alternative');
    const alternative = Buffer.from('<p>HTML alternative</p>');
    const independent = Buffer.from('<p>Additional details</p>');
    const leaf = (type: string, size: number) =>
      `("TEXT" "${type}" NIL NIL NIL "8BIT" ${size} 1)`;
    const f = await messageFixture(
      `((${leaf('PLAIN', plain.length)}${leaf('HTML', alternative.length)} "ALTERNATIVE")` +
        `${leaf('HTML', independent.length)} "MIXED")`,
      { '1.1': plain, '1.2': alternative, '2': independent },
    );
    expect((await f.read()).bodyText).toBe(
      'Plain alternative\nAdditional details',
    );
  });

  it('handles absent optional headers and inline attachment metadata without fetching files', async () => {
    const text = Buffer.from('Body');
    const f = await messageFixture(
      `(("TEXT" "PLAIN" NIL NIL NIL "7BIT" 4 1)` +
        '("IMAGE" "PNG" NIL "<inline>" NIL "BASE64" 500 NIL ("INLINE" NIL)) "RELATED")',
      { '1': text, '2': Buffer.from('must never fetch') },
    );
    f.latest.subject = undefined;
    f.latest.from = undefined;
    f.latest.to = undefined;
    const message = await f.read();
    expect(message).toMatchObject({
      subject: '',
      to: [],
      cc: [],
      bcc: [],
      replyTo: [],
      bodyText: 'Body',
      attachments: [{ filename: '', mimeType: 'image/png' }],
    });
    expect(message.from).toBeUndefined();
    expect(message.attachments[0].sizeBytes).toBeUndefined();
    expect(f.server.commands.join('\n')).not.toContain('BODY.PEEK[2]');
  });

  it.each([
    ['BASE64', '%%%bad%%%'],
    ['QUOTED-PRINTABLE', 'broken=ZZ'],
    ['UNKNOWN', 'hello'],
  ])('rejects malformed or unsupported %s text', async (encoding, value) => {
    const bytes = Buffer.from(value);
    const f = await messageFixture(
      `("TEXT" "PLAIN" NIL NIL NIL "${encoding}" ${bytes.length} 1)`,
      { '1': bytes },
    );
    await expect(f.read()).rejects.toMatchObject({
      code: encoding === 'UNKNOWN' ? 'UNSUPPORTED_OPERATION' : 'PROVIDER_ERROR',
    });
  });

  it('rejects oversized, incomplete, deeply nested and oversized-literal bodies safely', async () => {
    const f = await messageFixture(
      '("TEXT" "PLAIN" NIL NIL NIL "7BIT" 1048577 1)',
      {},
    );
    let count = f.server.commands.length;
    await expect(f.read()).rejects.toMatchObject({
      code: 'UNSUPPORTED_OPERATION',
    });
    expect(f.server.commands.slice(count).join('\n')).not.toContain(
      'BODY.PEEK',
    );
    f.latest.structure = '("TEXT" "PLAIN" NIL NIL NIL "7BIT" 20 1)';
    f.latest.parts = { '1': Buffer.from('short') };
    await expect(f.read()).rejects.toMatchObject({
      code: 'UNSUPPORTED_OPERATION',
    });
    f.server.literalOverflow = true;
    await expect(f.read()).rejects.toMatchObject({
      code: 'UNSUPPORTED_OPERATION',
    });
    f.server.literalOverflow = false;
    f.latest.structure = '("TEXT" "PLAIN" NIL NIL NIL "7BIT" 0 1)';
    for (let i = 0; i < 18; i++)
      f.latest.structure = `(${f.latest.structure} "MIXED")`;
    count = f.server.commands.length;
    await expect(f.read()).rejects.toMatchObject({
      code: 'UNSUPPORTED_OPERATION',
    });
    expect(f.server.commands.slice(count).join('\n')).not.toContain(
      'BODY.PEEK',
    );
  });

  it('rejects HTML depth overflow and unknown charset instead of returning incomplete text', async () => {
    const html = '<div>'.repeat(70) + 'body' + '</div>'.repeat(70);
    const f = await messageFixture(
      `("TEXT" "HTML" NIL NIL NIL "8BIT" ${html.length} 1)`,
      { '1': Buffer.from(html) },
    );
    await expect(f.read()).rejects.toMatchObject({
      code: 'UNSUPPORTED_OPERATION',
    });
    f.latest.structure =
      `(("TEXT" "PLAIN" NIL NIL NIL "8BIT" 4 1)` +
      `("TEXT" "HTML" NIL NIL NIL "8BIT" ${html.length} 1) "ALTERNATIVE")`;
    f.latest.parts = { '1': Buffer.from('body'), '2': Buffer.from(html) };
    await expect(f.read()).rejects.toMatchObject({
      code: 'UNSUPPORTED_OPERATION',
    });
    f.latest.structure =
      '("TEXT" "PLAIN" ("CHARSET" "not-a-charset") NIL NIL "7BIT" 4 1)';
    f.latest.parts = { '1': Buffer.from('body') };
    await expect(f.read()).rejects.toMatchObject({
      code: 'UNSUPPORTED_OPERATION',
    });
  });
});
