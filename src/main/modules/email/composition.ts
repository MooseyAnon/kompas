import type { SqliteDatabase } from '../../core/db/connection';
import { AppError } from '../../ipc/errors';
import {
  GMAIL_CONNECTOR_ID,
  OUTLOOK_CONNECTOR_ID,
  type EmailSettingsInfo,
} from '../../../shared/contracts/email-settings';
import type { KeyProtector } from '../secure-storage/key-protector';
import { SecureStorage } from '../secure-storage/secure-storage';
import { EmailService } from './email.service';
import { EmailConnectorRegistry } from './registries';
import { SqliteEmailAccountRegistry } from './sqlite-account-registry';
import { GmailImapConnector } from './gmail-imap/gmail-imap';
import { OutlookGraphConnector } from './outlook-graph/outlook-graph';
import { outlookClientId } from './outlook-graph/config';

const STORAGE_TIMEOUT_MS = 5_000;
const UNLOCK_TIMEOUT_MS = 60_000;
const RESET_TIMEOUT_MS = 15_000;

const EMAIL_STORAGE_UNAVAILABLE =
  'Email storage is unavailable. Unlock your system key store and retry, or ' +
  'restore access to the original Kompas data and key. Existing data was kept.';

async function bounded<T>(
  run: (signal: AbortSignal) => Promise<T>,
  ms: number,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      run(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new AppError('IO_ERROR', EMAIL_STORAGE_UNAVAILABLE));
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

interface EmailRuntimeOptions {
  db: SqliteDatabase;
  dataDir: string;
  protector: KeyProtector;
  openBrowser: (url: string) => Promise<void>;
  createClient?: Parameters<typeof GmailImapConnector.open>[0]['createClient'];
}

/** Single main-process owner. Credential storage opens on explicit unlock. */
export class EmailRuntime {
  private accountRegistry?: SqliteEmailAccountRegistry;

  private service?: EmailService;

  private readonly connectors = new EmailConnectorRegistry();

  private storage: EmailSettingsInfo['storage'] = 'locked';

  private opening?: Promise<void>;

  private stopped = false;

  private disposal?: Promise<void>;

  constructor(private readonly options: EmailRuntimeOptions) {}

  info(): EmailSettingsInfo {
    return {
      connectorId: GMAIL_CONNECTOR_ID,
      displayName: 'Gmail',
      outlookAvailable:
        !this.stopped &&
        this.connectors
          .list()
          .some((connector) => connector.id === OUTLOOK_CONNECTOR_ID),
      storage: this.stopped ? 'unavailable' : this.storage,
      cleanupPendingAccountIds: this.stopped
        ? []
        : this.accounts
            .list()
            .filter((entry) => !entry.usable)
            .map((entry) => entry.account.id),
    };
  }

  async unlock(): Promise<EmailSettingsInfo> {
    if (this.storage !== 'os' && this.storage !== 'local-key') {
      await bounded((): Promise<void> => this.open(false), UNLOCK_TIMEOUT_MS);
    }

    return this.info();
  }

  async acceptLocalKey(): Promise<EmailSettingsInfo> {
    if (this.stopped || this.storage !== 'local-choice') {
      throw new AppError(
        'CONFLICT',
        'Local-key setup is not available. Refresh Email settings.',
      );
    }

    // Settle any explicit OS retry before taking consent.
    await bounded(() => this.opening ?? Promise.resolve(), STORAGE_TIMEOUT_MS);
    if (this.storage === 'local-choice') {
      await bounded(() => this.open(true), STORAGE_TIMEOUT_MS);
    }
    return this.info();
  }

  cached(): EmailService {
    if (this.stopped) {
      throw new AppError('IO_ERROR', EMAIL_STORAGE_UNAVAILABLE);
    }

    return (this.service ??= new EmailService({
      accounts: this.accounts,
      connectors: this.connectors,
    }));
  }

  ready(): EmailService {
    if (this.storage !== 'os' && this.storage !== 'local-key') {
      throw new AppError('IO_ERROR', EMAIL_STORAGE_UNAVAILABLE);
    }
    return this.cached();
  }

  cancelActive(): void {
    this.service?.cancelActive();
  }

  dispose(): Promise<void> {
    this.stopped = true;
    this.disposal ??= bounded(async () => {
      await this.service?.dispose();
      await this.opening;
    }, STORAGE_TIMEOUT_MS);

    return this.disposal;
  }

  async reset(): Promise<void> {
    try {
      await this.dispose();
      await bounded(async (signal) => {
        const deadline = Date.now() + RESET_TIMEOUT_MS;
        const accounts = new SqliteEmailAccountRegistry(this.options.db);
        const secrets = await SecureStorage.restore(
          this.options.dataDir,
          this.options.protector,
        );
        signal.throwIfAborted();

        if (secrets) {
          const unknown = accounts
            .list()
            .some(
              ({ account }) =>
                account.connectorId !== GMAIL_CONNECTOR_ID &&
                account.connectorId !== OUTLOOK_CONNECTOR_ID,
            );
          if (unknown)
            throw new AppError('IO_ERROR', EMAIL_STORAGE_UNAVAILABLE);

          // Gmail's existing guard requires only Gmail registrations remain.
          await OutlookGraphConnector.reset(
            {
              accounts,
              secrets,
              clientId: outlookClientId,
              openBrowser: this.options.openBrowser,
            },
            { signal, deadline },
          );
          signal.throwIfAborted();
          await GmailImapConnector.eraseForReset(
            { accounts, secrets },
            { signal, deadline },
          );
        } else if (accounts.list().length) {
          throw new AppError('IO_ERROR', EMAIL_STORAGE_UNAVAILABLE);
        }
      }, RESET_TIMEOUT_MS);
    } catch {
      throw new AppError(
        'IO_ERROR',
        'Email cleanup did not finish. Restart Kompas, restore access to its ' +
          'credential storage, and retry the reset. Some accounts may already be removed.',
      );
    }
  }

  private get accounts(): SqliteEmailAccountRegistry {
    return (this.accountRegistry ??= new SqliteEmailAccountRegistry(
      this.options.db,
    ));
  }

  private open(localConsent: boolean): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.opening) return this.opening;

    this.opening = this.restore(localConsent)
      .catch(() => {
        this.storage = 'unavailable';
      })
      .finally(() => {
        this.opening = undefined;
      });

    return this.opening;
  }

  private async restore(localConsent: boolean): Promise<void> {
    const { dataDir, protector, createClient } = this.options;
    const accounts = this.accounts;
    let secrets = await SecureStorage.restore(dataDir, protector);

    if (this.stopped) return;
    if (!secrets) {
      if (accounts.list().length) throw new Error('Email key missing');

      const osAvailable = await protector.isAvailable();
      if (this.stopped) return;
      if (!osAvailable && !localConsent) {
        this.storage = 'local-choice';
        return;
      }

      secrets = await SecureStorage.open({
        dataDir,
        protection: osAvailable
          ? { mode: 'os', protector }
          : {
              mode: 'local-key',
              acknowledgeKeyAndCiphertextPermitDecryption: true,
            },
      });
    }

    if (this.stopped) return;
    const { mode, available } = await secrets.protectionInfo();
    if (this.stopped) return;
    if (!available) {
      this.storage = 'unavailable';
      return;
    }
    const connector = await GmailImapConnector.open({
      accounts,
      secrets,
      createClient,
    });

    if (this.stopped) {
      return;
    }

    this.connectors.register(connector);
    const context = {
      signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
      deadline: Date.now() + STORAGE_TIMEOUT_MS,
    };
    // Invalid registration or failed Outlook journal recovery must not lock Gmail.
    const outlook = await OutlookGraphConnector.open(
      {
        accounts,
        secrets,
        clientId: outlookClientId,
        openBrowser: this.options.openBrowser,
      },
      context,
    ).catch(() => undefined);
    if (this.stopped) {
      await outlook?.dispose(context);
      return;
    }
    if (outlook) this.connectors.register(outlook);
    this.storage = mode;
  }
}
