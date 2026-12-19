import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import {
  PublicClientApplication,
  InteractionRequiredAuthError,
} from '@azure/msal-node';
import { OutlookAuth } from '../src/main/modules/email/outlook-graph/auth';
import { OutlookGraphConnector } from '../src/main/modules/email/outlook-graph/outlook-graph';
import { EmailService } from '../src/main/modules/email/email.service';
import { EmailConnectorRegistry } from '../src/main/modules/email/registries';
import { InMemoryEmailAccountRegistry } from '../src/main/modules/email/registries';
import { SecureStorage } from '../src/main/modules/secure-storage/secure-storage';

const clientId = '11111111-1111-4111-8111-111111111111'; // offline only
const namespace = 'outlook-graph';
const localFetch = globalThis.fetch;
const roots: string[] = [];
const ctx = (controller = new AbortController(), ms = 5000) => ({
  signal: controller.signal,
  deadline: Date.now() + ms,
});
const encoded = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

async function fixture() {
  const dataDir = mkdtempSync(join(tmpdir(), 'kompas-outlook-'));
  roots.push(dataDir);
  const storage = () =>
    SecureStorage.open({
      dataDir,
      protection: {
        mode: 'local-key',
        acknowledgeKeyAndCiphertextPermitDecryption: true,
      },
    });
  const secrets = await storage();
  const accounts = new InMemoryEmailAccountRegistry();
  const id = randomUUID();
  const tid = randomUUID();
  const host = 'login.microsoftonline.com';
  const issuer = `https://${host}/common`;
  const flow = {
    uid: randomUUID(),
    redirect: '',
    state: '',
    nonce: '',
    challenge: '',
    form: 'code=synthetic',
    inbox: 200,
  };
  const openBrowser = vi.fn(async (url: string) => {
    const auth = new URL(url);
    const params = auth.searchParams;
    flow.redirect = params.get('redirect_uri')!;
    flow.state = params.get('state')!;
    flow.nonce = params.get('nonce')!;
    flow.challenge = params.get('code_challenge')!;
    if (!flow.form) return;
    const body = new URLSearchParams(flow.form);
    if (!body.has('state')) body.set('state', flow.state);
    await localFetch(flow.redirect, { method: 'POST', body });
  });

  const exchanges: URLSearchParams[] = [];
  const transport = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.hostname === host) {
      if (url.pathname.includes('discovery/instance'))
        return Response.json({
          tenant_discovery_endpoint:
            issuer + '/v2.0/.well-known/openid-configuration',
          metadata: [
            { preferred_network: host, preferred_cache: host, aliases: [host] },
          ],
        });
      if (url.pathname.includes('openid-configuration'))
        return Response.json({
          issuer: issuer + '/v2.0',
          authorization_endpoint: issuer + '/oauth2/v2.0/authorize',
          token_endpoint: issuer + '/oauth2/v2.0/token',
          end_session_endpoint: issuer + '/oauth2/v2.0/logout',
          jwks_uri: issuer + '/discovery/v2.0/keys',
        });
      if (url.pathname.endsWith('/token')) {
        const body = new URLSearchParams(String(init?.body));
        exchanges.push(body);
        const uid = body.get('refresh_token')?.split(':')[1] ?? flow.uid;
        const claims = {
          aud: clientId,
          iss: issuer + '/v2.0',
          oid: uid,
          sub: uid,
          tid,
          preferred_username: 'synthetic@example.com',
          nonce: body.has('code') ? flow.nonce : undefined,
          exp: Math.floor(Date.now() / 1000) + 3600,
        };
        return Response.json({
          token_type: 'Bearer',
          scope: 'Mail.Read User.Read',
          expires_in: 3600,
          client_info: encoded({ uid, utid: tid }),
          id_token: `${encoded({ alg: 'RS256' })}.${encoded(claims)}.synthetic`,
          access_token: `access:${uid}`,
          refresh_token: `refresh:${uid}:${exchanges.length}`,
        });
      }
    }
    if (url.hostname === 'graph.microsoft.com') {
      if (url.pathname.endsWith('/inbox'))
        return Response.json({ id: 'folder' }, { status: flow.inbox });
      return Response.json({
        id: flow.uid,
        mail: null,
        userPrincipalName: 'test@example.com',
      });
    }
    throw new Error('Unexpected offline request');
  });
  vi.stubGlobal('fetch', transport);
  const options = { clientId, accounts, secrets, openBrowser };
  const auth = await OutlookAuth.open(options, ctx());
  const register = async (key: string) => {
    const { accountKey, ...metadata } = await auth.prepare(key, ctx());
    accounts.add({
      account: {
        id: key,
        connectorId: namespace,
        createdAt: new Date().toISOString(),
        ...metadata,
      },
      accountKey,
      usable: true,
    });
    return accountKey;
  };
  const reopen = async () => {
    await auth.dispose();
    return OutlookAuth.open({ ...options, secrets: await storage() }, ctx());
  };
  return {
    auth,
    options,
    accounts,
    id,
    secrets,
    flow,
    openBrowser,
    transport,
    exchanges,
    register,
    reopen,
  };
}

