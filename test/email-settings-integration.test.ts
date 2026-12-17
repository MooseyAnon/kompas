import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { openStorage } from '../src/main/core/storage';
import { createAppDispatcher } from '../src/main/core/registry';
import {
  finishPendingReset,
  requestStorageReset,
} from '../src/main/core/storage-maintenance';
import { EmailRuntime } from '../src/main/modules/email/composition';
import { SecureStorage } from '../src/main/modules/secure-storage/secure-storage';
import {
  emailAccountSchema,
  emailPageSchema,
} from '../src/shared/contracts/email';
import { ImapFixture } from './fixtures/email/imap-server';

const namespace = 'email.gmail-imap.v1';
const setup = {
  emailAddress: 'first@gmail.com',
  appPassword: 'abcdefghijklmnop',
};
const ownerCleanup: (() => Promise<void>)[] = [];

function fixture(osAvailable = false) {
  const dataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'kompas-email-settings-'),
  );
  const server = new ImapFixture();
  const protector = {
    isAvailable: vi.fn(async () => osAvailable),
    protect: vi.fn(async (key: string) => Buffer.from(key)),
    unprotect: vi.fn(async (key: Buffer): Promise<string> => key.toString()),
  };
  const owners: ReturnType<typeof open>[] = [];

  function open() {
    const storage = openStorage(dataDir);
    const runtime = new EmailRuntime({
      db: storage.db,
      dataDir,
      protector,
      createClient: server.createClient,
    });
    const logFailure = vi.fn();
    const dispatcher = createAppDispatcher(
      {
        email: runtime,
        getAppVersion: () => 'test',
        isStorageReady: () => true,
        storage,
      },
      { logFailure },
    );
    const dispatch = (action: string, payload = {}, version = 1) =>
      dispatcher.dispatch({
        requestId: crypto.randomUUID(),
        module: 'email',
        version,
        action,
        payload,
      });
    const call = async (action: string, payload = {}) => {
      const response = await dispatch(action, payload);
      if (!response.ok) throw Error(response.error.message);
      return response.data;
    };
    return { storage, runtime, logFailure, call, dispatch };
  }

  function reopen() {
    const owner = open();
    owners.push(owner);
    return owner;
  }

  ownerCleanup.push(async () => {
    for (const { runtime, storage } of owners) {
      await runtime.dispose();
      if (storage.db.open) storage.close();
    }
    server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  return { ...reopen(), reopen, dataDir, server, protector };
}

function connectInput(emailAddress = setup.emailAddress) {
  return { connectorId: 'gmail-imap', setup: { ...setup, emailAddress } };
}

afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of ownerCleanup.splice(0)) await cleanup();
});

