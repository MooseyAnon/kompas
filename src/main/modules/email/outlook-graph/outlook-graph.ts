import { z } from 'zod';
import type {
  EmailAccountStatus,
  EmailFolder,
  EmailListQuery,
  EmailMessage,
  EmailPage,
  EmailSearchQuery,
} from '../../../../shared/contracts/email';
import type {
  EmailAccountContext as Account,
  EmailConnection,
  EmailConnector,
  EmailOperationContext as Context,
} from '../connector';
import { EmailError, safeEmailError } from '../email.error';
import type {
  EmailAccountRegistration,
  EmailAccountRegistry,
} from '../registries';
import { OutlookAuth } from './auth';
import { Graph } from './graph';
import { folderIdentity, folders, readMessage, References } from './mail';
import { Pages } from './pages';

type Auth = Pick<
  OutlookAuth,
  'prepare' | 'rollback' | 'disconnect' | 'dispose' | 'acquire'
>;

type Options = Parameters<typeof OutlookAuth.open>[0] & {
  accounts: EmailAccountRegistry;
};

export class OutlookGraphConnector implements EmailConnector {
  readonly id = 'outlook-graph';
  private readonly shutdown = new AbortController();
  private readonly pages = new Pages();

  constructor(
    private readonly accounts: EmailAccountRegistry,
    private readonly auth: Auth,
    private readonly transport: typeof fetch = fetch,
  ) {}

  static async open(
    options: Options,
    ctx: Context,
  ): Promise<OutlookGraphConnector> {
    return new OutlookGraphConnector(
      options.accounts,
      await OutlookAuth.open(options, ctx),
    );
  }

  /** Exclusive reset only: stop admission and await service disposal first.
   * Opening reconciles journaled orphans before deleting registered secrets. */
  static async reset(options: Options, ctx: Context): Promise<void> {
    const connector = await this.open(options, ctx);
    try {
      for (const entry of options.accounts.list()) {
        if (entry.account.connectorId !== connector.id) continue;

        connector.check(ctx);
        options.accounts.update({ ...entry, usable: false });
        await connector.disconnect({ accountId: entry.account.id }, ctx);
        connector.check(ctx);
        options.accounts.remove(entry.account.id);
      }

      connector.check(ctx);
      await options.secrets.delete(connector.id, 'pending-setups');
    } catch (error) {
      throw safeEmailError(error);
    } finally {
      await connector.dispose(ctx);
    }
  }

  async connect(
    { accountId }: Account,
    setup: unknown,
    ctx: Context,
  ): Promise<EmailConnection> {
    this.check(ctx);
    if (!z.strictObject({}).safeParse(setup).success) {
      throw new EmailError('INVALID_QUERY');
    }

    return this.auth.prepare(accountId, ctx);
  }

  abortConnect({ accountId }: Account, ctx: Context): Promise<void> {
    return this.auth.rollback(accountId, ctx);
  }

  async disconnect({ accountId }: Account, ctx: Context): Promise<void> {
    this.check(ctx);
    this.pages.clear(accountId);

    await this.auth.disconnect(accountId, ctx);
  }

  async status(
    { accountId }: Account,
    ctx: Context,
  ): Promise<EmailAccountStatus> {
    this.check(ctx);
    return this.entry(accountId).account.status;
  }

  testConnection(account: Account, ctx: Context): Promise<EmailAccountStatus> {
    return this.run(account, ctx, async (graph) => {
      await folderIdentity(graph, 'inbox');
      return {
        state: 'connected' as const,
        lastCheckedAt: new Date().toISOString(),
      };
    });
  }

  list(
    account: Account,
    query: EmailListQuery,
    ctx: Context,
  ): Promise<EmailPage> {
    return this.run(account, ctx, (graph, refs) =>
      this.pages.fetch(graph, refs, 'list', query),
    );
  }

  search(
    account: Account,
    query: EmailSearchQuery,
    ctx: Context,
  ): Promise<EmailPage> {
    return this.run(account, ctx, (graph, refs) =>
      this.pages.fetch(graph, refs, 'search', query),
    );
  }

  listFolders(account: Account, ctx: Context): Promise<EmailFolder[]> {
    return this.run(account, ctx, folders);
  }

  read(
    account: Account,
    messageId: string,
    ctx: Context,
  ): Promise<EmailMessage> {
    return this.run(account, ctx, (graph, refs) =>
      readMessage(graph, refs, messageId),
    );
  }

  async dispose(ctx: Context): Promise<void> {
    this.shutdown.abort();
    this.pages.clear();

    const signal = AbortSignal.any([
      ctx.signal,
      AbortSignal.timeout(Math.max(0, ctx.deadline - Date.now())),
    ]);
    const stopped = Promise.withResolvers<never>();

    const abort = () =>
      stopped.reject(
        new EmailError(ctx.signal.aborted ? 'CANCELLED' : 'TIMEOUT'),
      );
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();

    try {
      await Promise.race([this.auth.dispose(), stopped.promise]);
    } finally {
      signal.removeEventListener('abort', abort);
    }
  }

  private entry(id: string): EmailAccountRegistration {
    const entry = this.accounts.get(id);
    if (!entry?.usable || entry.account.connectorId !== this.id) {
      throw new EmailError('ACCOUNT_NOT_FOUND');
    }

    return entry;
  }

  private check(ctx: Context): void {
    if (Date.now() >= ctx.deadline) throw new EmailError('TIMEOUT');
    if (this.shutdown.signal.aborted || ctx.signal.aborted)
      throw new EmailError('CANCELLED');
  }

  private async run<T>(
    { accountId }: Account,
    ctx: Context,
    work: (graph: Graph, refs: References) => Promise<T>,
  ): Promise<T> {
    const signal = AbortSignal.any([
      this.shutdown.signal,
      ctx.signal,
      AbortSignal.timeout(Math.max(0, ctx.deadline - Date.now())),
    ]);
    const operation = { ...ctx, signal };
    try {
      this.check(operation);
      const { accountKey } = this.entry(accountId);

      const check = () => {
        this.check(operation);
        if (this.entry(accountId).accountKey !== accountKey)
          throw new EmailError('ACCOUNT_NOT_FOUND');
      };
      const graph = new Graph(this.transport, signal, check, (force) =>
        this.auth.acquire(accountId, operation, force),
      );

      const result = await work(graph, new References(accountId, accountKey));
      check();

      return result;
    } catch (error) {
      this.check(operation);
      throw safeEmailError(error);
    }
  }
}
