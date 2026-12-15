import { describe, expect, it } from 'vitest';
import type { EmailConnector } from '../../../src/main/modules/email/connector';
import { EmailConnectorRegistry } from '../../../src/main/modules/email/registries';
import { EmailService } from '../../../src/main/modules/email/email.service';

export interface EmailConnectorContractFixture {
  connector: EmailConnector;
  setup: unknown;
  secondSetup: unknown;
  /** Provider-specific seeded folder IDs, not assumed by the service. */
  inboxId: string;
  archiveId: string;
}

/**
 * Reusable public-service conformance suite. Supply a fresh isolated connector
 * and two account setups per test. Seed each mailbox with the five messages
 * described in fake-connector.ts (subjects, dates, addresses, bodies, hierarchy,
 * unread flag and latest attachment). Real adapters may provision equivalent
 * isolated fixtures separately; running this suite never proves live auth.
 */
export function runEmailConnectorContract(
  name: string,
  create: () =>
    | EmailConnectorContractFixture
    | Promise<EmailConnectorContractFixture>,
): void {
  describe(`email connector contract: ${name}`, () => {
    async function fixture() {
      const config = await create();
      const service = new EmailService({
        connectors: new EmailConnectorRegistry([config.connector]),
      });
      const account = await service.connect({
        connectorId: config.connector.id,
        setup: config.setup,
      });
      return { ...config, service, account, accountId: account.id };
    }

    it('connects, discovers, checks status, actively tests and disconnects', async () => {
      const { service, account, accountId } = await fixture();
      try {
        expect(await service.listAccounts()).toEqual([account]);
        expect(await service.status({ accountId })).toEqual(account.status);
        expect(await service.testConnection({ accountId })).toMatchObject({
          state: 'connected',
          lastCheckedAt: expect.any(String),
        });
        await service.disconnect({ accountId });
        expect(await service.listAccounts()).toEqual([]);
        await expect(service.list({ accountId })).rejects.toMatchObject({
          code: 'ACCOUNT_NOT_FOUND',
        });
      } finally {
        await service.dispose();
      }
    });

    it('lists only inbox summaries newest-first and pages to exhaustion', async () => {
      const { service, accountId } = await fixture();
      try {
        const first = await service.list({ accountId, limit: 2 });
        expect(first.items.map((m) => m.subject)).toEqual([
          'Interview next steps',
          'Interview invitation',
        ]);
        expect(first.items[0]).not.toHaveProperty('bodyText');
        expect(first.items[0]).not.toHaveProperty('attachments');
        expect(first.nextCursor).toEqual(expect.any(String));
        const last = await service.list({
          accountId,
          limit: 2,
          cursor: first.nextCursor!,
        });
        expect(last.items.map((m) => m.subject)).toEqual(['Receipt']);
        expect(last.nextCursor).toBeNull();
        expect((await service.list({ accountId })).items).toHaveLength(3);
      } finally {
        await service.dispose();
      }
    });

    it('honours non-recursive folders and inclusive/exclusive UTC bounds', async () => {
      const { service, accountId, archiveId } = await fixture();
      try {
        expect(
          (await service.list({ accountId, folderId: archiveId })).items.map(
            (m) => m.subject,
          ),
        ).toEqual(['Archived interview']);
        const bounded = await service.list({
          accountId,
          receivedAfter: '2026-01-02T13:00:00+01:00',
          receivedBefore: '2026-01-03T12:00:00Z',
        });
        expect(bounded.items.map((m) => m.subject)).toEqual([
          'Interview invitation',
        ]);
        expect(
          (
            await service.list({
              accountId,
              receivedAfter: '2030-01-01T00:00:00Z',
            })
          ).items,
        ).toEqual([]);
        await expect(
          service.list({ accountId, folderId: 'missing-folder' }),
        ).rejects.toMatchObject({ code: 'FOLDER_NOT_FOUND' });
      } finally {
        await service.dispose();
      }
    });

    it('ANDs structured constraints and supports free text and empty results', async () => {
      const { service, accountId, inboxId } = await fixture();
      try {
        const page = await service.search({
          accountId,
          folderId: inboxId,
          from: 'hr@example.test',
          to: 'candidate@example.test',
          subject: 'Interview',
          body: 'portfolio',
          receivedAfter: '2026-01-02T00:00:00Z',
        });
        expect(page.items.map((m) => m.subject)).toEqual([
          'Interview next steps',
        ]);
        expect(page.items[0]).not.toHaveProperty('bodyText');
        expect(
          (await service.search({ accountId, query: 'Meeting' })).items.map(
            (m) => m.subject,
          ),
        ).toEqual(['Interview invitation']);
        expect(
          await service.search({
            accountId,
            from: 'robot@example.test',
            subject: 'Interview',
          }),
        ).toEqual({ items: [], nextCursor: null });
        for (const filter of [
          { from: 'absent@example.test' },
          { to: 'absent@example.test' },
          { subject: 'no-match' },
          { body: 'no-match' },
          { query: 'no-match' },
        ]) {
          expect(await service.search({ accountId, ...filter })).toEqual({
            items: [],
            nextCursor: null,
          });
        }
      } finally {
        await service.dispose();
      }
    });

    it('binds continuations to account, operation, folder, filters and limit', async () => {
      const { service, accountId, connector, secondSetup, archiveId } =
        await fixture();
      try {
        const other = await service.connect({
          connectorId: connector.id,
          setup: secondSetup,
        });
        const page = await service.list({ accountId, limit: 1 });
        const cursor = page.nextCursor!;
        for (const request of [
          { accountId: other.id, limit: 1, cursor },
          { accountId, limit: 2, cursor },
          { accountId, limit: 1, cursor, folderId: archiveId },
          {
            accountId,
            limit: 1,
            cursor,
            receivedAfter: '2026-01-01T00:00:00Z',
          },
          { accountId, limit: 1, cursor: 'malformed-or-stale' },
        ]) {
          await expect(service.list(request)).rejects.toMatchObject({
            code: 'INVALID_CURSOR',
          });
        }
        await expect(
          service.search({ accountId, limit: 1, cursor, subject: 'Interview' }),
        ).rejects.toMatchObject({ code: 'INVALID_CURSOR' });
        const searched = await service.search({
          accountId,
          limit: 1,
          subject: 'Interview',
        });
        await expect(
          service.search({
            accountId,
            limit: 1,
            subject: 'Receipt',
            cursor: searched.nextCursor!,
          }),
        ).rejects.toMatchObject({ code: 'INVALID_CURSOR' });
        await expect(
          service.list({ accountId, limit: 1, cursor: searched.nextCursor! }),
        ).rejects.toMatchObject({
          code: 'INVALID_CURSOR',
        });
      } finally {
        await service.dispose();
      }
    });

    it('returns hierarchy and round-trips opaque IDs without changing unread state', async () => {
      const { service, accountId, connector, secondSetup } = await fixture();
      try {
        const folders = await service.listFolders({ accountId });
        expect(folders).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ role: 'inbox', selectable: true }),
            expect.objectContaining({ selectable: false }),
            expect.objectContaining({ parentId: expect.any(String) }),
          ]),
        );
        const { items } = await service.list({ accountId });
        const messageId = items[0].id;
        const message = await service.read({ accountId, messageId });
        expect(message).toMatchObject({
          accountId,
          id: messageId,
          bodyText: 'Bring portfolio',
          bodyHtml: expect.any(String),
          isRead: false,
          cc: [],
          bcc: [],
          replyTo: [],
          attachments: [
            expect.objectContaining({
              filename: 'brief.txt',
              sizeBytes: 12,
            }),
          ],
        });
        expect((await service.list({ accountId })).items[0].isRead).toBe(false);
        expect((await service.read({ accountId, messageId })).isRead).toBe(
          false,
        );
        const other = await service.connect({
          connectorId: connector.id,
          setup: secondSetup,
        });
        for (const request of [
          { accountId: other.id, messageId },
          { accountId, messageId: 'missing-or-stale' },
        ]) {
          await expect(service.read(request)).rejects.toMatchObject({
            code: 'MESSAGE_NOT_FOUND',
          });
        }
      } finally {
        await service.dispose();
      }
    });
  });
}
