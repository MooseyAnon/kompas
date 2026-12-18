import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'vitest';
import { EmailService } from '../src/main/modules/email/email.service';
import { safeEmailError } from '../src/main/modules/email/email.error';
import { OutlookGraphConnector } from '../src/main/modules/email/outlook-graph/outlook-graph';
import {
  EmailConnectorRegistry,
  InMemoryEmailAccountRegistry,
} from '../src/main/modules/email/registries';
import { SecureStorage } from '../src/main/modules/secure-storage/secure-storage';
import type { EmailPage, EmailSummary } from '../src/shared/contracts/email';

const enabled =
  process.env.KOMPAS_OUTLOOK_GATE ===
  'personal-retrieval-accept-temporary-local-key';

function browser(url: string) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn('/usr/bin/open', [url], { stdio: 'ignore' });
    child.once('error', reject);
    child.once('exit', (code) =>
      code === 0 ? resolve() : reject(new Error('Browser unavailable')),
    );
  });
}

// Only locally authored checks may supply a failure label. Never print a
// provider exception or use assertion diffs containing mailbox data.
class SmokeFailure extends Error {}

function verify(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new SmokeFailure(reason);
}

async function collect(
  get: (page: number, cursor?: string) => Promise<EmailPage>,
) {
  const rows: EmailSummary[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 10; i++) {
    const page = await get(i + 1, cursor);
    rows.push(...page.items);
    if (page.nextCursor === null) return rows;
    cursor = page.nextCursor;
  }
  throw new SmokeFailure('PAGE_LIMIT_EXCEEDED');
}

function verifySearch(hits: EmailSummary[], expected: EmailSummary[]) {
  const ids = new Set(hits.map((hit) => hit.id));

  verify(
    hits.length === 3 && expected.every((row) => ids.has(row.id)),
    'SEARCH_RESULTS_MISMATCH',
  );
}

it.skipIf(!enabled)(
  'owner: personal Outlook Graph retrieval and reopen',
  async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'kompas-outlook-read-'));
    const accounts = new InMemoryEmailAccountRegistry();
    const storage = () =>
      SecureStorage.open({
        dataDir,
        protection: {
          mode: 'local-key',
          acknowledgeKeyAndCiphertextPermitDecryption: true,
        },
      });
    async function open(openBrowser: typeof browser) {
      const connector = await OutlookGraphConnector.open(
        {
          accounts,
          openBrowser,
          clientId: process.env.KOMPAS_OUTLOOK_CLIENT_ID ?? '',
          secrets: await storage(),
        },
        { signal: AbortSignal.timeout(30000), deadline: Date.now() + 30000 },
      );
      return new EmailService({
        accounts,
        connectors: new EmailConnectorRegistry([connector]),
      });
    }
    let phase = 'login';
    let service: EmailService | undefined;
    try {
      const mail = await open(browser);
      service = mail;
      const account = await mail.connect({
        connectorId: 'outlook-graph',
        setup: {},
      });
      const accountId = account.id;
      phase = 'status';
      verify(
        (await mail.status({ accountId })).state === 'connected',
        'NOT_CONNECTED',
      );
      phase = 'test connection';
      verify(
        (await mail.testConnection({ accountId })).state === 'connected',
        'NOT_CONNECTED',
      );
      phase = 'folders';
      const folders = await mail.listFolders({ accountId });
      verify(
        folders.some((folder) => folder.role === 'inbox'),
        'INBOX_MISSING',
      );
      const matches = folders.filter(
        (folder) => folder.name === 'KompasGraphTest' && folder.selectable,
      );
      verify(matches.length === 1, 'EXPECTED_ONE_TEST_FOLDER');
      const scope = { accountId, folderId: matches[0].id };
      const rows = await collect((page, cursor) => {
        phase = `list page ${page}`;
        return mail.list({ ...scope, limit: 2, cursor });
      });
      phase = 'list validation';
      const unique = new Set(rows.map((row) => row.id)).size;
      verify(rows.length === 5, 'EXPECTED_FIVE_MESSAGES');
      verify(unique === 5, 'DUPLICATE_MESSAGES');
      const specimen = rows.find((row) => row.subject === 'KompasSpecimen');
      verify(specimen, 'SPECIMEN_MISSING');
      verify(!specimen.isRead, 'SPECIMEN_ALREADY_READ');
      const expected = rows.filter((row) =>
        ['KompasIndex Alpha', 'KompasIndex Beta', 'KompasIndex Gamma'].includes(
          row.subject,
        ),
      );
      verify(expected.length === 3, 'EXPECTED_THREE_INDEX_MESSAGES');
      const anchor = expected[0];
      const receivedAfter = expected.map((row) => row.receivedAt).sort()[0];
      const receivedBefore = new Date(
        Math.max(...expected.map((row) => Date.parse(row.receivedAt))) + 1000,
      ).toISOString();
      phase = 'native date range';
      verify(
        (
          await mail.list({ ...scope, receivedAfter, receivedBefore })
        ).items.some((row) => row.id === anchor.id),
        'ANCHOR_MISSING',
      );
      const general = await collect((page, cursor) => {
        phase = `free text page ${page}`;
        return mail.search({ ...scope, query: 'KompasBody', cursor });
      });
      phase = 'free text validation';
      verifySearch(general, expected);
      phase = 'read search result';
      const opened = await mail.read({ accountId, messageId: general[0].id });
      verify(opened.id === general[0].id, 'SEARCH_READ_ID_MISMATCH');
      phase = 'combined search setup';
      verify(anchor.from && anchor.to.length, 'MISSING_ADDRESSES');
      const search = {
        ...scope,
        from: anchor.from.address,
        to: anchor.to[0].address,
        subject: 'KompasIndex',
        body: 'KompasBody',
        receivedAfter,
        receivedBefore,
        limit: 2,
      };
      const hits = await collect((page, cursor) => {
        phase = `combined search page ${page}`;
        return mail.search({ ...search, cursor });
      });
      phase = 'combined search validation';
      verifySearch(hits, expected);
      phase = 'read specimen and metadata';
      const request = { accountId, messageId: specimen.id };
      const read = await mail.read(request);
      verify(!read.isRead, 'SPECIMEN_ALREADY_READ');
      verify(read.bodyText.includes('KompasReadCheck'), 'BODY_MISMATCH');
      verify(
        read.attachments.some((file) => file.filename === 'kompas.txt'),
        'ATTACHMENT_MISSING',
      );
      phase = 'silent reopen';
      await mail.dispose();
      service = await open(async () => {
        throw new Error('Unexpected login');
      });
      verify(
        (await service.listAccounts())[0]?.id === accountId,
        'ACCOUNT_MISMATCH',
      );
      phase = 'reopened connection';
      verify(
        (await service.testConnection({ accountId })).state === 'connected',
        'NOT_CONNECTED',
      );
      phase = 'reread specimen';
      verify(!(await service.read(request)).isRead, 'SPECIMEN_ALREADY_READ');
      phase = 'disconnect';
      await service.disconnect({ accountId });
      verify(!(await service.listAccounts()).length, 'ACCOUNT_RETAINED');
      verify(
        !(await (await storage()).exists('outlook-graph', accountId)),
        'CREDENTIALS_RETAINED',
      );
    } catch (error) {
      const reason =
        error instanceof SmokeFailure
          ? error.message
          : safeEmailError(error).code;
      throw new Error(`Outlook retrieval: ${phase}: ${reason}`);
    } finally {
      try {
        await service?.dispose();
      } finally {
        rmSync(dataDir, { recursive: true, force: true });
      }
    }
  },
  600_000,
);
