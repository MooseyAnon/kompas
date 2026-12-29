// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EmailSettings } from '../src/renderer/pages/settings/email/EmailSettings';
import type { RequestInput } from '../src/shared/contracts';
import {
  settingsConnectSchema,
  type EmailSettingsInfo,
} from '../src/shared/contracts/email-settings';

const stamp = '2026-12-17T13:00:00.000Z';
const first = {
  id: 'first',
  connectorId: 'gmail-imap',
  emailAddress: 'first@gmail.com',
  createdAt: stamp,
  status: { state: 'connected' },
};
const second = { ...first, id: 'second', emailAddress: 'second@gmail.com' };
const outlook = {
  ...second,
  connectorId: 'outlook-graph',
  emailAddress: 'second@example.test',
};
const summary = {
  id: 'message',
  accountId: first.id,
  subject: 'Synthetic message',
  receivedAt: stamp,
  isRead: false,
};
const sentinel = 'abcdefghijklmnop';
const body = '<img src="https://example.test/pixel"> Synthetic plain text';

function deferred<T>() {
  let resolve!: (data: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
let info: EmailSettingsInfo;
let accounts: (typeof first)[];
let handlers: Record<string, (payload: RequestInput['payload']) => unknown>;
const request = vi.fn(async ({ action, payload }: RequestInput) => {
  const handler = handlers[action];
  if (!handler) throw new Error('Unexpected email call');
  return { ok: true, data: await handler(payload) };
});

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('career', { request });
  vi.clearAllMocks();
  info = {
    connectorId: 'gmail-imap',
    displayName: 'Gmail',
    outlookAvailable: true,
    storage: 'os',
    cleanupPendingAccountIds: [],
  };
  accounts = [first, second];
  handlers = { 'settings.info': () => info, 'accounts.list': () => accounts };
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

const render = () => act(async () => root.render(<EmailSettings />));

function button(name: string) {
  const found = [...host.querySelectorAll('button')].find(
    (item) => item.textContent === name,
  );
  if (!found) throw new Error(`Missing button: ${name}`);
  return found;
}

const click = (name: string) => act(async () => button(name).click());

function field<T extends HTMLInputElement | HTMLSelectElement>(
  label: string,
): T {
  const element = [...host.querySelectorAll('label')]
    .find((item) => item.firstChild?.textContent === label)
    ?.querySelector<T>('input, select');
  if (!element) throw new Error(`Missing field: ${label}`);
  return element;
}

async function change(label: string, value: string) {
  const target = field(label);
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(target),
      'value',
    )?.set?.call(target, value);
    target.dispatchEvent(
      new Event(target instanceof HTMLSelectElement ? 'change' : 'input', {
        bubbles: true,
      }),
    );
  });
}

it('requires explicit local-key consent, clears the password immediately, and can cancel a pending connection', async () => {
  info.storage = 'locked';
  accounts = [];
  const setup = deferred<never>();
  handlers['settings.unlock'] = (): EmailSettingsInfo => ({
    ...info,
    storage: 'local-choice',
  });
  handlers['settings.acceptLocalKey'] = () => ({
    ...info,
    storage: 'local-key',
  });
  handlers['accounts.connect'] = () => setup.promise;
  await render();
  expect(host.textContent).toContain('allow Keychain access');
  await click('Refresh email settings');
  expect(request.mock.calls.map(([call]) => call.action)).toEqual([
    'settings.info',
    'accounts.list',
    'settings.info',
    'accounts.list',
  ]);
  await click('Unlock email storage');
  expect(host.textContent).toContain('less secure');
  expect(host.textContent).not.toContain('Connect Gmail');
  expect(request).not.toHaveBeenCalledWith(
    expect.objectContaining({ action: 'settings.acceptLocalKey' }),
  );
  await click('Accept and use a local key');
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({
      action: 'settings.acceptLocalKey',
      payload: { acknowledgeKeyAndCiphertextPermitDecryption: true },
    }),
  );
  await click('Connect Gmail');
  expect(host.querySelector('a')?.href).toBe(
    'https://myaccount.google.com/apppasswords',
  );
  await change('Gmail address', first.emailAddress);
  await change('Google app password', sentinel);
  expect(field<HTMLInputElement>('Google app password').type).toBe('password');
  await click('Connect account');
  expect(field('Google app password').value).toBe('');
  expect(button('Connecting…').disabled).toBe(true);
  const connect = request.mock.calls.find(
    ([call]) => call.action === 'accounts.connect',
  )?.[0];
  expect(connect?.payload).toMatchObject({
    setup: { emailAddress: first.emailAddress, appPassword: sentinel },
  });
  handlers['accounts.cancelConnect'] = () => null;
  await click('Cancel setup');
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({
      action: 'accounts.cancelConnect',
      payload: { operationId: expect.any(String) },
    }),
  );
  expect(localStorage.length).toBe(0);
  expect(sessionStorage.length).toBe(0);
});

