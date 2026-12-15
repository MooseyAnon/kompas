import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../src/main/core/db/database';
import {
  openConnection,
  type SqliteDatabase,
} from '../src/main/core/db/connection';
import { runMigrations } from '../src/main/core/db/migrator';
import { MIGRATIONS } from '../src/main/core/db/migrations';
import { SqliteEmailAccountRegistry } from '../src/main/modules/email/sqlite-account-registry';
import {
  EmailConnectorRegistry,
  type EmailAccountRegistration,
} from '../src/main/modules/email/registries';
import { EmailService } from '../src/main/modules/email/email.service';
import { EmailError } from '../src/main/modules/email/email.error';
import { SecureStorage } from '../src/main/modules/secure-storage/secure-storage';
import { FakeEmailConnector } from './fixtures/email/fake-connector';

const roots: string[] = [];
const databases: SqliteDatabase[] = [];
const services: EmailService[] = [];

function fixture() {
  const dataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'kompas-email-registry-'),
  );
  roots.push(dataDir);
  const file = path.join(dataDir, 'app.sqlite');
  const open = () => {
    const { db } = openDatabase(file);
    databases.push(db);
    return { db, accounts: new SqliteEmailAccountRegistry(db) };
  };
  const secrets = () =>
    SecureStorage.open({
      dataDir,
      protection: {
        mode: 'local-key',
        acknowledgeKeyAndCiphertextPermitDecryption: true,
      },
    });
  return { dataDir, file, open, secrets };
}

function entry(
  id: string,
  connectorId = 'alpha',
  accountKey = id,
): EmailAccountRegistration {
  return {
    account: {
      id,
      connectorId,
      emailAddress: `${accountKey}@example.test`,
      createdAt: '2026-01-01T00:00:00.000Z',
      status: {
        state: 'reauthentication_required',
        failureCategory: 'AUTHENTICATION_FAILED',
      },
    },
    accountKey,
    usable: true,
  };
}

function compose(
  accounts: SqliteEmailAccountRegistry,
  connector = new FakeEmailConnector('alpha'),
) {
  const service = new EmailService({
    accounts,
    connectors: new EmailConnectorRegistry([connector]),
  });
  services.push(service);
  return {
    service,
    connector,
    connect: (identity = 'first') =>
      service.connect({ connectorId: 'alpha', setup: { identity } }),
  };
}

/** Connector-private persistence, deliberately confined to this test boundary. */
async function privateConnector(secrets: SecureStorage) {
  const connector = new FakeEmailConnector('alpha');
  const provisionalIds: string[] = [];
  const connect = connector.connect.bind(connector);
  vi.spyOn(connector, 'connect').mockImplementation(
    async (account, setup, ctx) => {
      provisionalIds.push(account.accountId);
      // A connector-owned known-key index allows recovery without secret listing.
      await secrets.set(
        'test-alpha',
        'pending-setups',
        JSON.stringify(provisionalIds),
      );
      await secrets.set(
        'test-alpha',
        account.accountId,
        'synthetic private credential',
      );
      return connect(account, setup, ctx);
    },
  );
  vi.spyOn(connector, 'abortConnect').mockImplementation(async (account) => {
    await secrets.delete('test-alpha', account.accountId);
    connector.mailboxes.delete(account.accountId);
  });
  vi.spyOn(connector, 'disconnect').mockImplementation(async (account) => {
    await secrets.delete('test-alpha', account.accountId);
    connector.mailboxes.delete(account.accountId);
  });
  return { connector, provisionalIds };
}

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(services.splice(0).map((s) => s.dispose().catch(() => {})));
  vi.restoreAllMocks();
  for (const db of databases.splice(0)) if (db.open) db.close();
  for (const root of roots.splice(0))
    fs.rmSync(root, { recursive: true, force: true });
});