it('runs the nine operations through the app dispatcher with real Gmail protocol and exact account routing', async () => {
  const f = fixture(true);
  expect(await f.call('settings.info')).toMatchObject({ storage: 'locked' });
  expect(await f.call('accounts.list')).toEqual([]);
  expect(f.protector.isAvailable).not.toHaveBeenCalled();
  expect(f.protector.protect).not.toHaveBeenCalled();
  expect(await f.call('settings.unlock')).toMatchObject({ storage: 'os' });
  expect(await f.call('accounts.list')).toEqual([]);
  expect(f.server.commands).toEqual([]);

  for (const payload of [
    { ...connectInput(), connectorId: 'outlook' },
    { ...connectInput(), setup: { ...setup, host: 'untrusted.test' } },
    {
      ...connectInput(),
      setup: { ...setup, appPassword: 'not a valid app password' },
    },
  ]) {
    expect(await f.dispatch('accounts.connect', payload)).toMatchObject({
      ok: false,
      error: { code: 'INVALID_INPUT' },
    });
  }
  expect(await f.dispatch('accounts.connect', connectInput(), 2)).toMatchObject(
    {
      ok: false,
      error: { code: 'VERSION_UNSUPPORTED' },
    },
  );
  expect(f.server.commands).toEqual([]);

  f.server.authFailure = true;
  const failure = await f.dispatch('accounts.connect', connectInput());
  expect(failure).toMatchObject({
    ok: false,
    error: { code: 'PERMISSION_DENIED' },
  });
  f.server.authFailure = false;
  const first = emailAccountSchema.parse(
    await f.call('accounts.connect', connectInput()),
  );
  const second = emailAccountSchema.parse(
    await f.call('accounts.connect', connectInput('second@gmail.com')),
  );
  expect(await f.dispatch('accounts.connect', connectInput())).toMatchObject({
    ok: false,
    error: { code: 'CONFLICT' },
  });

  const count = f.server.commands.length;
  expect(await f.call('accounts.list')).toEqual([first, second]);
  expect(await f.call('accounts.status', { accountId: first.id })).toEqual(
    first.status,
  );
  expect(f.server.commands).toHaveLength(count);
  expect(await f.call('accounts.test', { accountId: first.id })).toMatchObject({
    state: 'connected',
  });
  expect(await f.call('listFolders', { accountId: first.id })).toEqual(
    expect.arrayContaining([expect.objectContaining({ name: 'Archive' })]),
  );

  const page = emailPageSchema.parse(
    await f.call('list', { accountId: first.id, limit: 1 }),
  );
  expect(page.nextCursor).toBeTruthy();
  expect(
    await f.dispatch('list', {
      accountId: second.id,
      limit: 1,
      cursor: page.nextCursor,
    }),
  ).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
  expect(await f.dispatch('list', { accountId: 'bogus' })).toMatchObject({
    ok: false,
    error: { code: 'NOT_FOUND' },
  });
  expect(await f.dispatch('search', { accountId: first.id })).toMatchObject({
    ok: false,
    error: { code: 'INVALID_INPUT' },
  });
  f.server.searchResults = () => [9];
  const [message] = emailPageSchema.parse(
    await f.call('search', { accountId: first.id, subject: 'Interview next' }),
  ).items;
  expect(message.accountId).toBe(first.id);
  expect(
    await f.dispatch('read', { accountId: second.id, messageId: message.id }),
  ).toMatchObject({ ok: false });
  const read = await f.call('read', {
    accountId: first.id,
    messageId: message.id,
  });
  expect(read).toMatchObject({
    bodyText: 'Bring portfolio',
    isRead: false,
    attachments: [expect.objectContaining({ filename: 'brief.txt' })],
  });
  expect(read).not.toHaveProperty('bodyHtml');

  const diagnostics = JSON.stringify([
    first,
    second,
    failure,
    f.logFailure.mock.calls,
  ]);
  for (const value of [
    setup.appPassword,
    'Bring portfolio',
    f.server.privateFailure,
  ]) {
    expect(diagnostics).not.toContain(value);
  }
  expect(
    await f.call('accounts.disconnect', { accountId: first.id }),
  ).toBeNull();
  expect(await f.call('accounts.list')).toEqual([second]);
  expect(await f.dispatch('list', { accountId: first.id })).toMatchObject({
    ok: false,
    error: { code: 'NOT_FOUND' },
  });
});

it('opts into fresh local-key storage and restores it without login; an inaccessible OS store never offers a downgrade', async () => {
  const f = fixture();
  expect(await f.call('settings.unlock')).toMatchObject({
    storage: 'local-choice',
  });
  expect(
    await f.dispatch('settings.acceptLocalKey', {
      acknowledgeKeyAndCiphertextPermitDecryption: false,
    }),
  ).toMatchObject({ ok: false });
  expect(await f.dispatch('accounts.connect', connectInput())).toMatchObject({
    ok: false,
  });
  expect(
    await f.call('settings.acceptLocalKey', {
      acknowledgeKeyAndCiphertextPermitDecryption: true,
    }),
  ).toMatchObject({ storage: 'local-key' });
  const account = await f.call('accounts.connect', connectInput());
  await f.runtime.dispose();
  f.storage.close();

  const count = f.server.commands.length;
  const restored = f.reopen();
  expect(await restored.call('settings.unlock')).toMatchObject({
    storage: 'local-key',
  });
  expect(await restored.call('accounts.list')).toEqual([account]);
  expect(f.server.commands).toHaveLength(count);
  const { id: accountId } = emailAccountSchema.parse(account);
  expect(await restored.call('accounts.test', { accountId })).toMatchObject({
    state: 'connected',
  });

  const protectedStore = fixture(true);
  await protectedStore.call('settings.unlock');
  const saved = await protectedStore.call('accounts.connect', connectInput());
  await protectedStore.runtime.dispose();
  protectedStore.storage.close();
  protectedStore.protector.isAvailable.mockResolvedValue(false);
  protectedStore.protector.isAvailable.mockClear();
  protectedStore.protector.unprotect.mockClear();
  const locked = protectedStore.reopen();
  const keyPath = path.join(
    protectedStore.dataDir,
    'secure-storage',
    'keys',
    'master.json',
  );
  const key = fs.readFileSync(keyPath);
  expect(await locked.call('settings.info')).toMatchObject({
    storage: 'locked',
  });
  expect(await locked.call('accounts.list')).toEqual([saved]);
  expect(protectedStore.protector.isAvailable).not.toHaveBeenCalled();
  expect(protectedStore.protector.unprotect).not.toHaveBeenCalled();
  expect(await locked.call('settings.unlock')).toMatchObject({
    storage: 'unavailable',
  });
  expect(await locked.call('accounts.list')).toEqual([saved]);
  expect(
    await locked.dispatch('settings.acceptLocalKey', {
      acknowledgeKeyAndCiphertextPermitDecryption: true,
    }),
  ).toMatchObject({ ok: false });
  expect(fs.readFileSync(keyPath)).toEqual(key);
  protectedStore.protector.isAvailable.mockResolvedValue(true);
  expect(await locked.call('settings.unlock')).toMatchObject({ storage: 'os' });
});

