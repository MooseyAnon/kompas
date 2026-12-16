import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { it } from 'vitest';
import { openDatabase } from '../src/main/core/db/database';
import { SecureStorage } from '../src/main/modules/secure-storage/secure-storage';
import { GmailImapConnector } from '../src/main/modules/email/gmail-imap/gmail-imap';
import { EmailService } from '../src/main/modules/email/email.service';
import { EmailConnectorRegistry } from '../src/main/modules/email/registries';
import { SqliteEmailAccountRegistry } from '../src/main/modules/email/sqlite-account-registry';
import type { EmailPage, EmailSummary } from '../src/shared/contracts/email';
import {
  EmailError,
  safeEmailError,
} from '../src/main/modules/email/email.error';

const namespace = 'email.gmail-imap.v1';
const subjectA = 'Kompas IMAP smoke alpha';
const subjectB = 'Kompas IMAP smoke beta';
const mimeSubject = 'Kompas IMAP MIME specimen';
const bodyTerm = 'Kompasportfoliobody';

class SmokeCheckFailure extends Error {
  constructor(readonly kind: 'ASSERTION' | 'FIXTURE PREPARATION') {
    super(kind);
  }
}

function check(
  condition: unknown,
  kind: SmokeCheckFailure['kind'] = 'ASSERTION',
): asserts condition {
  if (!condition) throw new SmokeCheckFailure(kind);
}

async function collectPages(
  fetchPage: (cursor?: string) => Promise<EmailPage>,
) {
  const items: EmailSummary[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 100; i++) {
    const page = await fetchPage(cursor ?? undefined);
    items.push(...page.items);
    cursor = page.nextCursor;
    if (cursor === null) return items;
  }
  throw new SmokeCheckFailure('FIXTURE PREPARATION');
}

function readSetup(): unknown {
  const fd = Number(process.env.GMAIL_IMAP_SECRET_FD);
  try {
    if (!Number.isSafeInteger(fd) || fd < 3) throw new Error();
    const input = fs.readFileSync(fd, 'utf8');
    if (input.length > 4096) throw new Error();
    return JSON.parse(input);
  } catch {
    throw new SmokeCheckFailure('FIXTURE PREPARATION');
  }
}