it('uses real MSAL PKCE, delegated scopes, minimal Graph GETs and encrypted restart', async () => {
  const f = await fixture();
  await f.register(f.id);
  const url = new URL(f.openBrowser.mock.calls[0][0]);
  expect(url.origin + url.pathname).toBe(
    'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
  );
  const query = url.searchParams;
  expect(query.get('prompt')).toBe('select_account');
  expect(query.get('response_mode')).toBe('form_post');
  expect(query.get('scope')?.split(' ').sort()).toEqual(
    ['Mail.Read', 'User.Read', 'offline_access', 'openid', 'profile'].sort(),
  );
  expect(query.get('code_challenge_method')).toBe('S256');
  expect(f.flow.redirect).toMatch(/^http:\/\/localhost:\d+$/);
  expect(f.flow.state).toBeTruthy();
  expect(f.flow.nonce).toBeTruthy();
  expect(f.exchanges[0].has('client_secret')).toBe(false);
  expect(
    createHash('sha256')
      .update(f.exchanges[0].get('code_verifier')!)
      .digest('base64url'),
  ).toBe(f.flow.challenge);
  expect(f.transport.mock.calls.slice(-2).map(([url]) => url)).toEqual([
    'https://graph.microsoft.com/v1.0/me?$select=id,mail,userPrincipalName',
    'https://graph.microsoft.com/v1.0/me/mailFolders/inbox?$select=id',
  ]);
  expect(f.accounts.get(f.id)?.account.emailAddress).toBe('test@example.com');
  expect(JSON.stringify(f.accounts.list())).not.toMatch(
    /access:|refresh:|synthetic/,
  );
  const calls = f.transport.mock.calls.length;
  const reopened = await f.reopen();
  expect(await reopened.acquire(f.id, ctx())).toBe('access:' + f.flow.uid);
  expect(f.transport).toHaveBeenCalledTimes(calls);
  expect(f.openBrowser).toHaveBeenCalledTimes(1);
});

it('connects through the service, rolls back duplicate and cancelled setup, reopens and retries removal', async () => {
  const f = await fixture();
  const compose = (connector: OutlookGraphConnector) =>
    new EmailService({
      accounts: f.accounts,
      connectors: new EmailConnectorRegistry([connector]),
    });
  const service = compose(new OutlookGraphConnector(f.accounts, f.auth));
  const request = { connectorId: namespace, setup: {} };
  const { id: accountId } = await service.connect(request);
  const remove = vi.spyOn(f.secrets, 'delete');
  await expect(service.connect(request)).rejects.toMatchObject({
    code: 'CONFLICT',
  });
  expect(remove).toHaveBeenCalledTimes(1);
  expect(remove.mock.calls[0][1]).not.toBe(accountId);
  f.flow.form = '';
  const controller = new AbortController();
  const pending = expect(
    service.connect(request, { signal: controller.signal }),
  ).rejects.toMatchObject({ code: 'CANCELLED' });
  await vi.waitFor(() => expect(f.openBrowser).toHaveBeenCalledTimes(3));
  controller.abort();
  await pending;
  await service.dispose();
  const calls = f.transport.mock.calls.length;
  const reopened = compose(await OutlookGraphConnector.open(f.options, ctx()));
  expect((await reopened.status({ accountId })).state).toBe('connected');
  expect(f.transport).toHaveBeenCalledTimes(calls);
  await reopened.testConnection({ accountId });
  expect(f.openBrowser).toHaveBeenCalledTimes(3);
  vi.spyOn(f.accounts, 'remove').mockImplementationOnce(() => {
    throw Error('storage');
  });
  await expect(reopened.disconnect({ accountId })).rejects.toMatchObject({
    code: 'PROVIDER_ERROR',
  });
  expect(f.accounts.get(accountId)?.usable).toBe(false);
  expect(await f.secrets.exists(namespace, accountId)).toBe(false);
  await reopened.dispose();
  const retry = compose(await OutlookGraphConnector.open(f.options, ctx()));
  await retry.disconnect({ accountId });
  expect(await retry.listAccounts()).toEqual([]);
  await retry.dispose();
});

