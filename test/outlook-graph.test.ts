import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { EmailService } from '../src/main/modules/email/email.service';
import { EmailConnectorRegistry } from '../src/main/modules/email/registries';
import { OutlookGraphConnector } from '../src/main/modules/email/outlook-graph/outlook-graph';
import { runEmailConnectorContract } from './fixtures/email/connector-contract';
import {
  outlook,
  hit,
  detail,
  page,
  translatedPage,
} from './fixtures/email/outlook';

runEmailConnectorContract('Outlook Graph', outlook);

async function start(reply?: Parameters<typeof outlook>[0]) {
  const f = outlook(reply);
  const service = new EmailService({
    accounts: f.accounts,
    connectors: new EmailConnectorRegistry([f.connector]),
  });
  const connect = () =>
    service.connect({ connectorId: f.connector.id, setup: {} });
  const account = await connect();
  return { ...f, accountId: account.id, service, connect };
}

it('distinguishes invalid summaries from folder mismatches', async () => {
  const f = await start(() => page([{ ...hit, parentFolderId: 'other' }]));
  const query = { accountId: f.accountId, folderId: f.inboxId };
  await expect(f.service.list(query)).rejects.toMatchObject({
    code: 'UNSUPPORTED_OPERATION',
  });
  await f.service.dispose();

  const invalid = await start(() => page([{ id: 'incomplete' }]));
  await expect(
    invalid.service.list({ accountId: invalid.accountId }),
  ).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
  await invalid.service.dispose();
});

it('projects only summaries in one folder and delegates matching while filtering one page in UTC', async () => {
  let link = '';
  const f = await start((url, init) => {
    if (url.pathname.endsWith('/translateExchangeIds'))
      return translatedPage(init);
    if (url.href === link) return page([hit]);
    link = url.href + '&$skiptoken=x%2By%3D';
    return page([{ ...hit, receivedDateTime: '2026-01-04T12:00:00Z' }], link);
  });
  const query = {
    accountId: f.accountId,
    folderId: f.inboxId,
    subject: 'Résumé',
    query: 'Other',
    body: 'one two',
    from: 'a+b@x.test',
    to: 'someone',
    receivedAfter: '2026-01-03T13:00:00+01:00',
    receivedBefore: '2026-01-04T12:00:00Z',
  };
  const first = await f.service.search(query);
  expect(first.items).toEqual([]);
  expect(first.nextCursor).not.toContain('http');
  expect(f.requests).toHaveLength(1);
  const second = await f.service.search({
    ...query,
    cursor: first.nextCursor!,
  });
  expect(second.items[0].subject).toBe(hit.subject);
  expect(f.requests[1].url.href).toBe(link);
  expect(f.requests).toHaveLength(3);
  for (const { url, init } of f.requests.slice(0, 2)) {
    expect(url.origin + url.pathname).toBe(
      'https://graph.microsoft.com/v1.0/me/mailFolders/I%3D/messages',
    );
    expect(url.searchParams.get('$search')).toBe(
      '"from:a+b@x.test AND to:someone AND subject:Résumé AND body:\\"one two\\" AND Other"',
    );
    expect(url.searchParams.get('$top')).toBe('50');
    expect(url.searchParams.get('$select')).not.toMatch(
      /body|preview|^attachments|,attachments/i,
    );
    expect(url.searchParams.has('$filter')).toBe(false);
    expect(init).toMatchObject({
      method: 'GET',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${f.accountId}:false`,
      },
    });
    expect(init.headers).not.toHaveProperty('Prefer');
  }
  await f.service.list({
    accountId: f.accountId,
    receivedAfter: query.receivedAfter,
    receivedBefore: query.receivedBefore,
  });
  expect(f.requests[3].url.searchParams.get('$filter')).toBe(
    'receivedDateTime ge 2026-01-03T12:00:00.000Z and receivedDateTime lt 2026-01-04T12:00:00.000Z',
  );
});

it('translates a search page in one batch and opens the same message as list', async () => {
  const f = await start((url) => {
    if (url.pathname.endsWith('/translateExchangeIds'))
      return page([
        { sourceId: 'second', targetId: 'M2' },
        { sourceId: 'first', targetId: hit.id },
      ]);
    if (url.pathname.endsWith('/attachments')) return page([]);
    if (url.pathname.endsWith('/messages/M%2B3%3D'))
      return Response.json(detail);
    if (url.searchParams.has('$search'))
      return page([
        { ...hit, id: 'first' },
        { ...hit, id: 'second' },
      ]);
    return page([hit, { ...hit, id: 'M2' }]);
  });
  const scope = { accountId: f.accountId, folderId: f.inboxId };
  const listed = await f.service.list(scope);
  const found = await f.service.search({ ...scope, query: 'Interview' });
  expect(found.items).toEqual(listed.items);
  expect(f.requests).toHaveLength(3);
  expect(f.requests[0].init.headers).toMatchObject({
    Prefer: 'IdType="ImmutableId"',
  });
  const { url, init } = f.requests[2];
  expect(url.href).toBe(
    'https://graph.microsoft.com/v1.0/me/translateExchangeIds',
  );
  expect(init).toMatchObject({
    method: 'POST',
    redirect: 'error',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${f.accountId}:false`,
    },
  });
  expect(JSON.parse(String(init.body))).toEqual({
    inputIds: ['first', 'second'],
    sourceIdType: 'restId',
    targetIdType: 'restImmutableEntryId',
  });
  const read = await f.service.read({
    accountId: f.accountId,
    messageId: found.items[0].id,
  });
  expect(read.id).toBe(listed.items[0].id);
  await f.service.dispose();
});

