import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'vitest';
import { OutlookAuth } from '../src/main/modules/email/outlook-graph/auth';
import { probe } from '../src/main/modules/email/outlook-graph/probe';
import { InMemoryEmailAccountRegistry } from '../src/main/modules/email/registries';
import { SecureStorage } from '../src/main/modules/secure-storage/secure-storage';
import { safeEmailError } from '../src/main/modules/email/email.error';

const enabled =
  process.env.KOMPAS_OUTLOOK_GATE ===
  'personal-test-accept-temporary-local-key';

function operation(ms = 30_000) {
  return { signal: AbortSignal.timeout(ms), deadline: Date.now() + ms };
}

function openBrowser(url: string) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn('/usr/bin/open', [url], { stdio: 'ignore' });
    child.once('error', reject);
    child.once('exit', (code) =>
      code === 0 ? resolve() : reject(new Error('Browser unavailable')),
    );
  });
}

it.skipIf(!enabled)(
  'owner: personal consent, inbox, silent reopen and forced refresh',
  async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'kompas-outlook-gate-'));
    const storage = () =>
      SecureStorage.open({
        dataDir,
        protection: {
          mode: 'local-key',
          acknowledgeKeyAndCiphertextPermitDecryption: true,
        },
      });
    const accounts = new InMemoryEmailAccountRegistry();
    const clientId = process.env.KOMPAS_OUTLOOK_CLIENT_ID ?? '';
    const id = randomUUID();
    let auth: OutlookAuth | undefined;
    let phase = 'interactive setup';
    try {
      auth = await OutlookAuth.open(
        { clientId, accounts, secrets: await storage(), openBrowser },
        operation(),
      );
      const { accountKey, ...metadata } = await auth.prepare(
        id,
        operation(120_000),
      );
      const account = {
        id,
        connectorId: 'outlook-graph',
        createdAt: new Date().toISOString(),
        ...metadata,
      };
      accounts.add({ account, accountKey, usable: true });
      await auth.dispose();

      phase = 'reopen';
      const secrets = await storage();
      auth = await OutlookAuth.open(
        {
          clientId,
          accounts,
          secrets,
          openBrowser: async () => {
            throw new Error('Unexpected login');
          },
        },
        operation(),
      );
      for (const force of [false, true]) {
        phase = force ? 'forced refresh' : 'silent access';
        const ctx = operation();
        const token = await auth.acquire(id, ctx, force);
        const profile = await probe(token, metadata.emailAddress, ctx.signal);
        if (profile.emailAddress !== metadata.emailAddress)
          throw new Error('Identity mismatch');
      }
      phase = 'local disconnect';
      accounts.update({ account, accountKey, usable: false });
      await auth.disconnect(id, operation());
      if (await secrets.exists('outlook-graph', id))
        throw new Error('Cleanup failed');
    } catch (error) {
      throw new Error(`Outlook gate: ${phase}: ${safeEmailError(error).code}`);
    } finally {
      await auth?.dispose();
      rmSync(dataDir, { recursive: true, force: true });
    }
  },
  240_000,
);