describe('durable email account registry', () => {
  it('migrates a populated prior database transactionally without altering existing data', () => {
    const f = fixture();
    const db = openConnection(f.file);
    databases.push(db);
    runMigrations(
      db,
      MIGRATIONS.filter((m) => m.version <= 25),
    );
    db.prepare(
      "INSERT INTO settings VALUES ('existing', '{\"value\":true}', '2026-01-01')",
    ).run();
    expect(runMigrations(db).appliedVersions).toEqual([26]);
    expect(
      db.prepare("SELECT value_json FROM settings WHERE key='existing'").get(),
    ).toEqual({ value_json: '{"value":true}' });
    expect(new SqliteEmailAccountRegistry(db).list()).toEqual([]);
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(runMigrations(db).appliedVersions).toEqual([]);
  });

  it('restores stable identity, last-known status, usability, insertion order and isolated copies', () => {
    const f = fixture();
    const first = f.open();
    const original = entry('z-first');
    first.accounts.add(original);
    first.accounts.add({ ...entry('a-second'), usable: false });
    original.account.emailAddress = 'mutated@example.test';
    const copy = first.accounts.get('z-first')!;
    copy.account.status.state = 'connected';
    first.accounts.list()[0].accountKey = 'changed';
    expect(first.accounts.get('z-first')).toEqual(entry('z-first'));
    first.db.close();
    const reopened = f.open();
    expect(reopened.accounts.list()).toEqual([
      entry('z-first'),
      { ...entry('a-second'), usable: false },
    ]);
    const { service, connector } = compose(reopened.accounts);
    expect(connector.calls.connect).toBe(0);
    expect(connector.calls.status).toBe(0);
    expect(reopened.accounts.get('z-first')?.account.status.state).toBe(
      'reauthentication_required',
    );
    return expect(service.status({ accountId: 'z-first' })).resolves.toEqual(
      entry('z-first').account.status,
    );
  });

  it('atomically rejects duplicates across connections and preserves independent accounts', async () => {
    const f = fixture();
    const one = f.open();
    const two = f.open();
    const outcomes = await Promise.allSettled([
      Promise.resolve().then(() =>
        one.accounts.add(entry('one', 'alpha', 'same')),
      ),
      Promise.resolve().then(() =>
        two.accounts.add(entry('two', 'alpha', 'same')),
      ),
    ]);
    expect(outcomes.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { code: 'CONFLICT' },
    });
    expect(() => two.accounts.add(entry('one', 'beta'))).toThrow(EmailError);
    two.accounts.add(entry('three', 'beta', 'same'));
    two.accounts.add(entry('four', 'alpha', 'different'));
    expect(() => two.accounts.update(entry('four', 'alpha', 'same'))).toThrow(
      EmailError,
    );
    expect(one.accounts.list().map((r) => r.account.id)).toEqual([
      'one',
      'three',
      'four',
    ]);
    two.accounts.remove('absent');
    expect(() => two.accounts.update(entry('absent'))).toThrow(EmailError);
  });

  it('does not publish rejected writes and fails explicitly on damaged metadata/schema', () => {
    const f = fixture();
    const { db, accounts } = f.open();
    accounts.add(entry('one'));
    db.pragma('query_only = ON');
    expect(() => accounts.add(entry('two'))).toThrow(EmailError);
    expect(() => accounts.update({ ...entry('one'), usable: false })).toThrow(
      EmailError,
    );
    expect(() => accounts.remove('one')).toThrow(EmailError);
    expect(accounts.list()).toEqual([entry('one')]);
    db.close();
    const reopened = f.open();
    expect(reopened.accounts.list()).toEqual([entry('one')]);
    reopened.db
      .prepare(
        'UPDATE email_accounts SET status_json = \'{"state":"invalid"}\'',
      )
      .run();
    expect(() => new SqliteEmailAccountRegistry(reopened.db)).toThrow(
      EmailError,
    );
    expect(
      reopened.db.prepare('SELECT COUNT(*) AS count FROM email_accounts').get(),
    ).toEqual({ count: 1 });
    reopened.db.exec('DROP TABLE email_accounts');
    expect(() => new SqliteEmailAccountRegistry(reopened.db)).toThrow(
      EmailError,
    );
  });
});

