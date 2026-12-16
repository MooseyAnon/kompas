import { describe, expect, it } from 'vitest';
import type { SearchEmailsRequest } from '../../../src/shared/contracts/email';
import type { EmailConnector } from '../../../src/main/modules/email/connector';
import type { EmailAccountRegistry } from '../../../src/main/modules/email/registries';
import { EmailConnectorRegistry } from '../../../src/main/modules/email/registries';
import { EmailService } from '../../../src/main/modules/email/email.service';

export interface EmailConnectorContractFixture {
  connector: EmailConnector;
  accounts?: EmailAccountRegistry;
  setup: unknown;
  secondSetup: unknown;
  /** Provider-specific seeded folder IDs, not assumed by the service. */
  inboxId: string;
  archiveId: string;
  /** Request whose explicit constraint the isolated provider cannot support. */
  unsupportedSearch?: () => Omit<SearchEmailsRequest, 'accountId'>;
}

/**
 * Reusable public-service conformance suite. Supply a fresh isolated connector
 * and two account setups per test. Seed each mailbox with the five messages
 * described in fake-connector.ts (subjects, dates, addresses, bodies, hierarchy,
 * unread flag and latest attachment). Seed or script provider outcomes for the
 * supplied terms; these scenarios don't require specific text-match algorithms.
 * Running this suite never proves live auth.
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
        accounts: config.accounts,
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

    it('lists only inbox summaries and pages to exhaustion', async () => {
      const { service, accountId } = await fixture();
      try {
        const subjects: string[] = [];
        let cursor: string | null = null;
        let pages = 0;
        do {
          const page = await service.list({
            accountId,
            limit: 2,
            cursor: cursor ?? undefined,
          });
          expect(page.items.length).toBeLessThanOrEqual(2);
          for (const item of page.items) {
            expect(item).not.toHaveProperty('bodyText');
            expect(item).not.toHaveProperty('attachments');
            subjects.push(item.subject);
          }
          cursor = page.nextCursor;
          expect(++pages).toBeLessThanOrEqual(10);
        } while (cursor !== null);

        expect(subjects.sort()).toEqual([
          'Interview invitation',
          'Interview next steps',
          'Receipt',
        ]);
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
      const { service, accountId, inboxId, unsupportedSearch } =
        await fixture();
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
        if (unsupportedSearch) {
          await expect(
            service.search({ accountId, ...unsupportedSearch() }),
          ).rejects.toMatchObject({
            code: 'UNSUPPORTED_OPERATION',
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
        const messageId = items.find(
          (item) => item.subject === 'Interview next steps',
        )!.id;
        const message = await service.read({ accountId, messageId });
        expect(message).toMatchObject({
          accountId,
          id: messageId,
          bodyText: 'Bring portfolio',
          isRead: false,
          cc: [],
          bcc: [],
          replyTo: [],
          attachments: [
            expect.objectContaining({
              filename: 'brief.txt',
            }),
          ],
        });
        const relisted = await service.list({ accountId });
        expect(
          relisted.items.find((item) => item.id === messageId)?.isRead,
        ).toBe(false);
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