it.each([
  ['missing', []],
  ['unknown', [{ sourceId: 'other', targetId: 'M2' }]],
  ['duplicate source', [{ sourceId: 'first', targetId: 'M2' }]],
  ['duplicate target', [{ sourceId: 'second', targetId: 'M1' }]],
  ['invalid target', [{ sourceId: 'second', targetId: '?' }]],
  [
    'conversion error',
    [{ sourceId: 'second', errorDetails: { code: 'ErrorInvalidIdMalformed' } }],
  ],
] as const)(
  'rejects %s translation without publishing partial results',
  async (_, extra) => {
    const f = await start((url) =>
      url.pathname.endsWith('/translateExchangeIds')
        ? page([{ sourceId: 'first', targetId: 'M1' }, ...extra])
        : page([
            { ...hit, id: 'first' },
            { ...hit, id: 'second' },
          ]),
    );
    await expect(
      f.service.search({
        accountId: f.accountId,
        folderId: f.inboxId,
        query: 'Interview',
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
    expect(f.requests).toHaveLength(2);
    await f.service.dispose();
  },
);

it('retries only the translation batch on a 401 with the same IDs', async () => {
  let attempts = 0;
  const f = await start((url, init) => {
    if (url.pathname.endsWith('/messages'))
      return page([{ ...hit, id: `rest-${hit.id}` }]);
    if (++attempts === 1) return new Response(null, { status: 401 });
    return translatedPage(init);
  });
  const found = await f.service.search({
    accountId: f.accountId,
    folderId: f.inboxId,
    query: 'Interview',
  });
  expect(found.items).toHaveLength(1);
  expect(f.requests).toHaveLength(3);
  expect(f.requests[2].init).toMatchObject({
    method: 'POST',
    body: f.requests[1].init.body,
    headers: { Authorization: `Bearer ${f.accountId}:true` },
  });
  await f.service.dispose();
});

it('rejects query syntax, wrong folders and oversized requests without widening', async () => {
  const f = await start(() => page([hit]));
  for (const query of [
    'x OR y',
    'a"b',
    'a\nb',
    '*',
    'from:a',
    'x\\',
    'a'.repeat(513),
  ]) {
    await expect(
      f.service.search({ accountId: f.accountId, query }),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_OPERATION' });
  }
  expect(f.requests).toHaveLength(0);
  await expect(
    f.service.search({
      accountId: f.accountId,
      folderId: f.archiveId,
      query: 'test',
    }),
  ).rejects.toMatchObject({ code: 'UNSUPPORTED_OPERATION' });
  expect(f.requests).toHaveLength(1);
});

it('replays equivalent Graph routes verbatim across three message pages', async () => {
  const links: string[] = [];
  const f = await start((url) => {
    const row = { ...hit, id: `M${links.length}` };
    if (links.length === 2) return page([row]);
    const path =
      links.length === 0
        ? '/v1.0/Me/mailfolders/%49%3d/Messages/'
        : "/v1.0/me/MailFolders('I=')/messages";
    const query = new URLSearchParams(url.search);
    query.set('$skiptoken', `opaque+/${links.length}=`);
    const link = `${url.origin}${path}?${query}`;
    links.push(link);
    return page([row], link);
  });
  const query = { accountId: f.accountId, folderId: f.inboxId, limit: 1 };
  const first = await f.service.list(query);
  const second = await f.service.list({ ...query, cursor: first.nextCursor! });
  const third = await f.service.list({ ...query, cursor: second.nextCursor! });
  expect(third.nextCursor).toBeNull();
  expect(f.requests.slice(1).map(({ url }) => url.href)).toEqual(links);
  await f.service.dispose();
});

it.each([
  '/beta/me/mailFolders/I=/messages',
  '/v1.0/users/other/mailFolders/I=/messages',
  '/v1.0/me/mailFolders/i=/messages',
  "/v1.0/me/mailFolders('A')/messages",
  '/v1.0/me/mailFolders/I%253D/messages',
  '/v1.0/me/mailFolders/I%2F/messages',
  '/v1.0/me/mailFolders/I=/childFolders',
  '/v1.0/me/x/%2e%2e/mailFolders/I=/messages',
  '/v1.0/me/mailFolders/%FF/messages',
])('rejects a changed or ambiguous route %s before replay', async (path) => {
  const f = await start((url) =>
    page([], `${url.origin}${path}${url.search}&$skip=1`),
  );
  await expect(
    f.service.list({ accountId: f.accountId, folderId: f.inboxId }),
  ).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
  expect(f.requests).toHaveLength(1);
  await f.service.dispose();
});

it.each([
  'http://graph.microsoft.com',
  'https://evil.test',
  'https://a@graph.microsoft.com',
  'https://graph.microsoft.com:444',
  'https://graph.microsoft.com/v1.0/me/../../..',
])('rejects continuation authority/path %s', async (origin) => {
  const f = await start((url) =>
    page([], url.href.replace(url.origin, origin) + '&$skip=1'),
  );
  await expect(
    f.service.list({ accountId: f.accountId }),
  ).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
  expect(f.requests).toHaveLength(1);
});

it.each(['$expand=attachments', '$select=body', 'x=%xx', 'x=1#fragment'])(
  'rejects continuation projection changes %s',
  async (param) => {
    const f = await start((url) => page([], url.href + '&$skip=1&' + param));
    await expect(
      f.service.list({ accountId: f.accountId }),
    ).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
  },
);

it('keeps a failed cursor retryable until expiry', async () => {
  let tries = 0;
  const f = await start((url) => {
    if (!tries++) return page([], url.href + '&$skip=8');
    if (tries === 2) throw Error('private token');
    return page([hit]);
  });
  const { accountId } = f;
  const cursor = (await f.service.list({ accountId })).nextCursor!;
  await expect(f.service.list({ accountId, cursor })).rejects.toMatchObject({
    code: 'CONNECTION_FAILED',
    message: 'The email connection failed.',
  });
  expect((await f.service.list({ accountId, cursor })).items).toHaveLength(1);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 360000);
  try {
    await expect(f.service.list({ accountId, cursor })).rejects.toMatchObject({
      code: 'INVALID_CURSOR',
    });
  } finally {
    clock.mockRestore();
  }
});

it.each(['list', 'search'] as const)(
  'pages %s incrementally past 200 and guards the search ceiling',
  async (operation) => {
    const f = await start((url, init) => {
      if (url.pathname.endsWith('/translateExchangeIds'))
        return translatedPage(init);
      const index = Number(url.searchParams.get('$skip') ?? '0');
      url.searchParams.set('$skip', String(index + 100));
      return page(
        Array.from({ length: 100 }, (_, i) => ({
          ...hit,
          id: `m${index + i}`,
        })),
        index === 900 ? undefined : url.href,
      );
    });
    const query = { accountId: f.accountId, folderId: f.inboxId, limit: 100 };
    let cursor: string | undefined;
    const get = () =>
      operation === 'list'
        ? f.service.list({ ...query, cursor })
        : f.service.search({ ...query, cursor, query: 'x' });
    for (let i = 1; i <= 9; i++) {
      const result = await get();
      expect(result.items).toHaveLength(100);
      expect(f.requests).toHaveLength(operation === 'search' ? 2 * i : i);
      cursor = result.nextCursor!;
    }
    if (operation === 'search')
      await expect(get()).rejects.toMatchObject({
        code: 'UNSUPPORTED_OPERATION',
      });
    else expect((await get()).nextCursor).toBeNull();
  },
);

it('reads text safely and requests inline metadata even when hasAttachments is false', async () => {
  const f = await start((url) => {
    if (url.pathname.endsWith('/messages')) return page([hit]);
    if (!url.pathname.endsWith('/attachments'))
      return Response.json({
        ...detail,
        body: {
          contentType: 'html',
          content:
            '<p>A &amp; B</p><script>bad</script><img src="https://evil.test">',
        },
      });
    if (!url.searchParams.has('$skip')) return page([], url.href + '&$skip=1');
    return page([{ id: 'file', name: 'inline.png', isInline: true }]);
  });
  const { accountId } = f;
  const messageId = (await f.service.list({ accountId })).items[0].id;
  expect(await f.service.read({ accountId, messageId })).toMatchObject({
    bodyText: 'A & B',
    attachments: [{ filename: 'inline.png' }],
    isRead: false,
  });
  expect(f.requests).toHaveLength(4);
  expect(f.requests[1].url.pathname).toBe('/v1.0/me/messages/M%2B3%3D');
  expect(f.requests[1].init.headers).toMatchObject({
    Prefer: 'IdType="ImmutableId", outlook.body-content-type="text"',
  });
  for (const { url, init } of f.requests.slice(2)) {
    expect(init.method).toBe('GET');
    expect(url.searchParams.get('$select')).toBe(
      'id,name,contentType,size,isInline',
    );
    expect(url.href).not.toMatch(/expand|contentBytes|value/);
  }
});

it.each([
  ['bad JSON', () => new Response('{')],
  ['bytes', () => new Response('x'.repeat(4194305))],
  ['date', () => page([{ ...hit, receivedDateTime: null }])],
  ['redirect', () => new Response(null, { status: 302 })],
] as const)('fails closed on %s', async (_, response) => {
  const f = await start(response);
  await expect(
    f.service.list({ accountId: f.accountId }),
  ).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
});

it('fails on duplicate hierarchy nodes instead of recursively looping', async () => {
  const node = {
    id: 'I',
    parentFolderId: 'root',
    displayName: 'A',
    childFolderCount: 1,
  };
  const f = await start((url) =>
    url.pathname.endsWith('/mailFolders')
      ? page([node])
      : url.pathname.endsWith('/childFolders')
        ? page([{ ...node, parentFolderId: 'I' }])
        : new Response(null, { status: 404 }),
  );
  await expect(
    f.service.listFolders({ accountId: f.accountId }),
  ).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
  expect(f.requests).toHaveLength(8);
});

it.each(['stale', 'identity', 'body', 'payload', 'limit'])(
  'rejects invalid direct read: %s',
  async (scenario) => {
    const f = await start((url) => {
      if (url.pathname.endsWith('/messages')) return page([hit]);
      if (scenario === 'stale') return new Response(null, { status: 404 });
      if (scenario === 'identity')
        return Response.json({ ...detail, id: 'other' });
      if (scenario === 'body') return Response.json({ ...detail, body: null });
      if (!url.pathname.endsWith('/attachments')) return Response.json(detail);
      if (scenario === 'limit')
        return page(
          Array.from({ length: 501 }, (_, i) => ({
            id: `a${i}`,
            name: 'test',
          })),
        );
      return page([{ id: 'file', name: 'test', contentBytes: 'forbidden' }]);
    });
    const { accountId } = f;
    const messageId = (await f.service.list({ accountId })).items[0].id;
    const code =
      scenario === 'stale'
        ? 'MESSAGE_NOT_FOUND'
        : scenario === 'limit'
          ? 'UNSUPPORTED_OPERATION'
          : 'PROVIDER_ERROR';
    await expect(
      f.service.read({ accountId, messageId }),
    ).rejects.toMatchObject({ code });
  },
);

it('rejects oversized pages and incomplete provider totals', async () => {
  for (const response of [
    page([hit, hit]),
    Response.json({ value: [], '@odata.count': 42 }),
  ]) {
    const f = await start(() => response);
    await expect(
      f.service.list({ accountId: f.accountId, limit: 1 }),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_OPERATION' });
  }
});

it.each([
  [400, 'UNSUPPORTED_OPERATION'],
  [401, 'AUTHENTICATION_FAILED'],
  [403, 'PERMISSION_DENIED'],
  [404, 'FOLDER_NOT_FOUND'],
  [429, 'RATE_LIMITED'],
] as const)('translates %d safely', async (status, code) => {
  const f = await start(
    () => new Response('secret', { status, headers: { 'Retry-After': '3' } }),
  );
  await expect(
    f.service.list({ accountId: f.accountId }),
  ).rejects.toMatchObject({
    code,
    ...(status === 429 ? { retryAfterMs: 3000 } : {}),
  });
  expect(f.requests).toHaveLength(status === 401 ? 2 : 1);
  if (status === 401)
    expect(f.requests[1].init.headers).toMatchObject({
      Authorization: `Bearer ${f.accountId}:true`,
    });
});

it('isolates tokens and aborts in-flight work on disconnect; failed deletion stays retryable', async () => {
  const started = Promise.withResolvers<void>();
  let wait = true;
  const f = await start(async (_, init) => {
    if (wait) {
      started.resolve();
      await new Promise((resolve) =>
        init.signal!.addEventListener('abort', resolve),
      );
    }
    return page([]);
  });
  const { accountId } = f;
  const other = await f.connect();
  const pending = expect(f.service.list({ accountId })).rejects.toMatchObject({
    code: 'CANCELLED',
  });
  await started.promise;
  f.auth.disconnect.mockRejectedValueOnce(Error('storage'));
  await expect(f.service.disconnect({ accountId })).rejects.toMatchObject({
    code: 'PROVIDER_ERROR',
  });
  await pending;
  expect(f.accounts.get(accountId)?.usable).toBe(false);
  await f.service.disconnect({ accountId });
  wait = false;
  await f.service.list({ accountId: other.id });
  expect(f.requests[1].init.headers).toMatchObject({
    Authorization: `Bearer ${other.id}:false`,
  });
});

it('reconciles only journaled orphans on reopen, then resets Outlook exclusively', async () => {
  const f = await start();
  const orphan = randomUUID();
  const entry = f.accounts.list()[0];
  const foreign = randomUUID();
  f.accounts.add({
    ...entry,
    account: { ...entry.account, id: foreign, connectorId: 'gmail-imap' },
  });
  await f.service.dispose();
  const deleted: string[] = [];
  const options = {
    accounts: f.accounts,
    clientId: randomUUID(),
    openBrowser: vi.fn(),
    secrets: {
      get: async (_ns: string, key: string) =>
        key === 'pending-setups' && !deleted.includes(key)
          ? JSON.stringify([orphan, f.accountId])
          : undefined,
      set: vi.fn(),
      delete: async (ns: string, key: string) => {
        expect(ns).toBe('outlook-graph');
        deleted.push(key);
      },
    },
  };
  const ctx = {
    signal: new AbortController().signal,
    deadline: Date.now() + 5000,
  };
  const reopened = await OutlookGraphConnector.open(options, ctx);
  expect(deleted).toEqual([orphan, 'pending-setups']);
  await reopened.dispose(ctx);
  await OutlookGraphConnector.reset(options, ctx);
  expect(deleted).toEqual([
    orphan,
    'pending-setups',
    f.accountId,
    'pending-setups',
  ]);
  expect(f.accounts.list().map((e) => e.account.id)).toEqual([foreign]);
  expect(options.openBrowser).not.toHaveBeenCalled();
});
