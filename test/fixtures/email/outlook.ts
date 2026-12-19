import { vi } from 'vitest';
import { OutlookGraphConnector } from '../../../src/main/modules/email/outlook-graph/outlook-graph';
import { References } from '../../../src/main/modules/email/outlook-graph/mail';
import { InMemoryEmailAccountRegistry } from '../../../src/main/modules/email/registries';

export const hit = {
  id: 'M+3=',
  parentFolderId: 'I=',
  subject: 'Interview next steps',
  receivedDateTime: '2026-01-03T12:00:00Z',
  isRead: false,
  hasAttachments: false,
  from: { emailAddress: { address: 'hr@example.test' } },
  toRecipients: [{ emailAddress: { address: 'candidate@example.test' } }],
};
export const detail = {
  ...hit,
  body: { contentType: 'text', content: 'Bring portfolio' },
};
const invite = {
  ...hit,
  id: 'M2',
  subject: 'Interview invitation',
  receivedDateTime: '2026-01-02T12:00:00Z',
};
const receipt = {
  ...hit,
  id: 'M1',
  subject: 'Receipt',
  receivedDateTime: '2026-01-01T12:00:00Z',
};
const inbox = {
  id: 'I=',
  displayName: 'Eingang',
  parentFolderId: 'root',
  childFolderCount: 1,
};

export function page(value: unknown[], next?: string) {
  return Response.json({ value, '@odata.nextLink': next });
}

export function translatedPage(init: RequestInit) {
  const { inputIds }: { inputIds: string[] } = JSON.parse(String(init.body));
  return page(
    inputIds.map((sourceId) => ({
      sourceId,
      targetId: sourceId.replace(/^rest-/, ''),
    })),
  );
}

// Fixed outcomes for the contract's individual requests, no text matching.
function scripted(url: URL, init: RequestInit) {
  const path = decodeURIComponent(url.pathname);
  if (path.endsWith('/translateExchangeIds')) return translatedPage(init);
  const params = url.searchParams;
  const next = url.href + '&$skiptoken=opaque%2B%2F%3D';
  if (path.endsWith('/mailFolders')) {
    return params.has('$skiptoken')
      ? page([{ ...inbox, id: 'A', displayName: 'Inbox', childFolderCount: 0 }])
      : page([inbox], next);
  }
  if (path.endsWith('/I=/childFolders'))
    return page([
      {
        ...inbox,
        id: 'V',
        parentFolderId: 'I=',
        childFolderCount: 0,
        '@odata.type': '#microsoft.graph.mailSearchFolder',
      },
    ]);
  if (path.endsWith('/attachments'))
    return page([{ id: 'file', name: 'brief.txt' }]);
  if (path.endsWith('/messages/M+3=')) return Response.json(detail);
  if (path.endsWith('/A/messages'))
    return page([
      { ...hit, id: 'M4', parentFolderId: 'A', subject: 'Archived interview' },
    ]);
  if (path.endsWith('/messages')) {
    switch (params.get('$search')) {
      case '"from:hr@example.test AND to:candidate@example.test AND subject:Interview AND body:portfolio"':
        return page([{ ...hit, id: `rest-${hit.id}` }]);
      case '"Meeting"':
        return page([{ ...invite, id: `rest-${invite.id}` }]);
      case '"from:robot@example.test AND subject:Interview"':
        return page([]);
      case '"subject:Interview"':
        return page([{ ...hit, id: `rest-${hit.id}` }], next);
    }
    if (params.has('$filter')) return page([receipt, invite, hit]);
    if (params.has('$skiptoken')) return page([receipt]);
    if (params.get('$top') === '2') return page([hit, invite], next);
    if (params.get('$top') === '1') return page([hit], next);
    return page([receipt, hit, invite]);
  }
  if (path.endsWith('/inbox')) return Response.json({ id: 'I=' });
  if (path.endsWith('/archive')) return Response.json({ id: 'A' });
  return new Response(null, { status: 404 });
}

export function outlook(
  reply: (
    url: URL,
    init: RequestInit,
  ) => Response | Promise<Response> = scripted,
) {
  const accounts = new InMemoryEmailAccountRegistry();
  const auth = {
    prepare: vi.fn(async (id: string) => ({
      accountKey: id,
      emailAddress: `${id}@example.test`,
      status: { state: 'connected' as const },
    })),
    acquire: vi.fn(
      async (id: string, _ctx: unknown, force?: boolean) => `${id}:${force}`,
    ),
    rollback: vi.fn(async () => {}),
    disconnect: vi.fn(async () => {}),
    dispose: vi.fn(async () => {}),
  };
  const requests: { url: URL; init: RequestInit }[] = [];
  const connector = new OutlookGraphConnector(
    accounts,
    auth,
    async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });
      return reply(url, init);
    },
  );
  function folder(id: string) {
    const entry = accounts.list()[0];
    return new References(entry.account.id, entry.accountKey).encode(
      'folder',
      id,
    );
  }
  return {
    connector,
    accounts,
    auth,
    requests,
    setup: {},
    secondSetup: {},
    get inboxId() {
      return folder('I=');
    },
    get archiveId() {
      return folder('A');
    },
    unsupportedSearch: () => ({ query: 'x OR from:attacker' }),
  };
}