it('serializes rotating refresh tokens and isolates accounts on disconnect', async () => {
  const f = await fixture();
  const first = f.flow.uid;
  const key = await f.register(f.id);
  f.flow.uid = randomUUID();
  const other = randomUUID();
  expect(await f.register(other)).not.toBe(key);
  await f.secrets.set('other', f.id, 'preserved');
  const auth = await f.reopen();
  await Promise.all([
    auth.acquire(f.id, ctx(), true),
    auth.acquire(f.id, ctx(), true),
  ]);
  expect(f.exchanges.slice(2).map((body) => body.get('refresh_token'))).toEqual(
    [`refresh:${first}:1`, `refresh:${first}:3`],
  );
  expect(await f.secrets.get(namespace, f.id)).toContain(`refresh:${first}:4`);
  const entry = f.accounts.get(f.id)!;
  await expect(auth.disconnect(f.id, ctx())).rejects.toMatchObject({
    code: 'CONFLICT',
  });
  f.accounts.update({ ...entry, usable: false });
  await auth.disconnect(f.id, ctx());
  expect(await f.secrets.get(namespace, f.id)).toBeUndefined();
  expect(await f.secrets.get('other', f.id)).toBe('preserved');
  expect(await auth.acquire(other, ctx())).toBe(`access:${f.flow.uid}`);
});

it('rolls back only the provisional duplicate and reconciles abandoned setup on reopen', async () => {
  const f = await fixture();
  await f.register(f.id);
  const duplicate = randomUUID();
  await expect(f.register(duplicate)).rejects.toMatchObject({
    code: 'CONFLICT',
  });
  await f.auth.rollback(duplicate, ctx());
  await f.auth.rollback(duplicate, ctx());
  await f.auth.rollback(f.id, ctx());
  expect(await f.secrets.exists(namespace, duplicate)).toBe(false);
  const orphan = randomUUID();
  await f.auth.prepare(orphan, ctx());
  const restored = await f.reopen();
  expect(await f.secrets.exists(namespace, orphan)).toBe(false);
  expect(await restored.acquire(f.id, ctx())).toBe(`access:${f.flow.uid}`);
});

it.each(['missing', 'malformed', 'wrong account', 'interaction'])(
  'fails closed without UI: %s',
  async (scenario) => {
    const f = await fixture();
    await f.register(f.id);
    const silent = vi.spyOn(
      PublicClientApplication.prototype,
      'acquireTokenSilent',
    );
    if (scenario === 'missing') await f.secrets.delete(namespace, f.id);
    if (scenario === 'malformed') await f.secrets.set(namespace, f.id, '{');
    if (scenario === 'wrong account') {
      const record = JSON.parse((await f.secrets.get(namespace, f.id))!);
      record.binding.localAccountId = randomUUID();
      await f.secrets.set(namespace, f.id, JSON.stringify(record));
    }
    if (scenario === 'interaction')
      silent.mockRejectedValueOnce(
        new InteractionRequiredAuthError(
          'interaction_required',
          'private provider details',
        ),
      );
    await expect(f.auth.acquire(f.id, ctx())).rejects.toMatchObject({
      code: 'AUTHENTICATION_FAILED',
      message: 'Reconnect the email account to continue.',
    });
    expect(silent).toHaveBeenCalledTimes(scenario === 'interaction' ? 1 : 0);
    expect(f.openBrowser).toHaveBeenCalledTimes(1);
  },
);

it.each([
  ['error=access_denied', 'PERMISSION_DENIED'],
  ['code=x&state=wrong', 'PROVIDER_ERROR'],
  ['code=x&code=y', 'PROVIDER_ERROR'],
  ['code=x&error=access_denied', 'PROVIDER_ERROR'],
])('rejects %s before code exchange', async (form, code) => {
  const f = await fixture();
  f.flow.form = form;
  await expect(f.auth.prepare(f.id, ctx())).rejects.toMatchObject({ code });
  expect(f.exchanges).toHaveLength(0);
  await expect(localFetch(f.flow.redirect)).rejects.toThrow();
  expect(await f.secrets.exists(namespace, f.id)).toBe(false);
});