it('starts browser setup explicitly, cancels by ID and ignores late success', async () => {
  info.storage = 'locked';
  handlers['settings.unlock'] = (): EmailSettingsInfo => ({
    ...info,
    storage: 'os',
  });
  const late = deferred<typeof outlook>();
  handlers['accounts.connect'] = () => late.promise;
  handlers['accounts.cancelConnect'] = () => null;
  await render();
  expect(host.textContent).not.toContain('Connect Outlook');
  await click('Unlock email storage');
  await click('Connect Outlook');
  expect(host.textContent).toContain('return to Kompas');
  expect(host.querySelector('input')).toBeNull();
  const connect = request.mock.calls.at(-1)?.[0];
  expect(connect?.payload).toEqual({
    connectorId: outlook.connectorId,
    setup: {},
    operationId: expect.any(String),
  });
  await click('Cancel Outlook sign-in');
  expect(request.mock.calls.at(-1)?.[0]).toMatchObject({
    action: 'accounts.cancelConnect',
    payload: {
      operationId: settingsConnectSchema.parse(connect?.payload).operationId,
    },
  });
  await act(async () => late.resolve(outlook));
  expect(host.textContent).not.toContain('Outlook connected');
  expect(request).toHaveBeenCalledTimes(6);
});

it('adds Outlook alongside Gmail without selecting it and continues an empty page', async () => {
  accounts = [first];
  handlers['accounts.connect'] = () => {
    accounts.push(outlook);
    return outlook;
  };
  handlers.list = () => ({ items: [], nextCursor: 'more' });
  await render();
  await click('Connect Outlook');
  expect(field('Test account').value).toBe('');
  expect(host.textContent).toContain(`${outlook.emailAddress} · Outlook`);
  await change('Test account', outlook.id);
  await click('List messages');
  expect(host.textContent).toContain('No messages on this page');
  await click('Next page');
  expect(request.mock.calls.at(-1)?.[0].payload).toMatchObject({
    accountId: outlook.id,
    cursor: 'more',
  });
  await click('Disconnect account');
  expect(host.textContent).toContain('revoke Microsoft consent');
});

it('offers explicit recovery without opening a browser for expired access', async () => {
  accounts = [
    first,
    { ...outlook, status: { state: 'reauthentication_required' } },
  ];
  await render();
  await change('Test account', outlook.id);
  expect(host.textContent).toContain('Disconnect and reconnect Outlook');
  expect(button('Test connection').disabled).toBe(true);
  expect(request).toHaveBeenCalledTimes(2);
  info.outlookAvailable = false;
  await click('Refresh email settings');
  expect(host.textContent).toContain('Outlook setup is unavailable');
  expect(button('Connect Gmail').disabled).toBe(false);
});

it('routes explicit selection, filters and continuations, displays text only, and drops stale reads on account changes', async () => {
  accounts = [first, outlook];
  const slowRead = deferred<{ bodyText: string }>();
  handlers['accounts.test'] = () => first.status;
  handlers.listFolders = () => [
    { id: 'archive', name: 'Archive', selectable: true },
  ];
  handlers.list = () => ({ items: [summary], nextCursor: null });
  handlers.search = (payload) => ({
    items: [summary],
    nextCursor:
      payload &&
      typeof payload === 'object' &&
      'cursor' in payload &&
      payload.cursor
        ? null
        : 'continue',
  });
  handlers.read = () => ({
    ...summary,
    bodyText: body,
    bodyHtml: '<img src="https://example.test/raw">',
    attachments: [{ id: 'attachment', filename: 'details.pdf' }],
  });
  await render();
  expect(field('Test account').value).toBe('');
  expect(request.mock.calls.map(([call]) => call.action)).toEqual([
    'settings.info',
    'accounts.list',
  ]);
  await change('Test account', first.id);
  await click('Search messages');
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    'at least one filter',
  );
  await click('Test connection');
  await click('Discover folders');
  await change('Folder', 'archive');
  await change('Received from (ISO timestamp)', stamp);
  await change('Sender address', 'sender@example.test');
  await change('Subject contains', 'synthetic');
  await click('List messages');
  await click('Search messages');
  await click('Next page');
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({
      action: 'search',
      payload: expect.objectContaining({
        accountId: first.id,
        folderId: 'archive',
        receivedAfter: stamp,
        from: 'sender@example.test',
        subject: 'synthetic',
        cursor: 'continue',
        limit: 10,
      }),
    }),
  );
  await click(summary.subject);
  expect(host.querySelector('pre')?.textContent).toBe(body);
  expect(host.querySelector('img')).toBeNull();
  expect(host.textContent).toContain('details.pdf');
  expect(localStorage.length + sessionStorage.length).toBe(0);

  handlers.read = () => slowRead.promise;
  await click(summary.subject);
  await change('Test account', second.id);
  await act(async () => slowRead.resolve({ ...summary, bodyText: body }));
  expect(host.textContent).not.toContain('Synthetic plain text');
  expect(host.textContent).not.toContain(summary.subject);
  expect(field('Folder').value).toBe('');
  expect(
    request.mock.calls
      .filter(([call]) => call.action === 'read')
      .every(
        ([call]) =>
          (call.payload as { accountId: string }).accountId === first.id,
      ),
  ).toBe(true);
});

it('requires confirmed disconnect, keeps failed cleanup retryable, and never selects a different account after removal', async () => {
  info.cleanupPendingAccountIds = [first.id];
  handlers['accounts.disconnect'] = () => {
    accounts = [second];
    return null;
  };
  await render();
  await change('Test account', first.id);
  expect(button('Test connection').disabled).toBe(true);
  expect(host.querySelector('[aria-label="Email retrieval test"]')).toBeNull();
  await click('Retry disconnect');
  expect(request).not.toHaveBeenCalledWith(
    expect.objectContaining({ action: 'accounts.disconnect' }),
  );
  expect(document.activeElement).toBe(button('Keep account'));
  await click('Remove local account');
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({
      action: 'accounts.disconnect',
      payload: { accountId: first.id },
    }),
  );
  expect(field('Test account').value).toBe('');
  expect(host.textContent).toContain('Account disconnected');
});
