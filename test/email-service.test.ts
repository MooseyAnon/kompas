import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EMAIL_ERROR_CODES,
  emailErrorSchema,
  emailMessageSchema,
  emailSummarySchema,
  type EmailMessage,
  type EmailPage,
} from '../src/shared/contracts/email';
import type { EmailOperationContext } from '../src/main/modules/email/connector';
import { EmailService } from '../src/main/modules/email/email.service';
import { EmailError } from '../src/main/modules/email/email.error';
import {
  EmailConnectorRegistry,
  InMemoryEmailAccountRegistry,
} from '../src/main/modules/email/registries';
import type { RecordRunInput } from '../src/main/modules/telemetry/telemetry.service';
import {
  FakeEmailConnector,
  waitForAbort,
} from './fixtures/email/fake-connector';

const services: EmailService[] = [];

function fixture() {
  const alpha = new FakeEmailConnector('alpha');
  const beta = new FakeEmailConnector('beta');
  const connectors = new EmailConnectorRegistry([alpha, beta]);
  const accounts = new InMemoryEmailAccountRegistry();
  const runs: RecordRunInput[] = [];
  const service = new EmailService({
    connectors,
    accounts,
    telemetry: {
      record: (run) => {
        runs.push(run);
      },
    },
    operationTimeoutMs: 100,
    setupTimeoutMs: 200,
  });
  services.push(service);
  const connect = (identity = 'first', connectorId = 'alpha') =>
    service.connect({ connectorId, setup: { identity } });
  return { service, alpha, beta, connectors, accounts, runs, connect };
}

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(
    services.splice(0).map((service) => service.dispose().catch(() => {})),
  );
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