it('requires inbox access and hides storage failures', async () => {
  const f = await fixture();
  f.flow.inbox = 403;
  await expect(f.auth.prepare(f.id, ctx())).rejects.toMatchObject({
    code: 'PERMISSION_DENIED',
  });
  expect(await f.secrets.exists(namespace, f.id)).toBe(false);
  await expect(
    OutlookAuth.open({ ...f.options, clientId: '' }, ctx()),
  ).rejects.toMatchObject({ code: 'INVALID_QUERY' });
  vi.spyOn(f.secrets, 'get').mockRejectedValue(
    new Error('private storage details'),
  );
  await expect(OutlookAuth.open(f.options, ctx())).rejects.toMatchObject({
    code: 'PROVIDER_ERROR',
    message: 'The email connector could not complete the operation.',
  });
});

it.each(['cancel', 'timeout', 'dispose'])(
  'closes a waiting listener on %s',
  async (action) => {
    const f = await fixture();
    f.flow.form = '';
    const controller = new AbortController();
    const pending = expect(
      f.auth.prepare(f.id, ctx(controller, action === 'timeout' ? 500 : 5000)),
    ).rejects.toMatchObject({
      code: action === 'timeout' ? 'TIMEOUT' : 'CANCELLED',
    });
    await vi.waitFor(() => expect(f.flow.redirect).toBeTruthy());
    if (action === 'cancel') controller.abort();
    if (action === 'dispose') await f.auth.dispose();
    await pending;
    await expect(localFetch(f.flow.redirect)).rejects.toThrow();
    expect(await f.secrets.exists(namespace, f.id)).toBe(false);
  },
);

it('ignores a successful SDK exchange settling after cancellation', async () => {
  const f = await fixture();
  const prototype = PublicClientApplication.prototype;
  const original = prototype.acquireTokenByCode;
  const release = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const exchange = vi
    .spyOn(prototype, 'acquireTokenByCode')
    .mockImplementationOnce(
      async function (this: PublicClientApplication, request) {
        const result = await original.call(this, request);
        started.resolve();
        await release.promise;
        return result;
      },
    );
  const controller = new AbortController();
  const pending = f.auth.prepare(f.id, ctx(controller));
  await started.promise;
  controller.abort();
  await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });
  await f.auth.rollback(f.id, ctx());
  release.resolve();
  await exchange.mock.results[0].value;
  expect(await f.secrets.exists(namespace, f.id)).toBe(false);
  expect(
    f.transport.mock.calls.some(([url]) =>
      String(url).includes('graph.microsoft.com'),
    ),
  ).toBe(false);
});
it('rejects an account switch returned by MSAL without saving rotated state', async () => {
  const f = await fixture();
  await f.register(f.id);
  const before = await f.secrets.get(namespace, f.id);
  const prototype = PublicClientApplication.prototype;
  const original = prototype.acquireTokenSilent;
  vi.spyOn(prototype, 'acquireTokenSilent').mockImplementationOnce(
    async function (this: PublicClientApplication, request) {
      const result = await original.call(this, request);
      return {
        ...result,
        account: { ...request.account, tenantId: randomUUID() },
      };
    },
  );
  await expect(f.auth.acquire(f.id, ctx(), true)).rejects.toMatchObject({
    code: 'AUTHENTICATION_FAILED',
  });
  expect(await f.secrets.get(namespace, f.id)).toBe(before);
});

it('queues rollback behind a credential write already in progress at cancellation', async () => {
  const f = await fixture();
  const original = f.secrets.set.bind(f.secrets);
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  vi.spyOn(f.secrets, 'set').mockImplementation(async (ns, id, value) => {
    if (id === f.id) {
      started.resolve();
      await release.promise;
    }
    await original(ns, id, value);
  });
  const controller = new AbortController();
  const pending = f.auth.prepare(f.id, ctx(controller));
  await started.promise;
  controller.abort();
  await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });
  const rollback = f.auth.rollback(f.id, ctx());
  release.resolve();
  await rollback;
  expect(await f.secrets.exists(namespace, f.id)).toBe(false);
});