it('keeps registry errors out of startup and refuses reset when cleanup cannot run', async (): Promise<void> => {
  const f = fixture(true);
  f.storage.db.exec('DROP TABLE email_accounts');
  await f.runtime.dispose();
  f.storage.close();

  const reopened = f.reopen();
  expect(await reopened.dispatch('accounts.list')).toMatchObject({ ok: false });
  expect(f.protector.isAvailable).not.toHaveBeenCalled();
  await expect(reopened.runtime.reset()).rejects.toMatchObject({
    code: 'IO_ERROR',
    message: expect.stringContaining('Email cleanup did not finish'),
  });
});

it('cancels setup over IPC, then full reset quiesces retrieval and preserves unrelated namespaces and the key', async () => {
  const f = fixture(true);
  await f.call('settings.unlock');
  const { id: first } = emailAccountSchema.parse(
    await f.call('accounts.connect', connectInput()),
  );
  const { id: second } = emailAccountSchema.parse(
    await f.call('accounts.connect', connectInput('second@gmail.com')),
  );
  const secrets = (await SecureStorage.restore(f.dataDir, f.protector))!;
  await secrets.set('other.integration', first, 'keep');
  await secrets.set('another.integration', second, 'also keep');

  f.server.hang = /LOGIN/;
  const operationId = crypto.randomUUID();
  const connecting = f.dispatch('accounts.connect', {
    ...connectInput('cancel@gmail.com'),
    operationId,
  });
  await vi.waitFor(() => expect(f.server.sockets.size).toBe(1));
  await f.call('accounts.cancelConnect', { operationId });
  expect(await connecting).toMatchObject({
    ok: false,
    error: { message: expect.stringContaining('cancelled') },
  });
  expect(await f.call('accounts.list')).toHaveLength(2);
  await vi.waitFor(() => expect(f.server.sockets.size).toBe(0));
  f.server.hang = /EXAMINE/;
  const seen = f.server.commands.length;
  const work = f.dispatch('list', { accountId: first });
  await vi.waitFor(() =>
    expect(f.server.commands.slice(seen)).toEqual(
      expect.arrayContaining([expect.stringContaining('EXAMINE')]),
    ),
  );
  await f.runtime.reset();
  expect(await work).toMatchObject({ ok: false });
  await vi.waitFor(() => expect(f.server.sockets.size).toBe(0));

  requestStorageReset(f.dataDir);
  f.storage.close();
  expect(finishPendingReset(f.dataDir)).toBe(true);
  const restored = f.reopen();
  expect(await restored.call('accounts.list')).toEqual([]);
  expect(await secrets.get(namespace, first)).toBeUndefined();
  expect(await secrets.get(namespace, second)).toBeUndefined();
  expect(await secrets.get(namespace, 'pending-setups')).toBeUndefined();
  expect(await secrets.get('other.integration', first)).toBe('keep');
  expect(await secrets.get('another.integration', second)).toBe('also keep');
  expect(f.protector.protect).toHaveBeenCalledTimes(1);
});

it('reports failed credential deletion, keeps unremoved registrations and makes cleanup retryable after restart', async () => {
  const f = fixture(true);
  await f.call('settings.unlock');
  const { id } = emailAccountSchema.parse(
    await f.call('accounts.connect', connectInput()),
  );
  const remove = vi
    .spyOn(SecureStorage.prototype, 'delete')
    .mockRejectedValue(new Error('private storage failure'));
  expect(
    await f.dispatch('accounts.disconnect', { accountId: id }),
  ).toMatchObject({ ok: false });
  expect(await f.call('settings.info')).toMatchObject({
    cleanupPendingAccountIds: [id],
  });
  expect(await f.dispatch('list', { accountId: id })).toMatchObject({
    ok: false,
  });
  await expect(f.runtime.reset()).rejects.toMatchObject({
    code: 'IO_ERROR',
    message: expect.stringContaining('Email cleanup did not finish'),
  });
  expect(finishPendingReset(f.dataDir)).toBe(false);
  f.storage.close();
  remove.mockRestore();

  const restored = f.reopen();
  expect(await restored.call('settings.info')).toMatchObject({
    cleanupPendingAccountIds: [id],
  });
  expect(await restored.call('accounts.list')).toEqual([
    expect.objectContaining({ id }),
  ]);
  await restored.call('settings.unlock');
  expect(
    await restored.call('accounts.disconnect', { accountId: id }),
  ).toBeNull();
  expect(await restored.call('accounts.list')).toEqual([]);
});