describe('durable email lifecycle failures', () => {
  it('keeps independent accounts and rolls back only the duplicate provisional ID', async () => {
    const f = fixture();
    const { accounts } = f.open();
    const secrets = await f.secrets();
    const { connector, provisionalIds } = await privateConnector(secrets);
    const { connect } = compose(accounts, connector);
    const results = await Promise.allSettled([connect(), connect()]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { code: 'CONFLICT' },
    });
    const retained = accounts.list()[0].account.id;
    for (const id of provisionalIds) {
      expect(await secrets.exists('test-alpha', id)).toBe(id === retained);
    }
    await connect('independent');
    expect(f.open().accounts.list()).toHaveLength(2);
  });

  it('never falls back when a restored connector or its credentials are missing', async () => {
    const f = fixture();
    const { accounts } = f.open();
    accounts.add(entry('missing-connector', 'not-installed'));
    accounts.add(entry('missing-private-state'));
    const { service, connector, connect } = compose(f.open().accounts);
    const healthy = await connect('healthy');
    await expect(
      service.list({ accountId: 'missing-connector' }),
    ).rejects.toMatchObject({ code: 'CONNECTOR_NOT_FOUND' });
    await expect(
      service.list({ accountId: 'missing-private-state' }),
    ).rejects.toMatchObject({ code: 'ACCOUNT_NOT_FOUND' });
    expect((await service.list({ accountId: healthy.id })).items).toHaveLength(
      3,
    );
    expect(connector.calls.connect).toBe(1);
    expect(accounts.get('missing-private-state')?.account.status).toEqual(
      entry('missing-private-state').account.status,
    );
  });

  it('rolls back a provisional secret on registration failure and exposes no private state', async () => {
    const f = fixture();
    const { db, accounts } = f.open();
    const secrets = await f.secrets();
    const { connector, provisionalIds } = await privateConnector(secrets);
    const { service, connect } = compose(accounts, connector);
    db.pragma('query_only = ON');
    await expect(connect()).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
    expect(connector.abortConnect).toHaveBeenCalledOnce();
    expect(await secrets.exists('test-alpha', provisionalIds[0])).toBe(false);
    expect(await service.listAccounts()).toEqual([]);
    db.pragma('query_only = OFF');
    const account = await connect('valid');
    const output = JSON.stringify([
      await service.listAccounts(),
      await service.status({ accountId: account.id }),
      accounts.list(),
    ]);
    expect(output.includes('synthetic private credential')).toBe(false);
    expect(Object.keys(account).sort()).toEqual([
      'connectorId',
      'createdAt',
      'displayName',
      'emailAddress',
      'id',
      'status',
    ]);
    db.close();
    expect(f.open().accounts.list()).toHaveLength(1);
    expect(
      fs
        .readFileSync(f.file)
        .includes(Buffer.from('synthetic private credential')),
    ).toBe(false);
  });

  it('preserves a scoped recoverable orphan when provisional rollback fails', async () => {
    const f = fixture();
    const { db, accounts } = f.open();
    const secrets = await f.secrets();
    const { connector } = await privateConnector(secrets);
    vi.mocked(connector.abortConnect).mockRejectedValue(
      new Error('private cleanup failure'),
    );
    const { connect } = compose(accounts, connector);
    await secrets.set('another-integration', 'retained', 'unrelated synthetic');
    db.pragma('query_only = ON');
    await expect(connect()).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
    db.close();
    const reopened = f.open();
    const restoredSecrets = await f.secrets();
    const pending = JSON.parse(
      (await restoredSecrets.get('test-alpha', 'pending-setups'))!,
    ) as string[];
    expect(pending).toHaveLength(1);
    expect(await restoredSecrets.exists('test-alpha', pending[0])).toBe(true);
    // Next-stage connector reconciliation, before admitting any new connects.
    for (const id of pending) {
      if (!reopened.accounts.get(id))
        await restoredSecrets.delete('test-alpha', id);
    }
    expect(await restoredSecrets.exists('test-alpha', pending[0])).toBe(false);
    expect(await restoredSecrets.get('another-integration', 'retained')).toBe(
      'unrelated synthetic',
    );
  });

  it('does no connector cleanup when durable invalidation fails', async () => {
    const f = fixture();
    const { db, accounts } = f.open();
    const secrets = await f.secrets();
    const { connector } = await privateConnector(secrets);
    const { service, connect } = compose(accounts, connector);
    const { id: accountId } = await connect();
    db.pragma('query_only = ON');
    await expect(service.disconnect({ accountId })).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
    });
    expect(connector.disconnect).not.toHaveBeenCalled();
    expect(await secrets.exists('test-alpha', accountId)).toBe(true);
    db.close();
    expect(f.open().accounts.get(accountId)?.usable).toBe(true);
  });

  it('retains durable invalidation through failed cleanup and failed status write, then retries after restart', async () => {
    const f = fixture();
    const { db, accounts } = f.open();
    const secrets = await f.secrets();
    const { connector } = await privateConnector(secrets);
    const { service, connect } = compose(accounts, connector);
    const { id: accountId } = await connect();
    vi.mocked(connector.disconnect).mockImplementationOnce(async () => {
      expect(f.open().accounts.get(accountId)?.usable).toBe(false);
      db.pragma('query_only = ON');
      throw new Error('private cleanup payload');
    });
    await expect(service.disconnect({ accountId })).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
    });
    db.close();
    const reopened = f.open();
    expect(reopened.accounts.get(accountId)?.usable).toBe(false);
    const next = compose(
      reopened.accounts,
      (await privateConnector(await f.secrets())).connector,
    );
    await expect(next.service.list({ accountId })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    await next.service.disconnect({ accountId });
    expect(reopened.accounts.list()).toEqual([]);
    expect(await secrets.exists('test-alpha', accountId)).toBe(false);
  });

  it('retains safe failure status across restart when connector cleanup rejects', async () => {
    const f = fixture();
    const { db, accounts } = f.open();
    const { service, connector, connect } = compose(accounts);
    const { id: accountId } = await connect();
    vi.spyOn(connector, 'disconnect').mockRejectedValueOnce(
      new EmailError('CONNECTION_FAILED'),
    );
    await expect(service.disconnect({ accountId })).rejects.toMatchObject({
      code: 'CONNECTION_FAILED',
    });
    db.close();
    const restored = f.open().accounts.get(accountId)!;
    expect(restored.usable).toBe(false);
    expect(restored.account.status).toMatchObject({
      state: 'unavailable',
      failureCategory: 'CONNECTION_FAILED',
    });
  });

  it('retries after credentials were deleted but metadata removal failed', async () => {
    const f = fixture();
    const { db, accounts } = f.open();
    const secrets = await f.secrets();
    const { connector } = await privateConnector(secrets);
    const { service, connect } = compose(accounts, connector);
    const { id: accountId } = await connect();
    db.exec(`CREATE TRIGGER reject_removal BEFORE DELETE ON email_accounts
      BEGIN SELECT RAISE(ABORT, 'private database payload'); END;`);
    await expect(service.disconnect({ accountId })).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
    });
    expect(await secrets.exists('test-alpha', accountId)).toBe(false);
    db.close();
    const reopened = f.open();
    expect(reopened.accounts.get(accountId)?.usable).toBe(false);
    reopened.db.exec('DROP TRIGGER reject_removal');
    const next = compose(
      reopened.accounts,
      (await privateConnector(await f.secrets())).connector,
    );
    await next.service.disconnect({ accountId });
    expect(f.open().accounts.list()).toEqual([]);
  });

  it('restores interrupted disconnect as non-usable without requiring new authentication', async () => {
    const f = fixture();
    const { db, accounts } = f.open();
    const { service, connector, connect } = compose(accounts);
    const { id: accountId } = await connect();
    vi.spyOn(connector, 'disconnect').mockImplementationOnce(
      () => new Promise(() => {}),
    );
    const pending = service.disconnect({ accountId });
    const failed = expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(accounts.get(accountId)?.usable).toBe(false);
    await service.dispose();
    await failed;
    db.close();
    const next = compose(f.open().accounts);
    expect(next.connector.calls.connect).toBe(0);
    await next.service.disconnect({ accountId });
    expect(f.open().accounts.list()).toEqual([]);
  });

  it('sanitizes status persistence failures and retains credentials if late-connect rollback cannot remove registration', async () => {
    const f = fixture();
    const { db, accounts } = f.open();
    const secrets = await f.secrets();
    const { connector } = await privateConnector(secrets);
    const { service, connect } = compose(accounts, connector);
    const { id: accountId } = await connect();
    db.pragma('query_only = ON');
    await expect(service.testConnection({ accountId })).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
    });
    expect(accounts.get(accountId)?.account.status).toEqual({
      state: 'connected',
    });
    db.pragma('query_only = OFF');
    vi.useFakeTimers();
    const add = accounts.add.bind(accounts);
    vi.spyOn(accounts, 'add').mockImplementationOnce((registration) => {
      add(registration);
      db.pragma('query_only = ON');
      vi.setSystemTime(Date.now() + 200_000);
    });
    await expect(connect('late')).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
    });
    const late = accounts.list().find((r) => r.accountKey === 'late')!;
    expect(await secrets.exists('test-alpha', late.account.id)).toBe(true);
    expect(connector.abortConnect).not.toHaveBeenCalled();
    db.close();
    expect(f.open().accounts.get(late.account.id)).toEqual(late);
  });
});