describe('email account routing and lifecycle', () => {
  it('isolates two accounts on one connector and a third on another', async () => {
    const { service, connect, alpha, beta } = fixture();
    const accounts = await Promise.all([
      connect('one'),
      connect('two'),
      connect('three', 'beta'),
    ]);
    expect(await service.listAccounts()).toEqual(accounts);
    for (const account of accounts) {
      const { items } = await service.list({ accountId: account.id });
      expect(items).toHaveLength(3);
      expect(items.every((item) => item.accountId === account.id)).toBe(true);
      expect(
        (await service.read({ accountId: account.id, messageId: items[0].id }))
          .accountId,
      ).toBe(account.id);
    }
    expect(alpha.mailboxes.size).toBe(2);
    expect(beta.mailboxes.size).toBe(1);
    await expect(
      service.connect({ connectorId: 'unknown', setup: {} }),
    ).rejects.toMatchObject({ code: 'CONNECTOR_NOT_FOUND' });
    for (const operation of [
      () => service.status({ accountId: 'unknown' }),
      () => service.testConnection({ accountId: 'unknown' }),
      () => service.disconnect({ accountId: 'unknown' }),
      () => service.listFolders({ accountId: 'unknown' }),
      () => service.read({ accountId: 'unknown', messageId: 'opaque' }),
      () => service.search({ accountId: 'unknown', query: 'x' }),
    ])
      await expect(operation()).rejects.toMatchObject({
        code: 'ACCOUNT_NOT_FOUND',
      });
  });

  it('rejects duplicate connector/account registration without replacement', async () => {
    const { service, connect, connectors, alpha } = fixture();
    expect(() => connectors.register(alpha)).toThrow(EmailError);
    const results = await Promise.allSettled([connect(), connect()]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { code: 'CONFLICT' },
    });
    const original = (await service.listAccounts())[0];
    await expect(connect()).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await service.listAccounts()).toEqual([original]);
    expect(alpha.mailboxes.size).toBe(1);
    expect(alpha.calls.rollback).toBe(2);
  });

  it('rolls back failed and cancelled setup, including partial state', async () => {
    const { service, alpha, connect } = fixture();
    const original = alpha.connect.bind(alpha);
    vi.spyOn(alpha, 'connect').mockImplementation(
      async (account, setup, ctx) => {
        await original(account, setup, ctx);
        throw new Error('SECRET_SETUP_PROVIDER_PAYLOAD');
      },
    );
    await expect(connect()).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
    expect(alpha.mailboxes.size).toBe(0);
    const started = deferred<void>();
    vi.mocked(alpha.connect).mockImplementation(async (account, setup, ctx) => {
      await original(account, setup, ctx);
      started.resolve();
      return waitForAbort(ctx);
    });
    const controller = new AbortController();
    const pending = service.connect(
      { connectorId: 'alpha', setup: { identity: 'cancelled' } },
      { signal: controller.signal },
    );
    const rejected = expect(pending).rejects.toMatchObject({
      code: 'CANCELLED',
    });
    await started.promise;
    controller.abort('SECRET_ABORT_REASON');
    await rejected;
    expect(await service.listAccounts()).toEqual([]);
    expect(alpha.mailboxes.size).toBe(0);
    expect(alpha.calls.rollback).toBe(2);
  });

  it('keeps status cached and distinguishes active connectivity failure', async () => {
    const { service, alpha, connect } = fixture();
    const { id: accountId } = await connect();
    expect(await service.status({ accountId })).toEqual({ state: 'connected' });
    expect(alpha.calls.test).toBe(0);
    vi.spyOn(alpha, 'testConnection').mockRejectedValueOnce(
      new EmailError('AUTHENTICATION_FAILED'),
    );
    await expect(service.testConnection({ accountId })).rejects.toMatchObject({
      code: 'AUTHENTICATION_FAILED',
      retryable: false,
    });
    expect(await service.status({ accountId })).toMatchObject({
      state: 'reauthentication_required',
      failureCategory: 'AUTHENTICATION_FAILED',
    });
    expect(await service.listAccounts()).toHaveLength(1);
    expect(await service.testConnection({ accountId })).toMatchObject({
      state: 'connected',
      lastCheckedAt: expect.any(String),
    });
    expect(await service.status({ accountId })).toMatchObject({
      state: 'connected',
    });
    expect(alpha.calls.test).toBe(1);
  });

  it('records retrieval failures without changing another account status', async () => {
    const { service, alpha, connect } = fixture();
    const { id: accountId } = await connect();
    const other = await connect('other');

    vi.spyOn(alpha, 'list').mockRejectedValueOnce(
      new EmailError('AUTHENTICATION_FAILED'),
    );

    await expect(service.list({ accountId })).rejects.toMatchObject({
      code: 'AUTHENTICATION_FAILED',
    });

    expect(await service.status({ accountId })).toMatchObject({
      state: 'reauthentication_required',
      failureCategory: 'AUTHENTICATION_FAILED',
    });
    expect(await service.status({ accountId: other.id })).toEqual({
      state: 'connected',
    });
  });

  it('retains failed disconnect as discoverable non-usable state with retry', async () => {
    const { service, alpha, connect } = fixture();
    const { id: accountId } = await connect();
    vi.spyOn(alpha, 'disconnect').mockRejectedValueOnce(
      new EmailError('CONNECTION_FAILED'),
    );
    await expect(service.disconnect({ accountId })).rejects.toMatchObject({
      code: 'CONNECTION_FAILED',
      retryable: true,
    });
    expect((await service.listAccounts())[0].status).toMatchObject({
      state: 'unavailable',
      failureCategory: 'CONNECTION_FAILED',
    });
    expect(await service.status({ accountId })).toMatchObject({
      state: 'unavailable',
    });
    await expect(service.list({ accountId })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    await expect(service.testConnection({ accountId })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    await service.disconnect({ accountId });
    expect(await service.listAccounts()).toEqual([]);
  });

  it('blocks new work and suppresses in-flight late results during disconnect', async () => {
    const { service, alpha, connect } = fixture();
    const { id: accountId } = await connect();
    const page = await service.list({ accountId });
    const delayed = deferred<EmailPage>();
    let context: EmailOperationContext | undefined;
    vi.spyOn(alpha, 'list').mockImplementation((_account, _query, ctx) => {
      context = ctx;
      return delayed.promise; // Deliberately uncooperative to prove suppression.
    });
    const pending = service.list({ accountId });
    const rejected = expect(pending).rejects.toMatchObject({
      code: 'CANCELLED',
    });
    const cleanup = deferred<void>();
    vi.spyOn(alpha, 'disconnect').mockReturnValueOnce(cleanup.promise);
    const disconnect = service.disconnect({ accountId });
    await expect(service.listFolders({ accountId })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    await expect(service.disconnect({ accountId })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect(context?.signal.aborted).toBe(true);
    cleanup.resolve();
    await disconnect;
    delayed.resolve(page);
    await rejected;
    expect(await service.listAccounts()).toEqual([]);
    await expect(
      service.read({ accountId, messageId: page.items[0].id }),
    ).rejects.toMatchObject({ code: 'ACCOUNT_NOT_FOUND' });
  });

  it('disposes once, cancels work, releases all connectors and preserves registrations', async () => {
    const { service, alpha, beta, accounts, connect } = fixture();
    const { id: accountId } = await connect();
    vi.spyOn(alpha, 'list').mockImplementation((_account, _query, ctx) =>
      waitForAbort(ctx),
    );
    const pending = service.list({ accountId });
    const cancelled = expect(pending).rejects.toMatchObject({
      code: 'CANCELLED',
    });
    const first = service.dispose();
    expect(service.dispose()).toBe(first);
    await first;
    await cancelled;
    expect(alpha.calls.dispose).toBe(1);
    expect(beta.calls.dispose).toBe(1);
    expect(alpha.calls.disconnect).toBe(0);
    expect(accounts.list()).toHaveLength(1);
    expect(alpha.mailboxes.size).toBe(1);
    await expect(service.listAccounts()).rejects.toMatchObject({
      code: 'CANCELLED',
    });
    await expect(connect('late')).rejects.toMatchObject({ code: 'CANCELLED' });
  });
});

describe('email validation and connector boundary', () => {
  it('fails explicitly for references that become stale after listing', async () => {
    const { service, alpha, connect } = fixture();
    const { id: accountId } = await connect();
    const page = await service.list({ accountId, limit: 1 });
    const mailbox = alpha.mailboxes.get(accountId)!;
    mailbox.messages = mailbox.messages.filter(
      (m) => m.id !== page.items[0].id,
    );
    await expect(
      service.read({ accountId, messageId: page.items[0].id }),
    ).rejects.toMatchObject({ code: 'MESSAGE_NOT_FOUND' });
    alpha.cursors.clear();
    await expect(
      service.list({ accountId, limit: 1, cursor: page.nextCursor! }),
    ).rejects.toMatchObject({ code: 'INVALID_CURSOR' });
  });

  it('normalises missing response collections through public entry points', async () => {
    const { service, alpha, connect } = fixture();
    const { id: accountId } = await connect();
    vi.spyOn(alpha, 'list').mockResolvedValueOnce({
      nextCursor: null,
    } as EmailPage);
    expect(await service.list({ accountId })).toEqual({
      items: [],
      nextCursor: null,
    });
    vi.spyOn(alpha, 'read').mockResolvedValueOnce({
      id: 'opaque',
      accountId,
      subject: '',
      bodyText: '',
      receivedAt: '2026-01-01T00:00:00Z',
      isRead: false,
    } as EmailMessage);
    expect(await service.read({ accountId, messageId: 'opaque' })).toEqual({
      id: 'opaque',
      accountId,
      subject: '',
      bodyText: '',
      receivedAt: '2026-01-01T00:00:00.000Z',
      isRead: false,
      folderIds: [],
      to: [],
      cc: [],
      bcc: [],
      replyTo: [],
      attachments: [],
    });
  });

  it('validates search responses, message bodies and attachment metadata', async () => {
    const { service, alpha, connect } = fixture();
    const { id: accountId } = await connect();
    const page = await service.list({ accountId });
    vi.spyOn(alpha, 'search').mockResolvedValueOnce({
      items: [{ ...page.items[0], accountId: 'other' }],
      nextCursor: null,
    });
    await expect(
      service.search({ accountId, query: 'Interview' }),
    ).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
    const message = await service.read({
      accountId,
      messageId: page.items[0].id,
    });
    const read = vi.spyOn(alpha, 'read');
    for (const result of [
      { ...message, bodyText: undefined },
      { ...message, attachments: [{ id: 'x', filename: 'x', sizeBytes: -1 }] },
      {
        ...message,
        attachments: [{ id: 'x', filename: 'x', content: 'secret' }],
      },
    ]) {
      read.mockResolvedValueOnce(result as EmailMessage);
      await expect(
        service.read({ accountId, messageId: message.id }),
      ).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
    }
  });

  it('rejects malformed envelopes, ranges, limits and non-substantive search', async () => {
    const { service, connect } = fixture();
    const { id: accountId } = await connect();
    const invalid: unknown[] = [
      null,
      {},
      { accountId: '' },
      { accountId: ' ' },
      { accountId, folderId: '' },
      { accountId, cursor: '' },
      { accountId, limit: 0 },
      { accountId, limit: 101 },
      { accountId, limit: 1.5 },
      { accountId, limit: '2' },
      { accountId, receivedAfter: '2026-01-01T00:00:00' },
      { accountId, receivedBefore: 'not-a-date' },
      { accountId, receivedAfter: '2026-02-30T00:00:00Z' },
      {
        accountId,
        receivedAfter: '2026-02-01T00:00:00Z',
        receivedBefore: '2026-01-01T00:00:00Z',
      },
      {
        accountId,
        receivedAfter: '2026-01-01T01:00:00+01:00',
        receivedBefore: '2026-01-01T00:00:00Z',
      },
      { accountId, allMail: true },
    ];
    for (const request of invalid) {
      await expect(service.list(request as never)).rejects.toMatchObject({
        code: 'INVALID_QUERY',
      });
    }
    for (const request of [
      { accountId },
      { accountId, limit: 2, cursor: 'x' },
      { accountId, subject: ' ' },
      { accountId, query: '' },
    ]) {
      await expect(service.search(request)).rejects.toMatchObject({
        code: 'INVALID_QUERY',
      });
    }
    await expect(
      service.connect({ connectorId: ' ', setup: {} }),
    ).rejects.toMatchObject({ code: 'INVALID_QUERY' });
    await expect(
      service.read({ accountId, messageId: '' }),
    ).rejects.toMatchObject({ code: 'INVALID_QUERY' });
    await expect(service.disconnect({} as never)).rejects.toMatchObject({
      code: 'INVALID_QUERY',
    });
  });

  it('passes UTC-normalised bounds and opaque input unchanged to connectors', async () => {
    const { service, alpha, connect } = fixture();
    const { id: accountId } = await connect();
    const spy = vi.spyOn(alpha, 'list');
    await service.list({
      accountId,
      receivedAfter: '2026-01-02T13:00:00+01:00',
    });
    expect(spy.mock.calls[0][1]).toEqual({
      accountId,
      limit: 50,
      receivedAfter: '2026-01-02T12:00:00.000Z',
    });
    await expect(
      service.list({ accountId, folderId: ' opaque / folder ' }),
    ).rejects.toMatchObject({ code: 'FOLDER_NOT_FOUND' });
    expect(spy.mock.calls[1][1].folderId).toBe(' opaque / folder ');
    expect(spy.mock.calls[0][2]).toMatchObject({
      deadline: expect.any(Number),
      signal: expect.any(AbortSignal),
    });
  });

  it('preserves connector order and passes through empty pages with continuation', async () => {
    const { service, alpha, connect } = fixture();
    const { id: accountId } = await connect();
    const page = await service.list({ accountId });
    const items = [...page.items].sort((a, b) =>
      a.receivedAt.localeCompare(b.receivedAt),
    );
    const list = vi.spyOn(alpha, 'list');
    list.mockResolvedValueOnce({ items, nextCursor: 'opaque' });
    list.mockResolvedValueOnce({ items: [], nextCursor: 'next' });
    await expect(service.list({ accountId })).resolves.toEqual({
      items,
      nextCursor: 'opaque',
    });
    await expect(
      service.list({ accountId, cursor: 'opaque' }),
    ).resolves.toEqual({ items: [], nextCursor: 'next' });
  });

  it('rejects malformed, oversized and wrong-account responses', async () => {
    const { service, alpha, connect } = fixture();
    const { id: accountId } = await connect();
    const page = await service.list({ accountId });
    const list = vi.spyOn(alpha, 'list');
    const malformed: unknown[] = [
      { items: [], nextCursor: '' },
      { items: [{ ...page.items[0], accountId: 'other' }], nextCursor: null },
      {
        items: [{ ...page.items[0], receivedAt: 'bad-date' }],
        nextCursor: null,
      },
      {
        items: [{ ...page.items[0], bodyText: 'BODY_SENTINEL' }],
        nextCursor: null,
      },
      { items: page.items.slice(0, 2), nextCursor: null },
    ];
    for (const result of malformed) {
      list.mockResolvedValueOnce(result as EmailPage);
      await expect(service.list({ accountId, limit: 1 })).rejects.toMatchObject(
        { code: 'PROVIDER_ERROR' },
      );
    }
    const message = await service.read({
      accountId,
      messageId: page.items[0].id,
    });
    vi.spyOn(alpha, 'read').mockResolvedValueOnce({
      ...message,
      accountId: 'wrong',
    });
    await expect(
      service.read({ accountId, messageId: message.id }),
    ).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
    vi.spyOn(alpha, 'listFolders').mockResolvedValueOnce([
      { id: '', name: 'bad', selectable: true },
    ]);
    await expect(service.listFolders({ accountId })).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
    });
    vi.spyOn(alpha, 'testConnection').mockResolvedValueOnce({
      state: 'unavailable',
    });
    await expect(service.testConnection({ accountId })).rejects.toMatchObject({
      code: 'CONNECTION_FAILED',
    });
  });

  it('rejects malformed connection metadata and cleans provisional state', async () => {
    const { service, alpha, connect } = fixture();
    const original = alpha.connect.bind(alpha);
    vi.spyOn(alpha, 'connect').mockImplementation(async (...args) => ({
      ...(await original(...args)),
      password: 'SETUP_SECRET',
    }));
    await expect(connect()).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
    expect(alpha.mailboxes.size).toBe(0);
    expect(await service.listAccounts()).toEqual([]);
  });

  it('normalises absent collections without inventing optional metadata', () => {
    const summary = {
      id: 'opaque',
      accountId: 'a',
      subject: '',
      receivedAt: '2026-01-01T00:00:00+01:00',
      isRead: false,
    };
    expect(emailSummarySchema.parse(summary)).toEqual({
      ...summary,
      receivedAt: '2025-12-31T23:00:00.000Z',
      folderIds: [],
      to: [],
    });
    const message = emailMessageSchema.parse({ ...summary, bodyText: '' });
    expect(message).toMatchObject({
      cc: [],
      bcc: [],
      replyTo: [],
      attachments: [],
    });
    expect(message).not.toHaveProperty('bodyHtml');
    expect(message).not.toHaveProperty('from');
  });

  it('reports unsupported constraints instead of broadening or falling back', async () => {
    const { service, connectors, connect, beta } = fixture();
    connectors.register(new FakeEmailConnector('limited', false));
    const { id: accountId } = await connect('limited-account', 'limited');
    await expect(
      service.search({ accountId, body: 'portfolio' }),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_OPERATION' });
    expect(beta.calls.connect).toBe(0);
    expect((await service.list({ accountId })).items).toHaveLength(3);
  });
});

describe('email budgets, late completion and privacy', () => {
  it('cleans setup that rejects after cancellation and a late side effect', async () => {
    const { service, alpha } = fixture();
    const finish = deferred<void>();
    const original = alpha.connect.bind(alpha);
    vi.spyOn(alpha, 'connect').mockImplementation(
      async (account, setup, ctx) => {
        await finish.promise;
        await original(account, setup, {
          ...ctx,
          signal: new AbortController().signal,
        });
        throw new Error('LATE_SETUP_SECRET');
      },
    );
    const controller = new AbortController();
    const pending = service.connect(
      { connectorId: 'alpha', setup: { identity: 'late-rejection' } },
      { signal: controller.signal },
    );
    const checked = expect(pending).rejects.toMatchObject({
      code: 'CANCELLED',
    });
    controller.abort();
    await checked;
    finish.resolve();
    await vi.waitFor(() => expect(alpha.calls.rollback).toBe(2));
    expect(alpha.mailboxes.size).toBe(0);
    expect(await service.listAccounts()).toEqual([]);
  });

  it('bounds failed setup rollback and records cleanup failure safely', async () => {
    vi.useFakeTimers();
    const { service, alpha, runs, connect } = fixture();
    vi.spyOn(alpha, 'connect').mockRejectedValue(
      new Error('PRIVATE_SETUP_ERROR'),
    );
    vi.spyOn(alpha, 'abortConnect').mockImplementation((_account, ctx) =>
      waitForAbort(ctx),
    );
    const pending = connect();
    const checked = expect(pending).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
    });
    await vi.advanceTimersByTimeAsync(100);
    await checked;
    expect(await service.listAccounts()).toEqual([]);
    expect(runs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          operation: 'accounts.rollback',
          outcome: 'failure',
          errorCode: 'TIMEOUT',
        }),
      ]),
    );
    expect(JSON.stringify(runs)).not.toContain('PRIVATE_SETUP_ERROR');
  });

  it('contains diagnostic sink failures without affecting successful retrieval', async () => {
    const alpha = new FakeEmailConnector('isolated');
    const service = new EmailService({
      connectors: new EmailConnectorRegistry([alpha]),
      telemetry: {
        record: () => {
          throw new Error('diagnostic failure');
        },
      },
    });
    services.push(service);
    const { id: accountId } = await service.connect({
      connectorId: alpha.id,
      setup: { identity: 'sink-test' },
    });
    expect((await service.list({ accountId })).items).toHaveLength(3);
    await service.dispose();
  });

  it('propagates timeout/caller cancellation and suppresses late read completion', async () => {
    vi.useFakeTimers();
    const { service, alpha, connect } = fixture();
    const { id: accountId } = await connect();
    const page = await service.list({ accountId });
    const message = await service.read({
      accountId,
      messageId: page.items[0].id,
    });
    const delayed = deferred<EmailMessage>();
    let context: EmailOperationContext | undefined;
    vi.spyOn(alpha, 'read').mockImplementation((_account, _id, ctx) => {
      context = ctx;
      return delayed.promise;
    });
    const pending = service.read({ accountId, messageId: message.id });
    const timedOut = expect(pending).rejects.toMatchObject({ code: 'TIMEOUT' });
    await vi.advanceTimersByTimeAsync(100);
    await timedOut;
    expect(context?.signal.aborted).toBe(true);
    delayed.resolve(message);
    await Promise.resolve();
    const started = deferred<void>();
    vi.spyOn(alpha, 'list').mockImplementation((_account, _query, ctx) => {
      started.resolve();
      return waitForAbort(ctx);
    });
    const controller = new AbortController();
    const cancelled = service.list(
      { accountId },
      { signal: controller.signal },
    );
    const rejected = expect(cancelled).rejects.toMatchObject({
      code: 'CANCELLED',
    });
    await started.promise;
    controller.abort('PRIVATE_REASON');
    await rejected;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses separate setup budget, rolls back timeout and cleans late setup', async () => {
    vi.useFakeTimers();
    const { service, alpha } = fixture();
    const original = alpha.connect.bind(alpha);
    const finish = deferred<void>();
    vi.spyOn(alpha, 'connect').mockImplementation(
      async (account, setup, ctx) => {
        await finish.promise;
        // Simulate third-party code ignoring the aborted signal.
        return original(account, setup, {
          ...ctx,
          signal: new AbortController().signal,
          deadline: Date.now() + 1000,
        });
      },
    );
    const pending = service.connect({
      connectorId: 'alpha',
      setup: { identity: 'late' },
    });
    let settled = false;
    const checked = expect(pending).rejects.toMatchObject({ code: 'TIMEOUT' });
    void pending.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    await vi.advanceTimersByTimeAsync(100);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    await checked;
    expect(await service.listAccounts()).toEqual([]);
    finish.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(alpha.mailboxes.size).toBe(0);
    expect(alpha.calls.rollback).toBe(2);
  });

  it('honours an earlier caller deadline and pre-cancellation without invoking a connector', async () => {
    vi.useFakeTimers();
    const { service, alpha, connect } = fixture();
    const { id: accountId } = await connect();
    const list = vi
      .spyOn(alpha, 'list')
      .mockImplementation((_a, _q, ctx) => waitForAbort(ctx));
    const timed = service.list({ accountId }, { deadline: Date.now() + 10 });
    const checked = expect(timed).rejects.toMatchObject({ code: 'TIMEOUT' });
    await vi.advanceTimersByTimeAsync(10);
    await checked;
    const controller = new AbortController();
    controller.abort('secret');
    await expect(
      service.list({ accountId }, { signal: controller.signal }),
    ).rejects.toMatchObject({ code: 'CANCELLED' });
    await expect(
      service.list({ accountId }, { deadline: Date.now() - 1 }),
    ).rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('leaves timed-out disconnect non-usable and permits cleanup retry', async () => {
    vi.useFakeTimers();
    const { service, alpha, connect } = fixture();
    const { id: accountId } = await connect();
    const delayed = deferred<void>();
    vi.spyOn(alpha, 'disconnect').mockReturnValueOnce(delayed.promise);
    const pending = service.disconnect({ accountId });
    const checked = expect(pending).rejects.toMatchObject({ code: 'TIMEOUT' });
    await vi.advanceTimersByTimeAsync(100);
    await checked;
    expect(await service.status({ accountId })).toMatchObject({
      state: 'unavailable',
      failureCategory: 'TIMEOUT',
    });
    await expect(service.list({ accountId })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    await service.disconnect({ accountId });
    delayed.resolve();
    expect(await service.listAccounts()).toEqual([]);
  });

  it('bounds disposal and still invokes all connectors when one fails', async () => {
    vi.useFakeTimers();
    const { service, alpha, beta } = fixture();
    vi.spyOn(alpha, 'dispose').mockImplementation(waitForAbort);
    const pending = service.dispose();
    const checked = expect(pending).rejects.toMatchObject({ code: 'TIMEOUT' });
    await vi.advanceTimersByTimeAsync(100);
    await checked;
    expect(beta.calls.dispose).toBe(1);
    expect(alpha.calls.disconnect).toBe(0);
  });

  it('updates active-test status on timeout', async () => {
    vi.useFakeTimers();
    const { service, alpha, connect } = fixture();
    const { id: accountId } = await connect();
    vi.spyOn(alpha, 'testConnection').mockImplementation((_a, ctx) =>
      waitForAbort(ctx),
    );
    const pending = service.testConnection({ accountId });
    const checked = expect(pending).rejects.toMatchObject({ code: 'TIMEOUT' });
    await vi.advanceTimersByTimeAsync(100);
    await checked;
    expect(await service.status({ accountId })).toMatchObject({
      state: 'unavailable',
      failureCategory: 'TIMEOUT',
    });
  });

  it('preserves cached status after retrieval timeout and late failure', async () => {
    vi.useFakeTimers();

    const { service, alpha, connect } = fixture();
    const { id: accountId } = await connect();
    const delayed = deferred<EmailPage>();

    vi.spyOn(alpha, 'list').mockReturnValueOnce(delayed.promise);

    const pending = service.list({ accountId });
    const checked = expect(pending).rejects.toMatchObject({ code: 'TIMEOUT' });

    await vi.advanceTimersByTimeAsync(100);
    await checked;

    expect(await service.status({ accountId })).toEqual({
      state: 'connected',
    });

    delayed.reject(new EmailError('AUTHENTICATION_FAILED'));
    await vi.advanceTimersByTimeAsync(0);

    expect(await service.status({ accountId })).toEqual({
      state: 'connected',
    });
  });

  it('returns fixed safe errors and records only operation, timing, outcome and category', async () => {
    const { service, alpha, runs, connect } = fixture();
    const { id: accountId } = await connect('PRIVATE_MAILBOX');
    await service.search({
      accountId,
      subject: 'PRIVATE_SUBJECT',
      body: 'PRIVATE_BODY',
      query: 'PRIVATE_QUERY',
    });
    const page = await service.list({ accountId, limit: 1 });
    const list = vi.spyOn(alpha, 'list');
    const returned: unknown[] = [];
    for (const code of EMAIL_ERROR_CODES) {
      const error = new EmailError(code, {
        retryable: code === 'PROVIDER_ERROR',
        retryAfterMs: 10,
      });
      error.message = 'RAW_SECRET_PROVIDER_ERROR';
      Object.assign(error, {
        safeMessage: 'RAW_SECRET_PROVIDER_ERROR',
        cause: { token: 'PRIVATE_TOKEN' },
      });
      list.mockRejectedValueOnce(error);
      try {
        await service.list({ accountId, cursor: 'PRIVATE_CURSOR' });
      } catch (safe) {
        expect(safe).toBeInstanceOf(EmailError);
        const e = safe as EmailError;
        expect(
          emailErrorSchema.parse({
            code: e.code,
            safeMessage: e.safeMessage,
            retryable: e.retryable,
            retryAfterMs: e.retryAfterMs,
          }),
        ).toMatchObject({ code });
        returned.push({ ...e, message: e.message });
      }
    }
    expect(returned).toHaveLength(EMAIL_ERROR_CODES.length);
    list.mockRejectedValueOnce(new Error('RAW_SECRET_PROVIDER_ERROR'));
    await expect(service.list({ accountId })).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
      retryable: false,
    });
    const serialized = JSON.stringify({ runs, returned });
    for (const secret of [
      'PRIVATE_MAILBOX',
      'PRIVATE_SUBJECT',
      'PRIVATE_BODY',
      'PRIVATE_QUERY',
      'PRIVATE_TOKEN',
      'PRIVATE_CURSOR',
      'RAW_SECRET_PROVIDER_ERROR',
      accountId,
      page.items[0].id,
      page.nextCursor!,
    ]) {
      expect(serialized).not.toContain(secret);
    }
    expect(runs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          operation: 'list',
          outcome: 'failure',
          durationMs: expect.any(Number),
          errorCode: 'PROVIDER_ERROR',
        }),
        expect.objectContaining({ operation: 'search', outcome: 'success' }),
      ]),
    );
  });
});