it.skipIf(process.env.GMAIL_IMAP_LIVE !== '1')(
  'owner-authorized Gmail read-only smoke',
  async () => {
    let step = 'owner input';
    let releasing = false;
    let failure: string | undefined;
    let root: string | undefined;
    let db: ReturnType<typeof openDatabase>['db'] | undefined;
    let email: EmailService | undefined;

    const open = async (directory: string) => {
      db = openDatabase(path.join(directory, 'app.sqlite')).db;
      const accounts = new SqliteEmailAccountRegistry(db);
      const secrets = await SecureStorage.open({
        dataDir: directory,
        protection: {
          mode: 'local-key',
          acknowledgeKeyAndCiphertextPermitDecryption: true,
        },
      });
      const connector = await GmailImapConnector.open({ secrets, accounts });
      email = new EmailService({
        accounts,
        connectors: new EmailConnectorRegistry([connector]),
      });
      return { service: email, secrets };
    };

    try {
      const setup = readSetup();
      step = 'open temporary storage';
      root = fs.mkdtempSync(path.join(os.tmpdir(), 'kompas-gmail-live-'));
      const first = await open(root);

      step = 'authentication';
      const account = await first.service.connect({
        connectorId: 'gmail-imap',
        setup,
      });
      const accountId = account.id;
      check((await first.service.status({ accountId })).state === 'connected');
      check(
        (await first.service.testConnection({ accountId })).state ===
          'connected',
      );

      step = 'folder discovery';
      const folders = await first.service.listFolders({ accountId });
      const searchFolder = folders.find(
        (f) => f.name === 'Kompas IMAP smoke' && f.selectable,
      );
      const mimeFolder = folders.find(
        (f) => f.name === 'Kompas IMAP MIME' && f.selectable,
      );
      check(searchFolder && mimeFolder, 'FIXTURE PREPARATION');

      const base = {
        accountId,
        receivedAfter: new Date(Date.now() - 7 * 86_400_000).toISOString(),
        receivedBefore: new Date(Date.now() + 60_000).toISOString(),
      };
      const searchScope = { ...base, folderId: searchFolder.id };
      const mimeScope = { ...base, folderId: mimeFolder.id };

      step = 'default inbox listing';
      const inbox = await collectPages((cursor) =>
        first.service.list({ ...base, cursor }),
      );
      check(
        inbox.some((item) => item.subject === subjectA),
        'FIXTURE PREPARATION',
      );

      step = 'fixture folder listing';
      const listed = await collectPages((cursor) =>
        first.service.list({ ...searchScope, cursor }),
      );
      check(listed.every((item) => item.folderIds.includes(searchFolder.id)));
      const alpha = listed.find((item) => item.subject === subjectA);
      const beta = listed.find((item) => item.subject === subjectB);
      check(alpha && beta, 'FIXTURE PREPARATION');

      step = 'subject search';
      const subject = await collectPages((cursor) =>
        first.service.search({
          ...searchScope,
          subject: subjectA,
          cursor,
        }),
      );
      check(subject.some((item) => item.id === alpha.id));

      step = 'body search';
      const body = await collectPages((cursor) =>
        first.service.search({
          ...searchScope,
          body: bodyTerm,
          cursor,
        }),
      );
      check(body.some((item) => item.id === alpha.id));

      step = 'combined search';
      const combined = await collectPages((cursor) =>
        first.service.search({
          ...searchScope,
          from: account.emailAddress,
          to: account.emailAddress,
          subject: subjectA,
          body: bodyTerm,
          cursor,
        }),
      );
      check(combined.some((item) => item.id === alpha.id));
      check(!combined.some((item) => item.id === beta.id));

      step = 'pagination';
      const paged = { ...searchScope, limit: 1 };
      const results = await collectPages(async (cursor) => {
        const page = await first.service.list({ ...paged, cursor });
        check(page.items.length <= paged.limit);
        if (!cursor) check(page.nextCursor !== null);
        return page;
      });
      const fixtureIds = new Set(results.map((item) => item.id));
      check(
        results.length === 2 &&
          fixtureIds.has(alpha.id) &&
          fixtureIds.has(beta.id),
      );

      step = 'identify independent MIME fixture';
      const mimeItems = await collectPages((cursor) =>
        first.service.list({ ...mimeScope, cursor }),
      );
      const specimens = mimeItems.filter(
        (item) => item.subject === mimeSubject,
      );
      check(
        specimens.length === 1 && specimens[0].isRead === false,
        'FIXTURE PREPARATION',
      );
      const messageId = specimens[0].id;

      step = 'message retrieval';
      const message = await first.service.read({ accountId, messageId });
      check(message.id === messageId && message.accountId === accountId);
      check(
        message.subject === mimeSubject &&
          message.folderIds.includes(mimeFolder.id),
      );

      step = 'MIME normalisation';
      check(message.bodyText.includes('Kompas portfolio *fixture*'));
      check(message.bodyHtml?.includes('Kompas MIME HTML specimen'));
      check(
        message.attachments.some(
          (attachment) => attachment.filename === 'kompas-fixture.pdf',
        ),
      );

      step = 'read-only state';
      check(message.isRead === false);
      const relisted = await collectPages((cursor) =>
        first.service.list({ ...mimeScope, cursor }),
      );
      check(relisted.find((item) => item.id === messageId)?.isRead === false);

      step = 'dispose first session';
      releasing = true;
      await first.service.dispose();
      email = undefined;
      releasing = false;
      step = 'credential retained after disposal';
      check((await first.secrets.get(namespace, accountId)) !== undefined);
      step = 'close first database';
      releasing = true;
      db?.close();
      db = undefined;
      releasing = false;

      step = 'reopen storage';
      const restored = await open(root);
      step = 'account restoration';
      const accounts = await restored.service.listAccounts();
      check(accounts.length === 1 && accounts[0].id === accountId);
      const restoredMessage = await restored.service.read({
        accountId,
        messageId,
      });
      check(
        restoredMessage.id === messageId && restoredMessage.isRead === false,
      );

      step = 'disconnection';
      await restored.service.disconnect({ accountId });
      check((await restored.service.listAccounts()).length === 0);
      check((await restored.secrets.get(namespace, accountId)) === undefined);
      let unavailable = false;
      try {
        await restored.service.list({ accountId });
      } catch (error) {
        if (
          !(error instanceof EmailError) ||
          error.code !== 'ACCOUNT_NOT_FOUND'
        )
          throw error;
        unavailable = true;
      }
      check(unavailable);
    } catch (error) {
      // Only fixed checkpoint names and allowlisted categories reach the reporter.
      const kind = releasing
        ? 'CLEANUP'
        : error instanceof SmokeCheckFailure
          ? error.kind
          : error instanceof EmailError
            ? `PROVIDER/EMAIL (${safeEmailError(error).code})`
            : 'UNEXPECTED LOCAL';
      failure = `${kind} at ${step}`;
    }

    const cleanup: string[] = [];
    const release = async (name: string, run: () => unknown) => {
      try {
        await run();
      } catch {
        cleanup.push(`CLEANUP at ${name}`);
      }
    };

    await release('dispose service', () => email?.dispose());
    await release('close database', () => {
      if (db?.open) db.close();
    });
    await release('remove temporary storage', () => {
      if (root) fs.rmSync(root, { recursive: true, force: true });
    });
    if (failure || cleanup.length) {
      throw new Error(
        `Gmail owner smoke: ${[failure, ...cleanup].filter(Boolean).join('; ')}.`,
      );
    }
  },
  240_000,
);
