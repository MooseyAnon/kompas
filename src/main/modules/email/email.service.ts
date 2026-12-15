import { z } from 'zod';
import {
  EMAIL_LIMITS,
  emailAccountRequestSchema,
  emailAccountSchema,
  emailAccountsSchema,
  emailAccountStatusSchema,
  emailConnectRequestSchema,
  emailFoldersSchema,
  emailIdentifierSchema,
  emailMessageSchema,
  emailPageSchema,
  emailReadRequestSchema,
  listEmailsRequestSchema,
  searchEmailsRequestSchema,
  type EmailAccount,
  type EmailAccountRequest,
  type EmailAccountStatus,
  type EmailConnectRequest,
  type EmailErrorCode,
  type EmailFolder,
  type EmailMessage,
  type EmailPage,
  type EmailReadRequest,
  type ListEmailsRequest,
  type SearchEmailsRequest,
} from '../../../shared/contracts/email';
import type {
  RecordRunInput,
  TelemetryService,
} from '../telemetry/telemetry.service';
import type {
  EmailAccountContext,
  EmailConnector,
  EmailOperationContext,
} from './connector';
import { EmailError, safeEmailError } from './email.error';
import {
  EmailConnectorRegistry,
  InMemoryEmailAccountRegistry,
  type EmailAccountRegistration,
  type EmailAccountRegistry,
} from './registries';

export interface EmailOperationOptions {
  signal?: AbortSignal;
  /** Trusted caller's absolute epoch-ms budget, capped by service policy. */
  deadline?: number;
}

export interface EmailServiceDeps {
  connectors: EmailConnectorRegistry;
  accounts?: EmailAccountRegistry;
  telemetry?: Pick<TelemetryService, 'record'>;
  operationTimeoutMs?: number;
  setupTimeoutMs?: number;
}

interface ActiveOperation {
  controller: AbortController;
  accountId?: string;
}

const connectionSchema = z
  .object({
    accountKey: emailIdentifierSchema,
    emailAddress: emailIdentifierSchema,
    displayName: z.string().optional(),
    status: emailAccountStatusSchema,
  })
  .strict();

function validate<T>(
  schema: z.ZodType<T>,
  input: unknown,
  code: EmailErrorCode,
): T {
  const parsed = schema.safeParse(input);

  if (!parsed.success) {
    throw new EmailError(code);
  }

  return parsed.data;
}

/** In-process read-only facade. No implicit account or provider fallback. */
export class EmailService {
  private readonly connectors: EmailConnectorRegistry;
  private readonly accounts: EmailAccountRegistry;
  private readonly telemetry?: Pick<TelemetryService, 'record'>;
  private readonly operationTimeoutMs: number;
  private readonly setupTimeoutMs: number;
  private readonly active = new Map<EmailOperationContext, ActiveOperation>();
  private readonly disconnecting = new Set<string>();
  private disposed = false;
  private disposal?: Promise<void>;

  constructor(deps: EmailServiceDeps) {
    this.connectors = deps.connectors;
    this.accounts = deps.accounts ?? new InMemoryEmailAccountRegistry();
    this.telemetry = deps.telemetry;
    this.operationTimeoutMs =
      deps.operationTimeoutMs ?? EMAIL_LIMITS.operationTimeoutMs;
    this.setupTimeoutMs = deps.setupTimeoutMs ?? EMAIL_LIMITS.setupTimeoutMs;

    for (const budget of [this.operationTimeoutMs, this.setupTimeoutMs]) {
      if (
        !Number.isSafeInteger(budget) ||
        budget <= 0 ||
        budget > 2_147_483_647
      ) {
        throw new EmailError('INVALID_QUERY');
      }
    }
  }

  async listAccounts(
    options: EmailOperationOptions = {},
  ): Promise<EmailAccount[]> {
    return this.execute('accounts.list', options, async () =>
      validate(
        emailAccountsSchema,
        this.accounts.list().map((entry) => entry.account),
        'PROVIDER_ERROR',
      ),
    );
  }

  async connect(
    input: EmailConnectRequest,
    options: EmailOperationOptions = {},
  ): Promise<EmailAccount> {
    const account = { accountId: crypto.randomUUID() };
    let connector: EmailConnector | undefined;
    let rollbackStarted = false;

    try {
      return await this.execute(
        'accounts.connect',
        options,
        async (ctx) => {
          const request = validate(
            emailConnectRequestSchema,
            input,
            'INVALID_QUERY',
          );

          connector = this.connectors.get(request.connectorId);
          const selected = connector;
          const pending = selected.connect(account, request.setup, ctx);

          // An uncooperative adapter cannot publish late data/registration. Also
          // retry idempotent rollback if it creates state after initial rollback.
          const cleanupLateSetup = () => {
            if (ctx.signal.aborted && rollbackStarted) {
              void this.rollback(selected, account);
            }
          };

          void pending.then(cleanupLateSetup, cleanupLateSetup);

          const connection = validate(
            connectionSchema,
            await pending,
            'PROVIDER_ERROR',
          );

          this.checkActive(ctx);

          const registered = validate(
            emailAccountSchema,
            {
              id: account.accountId,
              connectorId: selected.id,
              emailAddress: connection.emailAddress,
              ...(connection.displayName === undefined
                ? {}
                : { displayName: connection.displayName }),
              status: connection.status,
              createdAt: new Date().toISOString(),
            },
            'PROVIDER_ERROR',
          );

          this.accounts.add({
            account: registered,
            accountKey: connection.accountKey,
            usable: true,
          });

          return registered;
        },
        this.setupTimeoutMs,
      );
    } catch (error) {
      this.accounts.remove(account.accountId);

      if (connector) {
        rollbackStarted = true;
        await this.rollback(connector, account);
      }

      throw error;
    }
  }

  async disconnect(
    input: EmailAccountRequest,
    options: EmailOperationOptions = {},
  ): Promise<void> {
    let claimedId: string | undefined;

    try {
      await this.execute('accounts.disconnect', options, async (ctx) => {
        const { accountId } = validate(
          emailAccountRequestSchema,
          input,
          'INVALID_QUERY',
        );
        const entry = this.requireAccount(accountId);

        if (this.disconnecting.has(accountId)) {
          throw new EmailError('CONFLICT');
        }

        this.disconnecting.add(accountId);
        claimedId = accountId;
        this.accounts.update({ ...entry, usable: false });
        this.cancelAccount(accountId);

        await this.connectors
          .get(entry.account.connectorId)
          .disconnect({ accountId }, ctx);

        this.checkActive(ctx);
        this.accounts.remove(accountId);
      });
    } catch (error) {
      if (claimedId) {
        this.updateFailure(claimedId, safeEmailError(error), false);
      }

      throw error;
    } finally {
      if (claimedId) {
        this.disconnecting.delete(claimedId);
      }
    }
  }

  /** Last known integration state; never probes a connector or network socket. */
  async status(
    input: EmailAccountRequest,
    options: EmailOperationOptions = {},
  ): Promise<EmailAccountStatus> {
    return this.execute('accounts.status', options, async () => {
      const { accountId } = validate(
        emailAccountRequestSchema,
        input,
        'INVALID_QUERY',
      );
      const entry = this.requireAccount(accountId);

      return validate(
        emailAccountStatusSchema,
        entry.account.status,
        'PROVIDER_ERROR',
      );
    });
  }

  async testConnection(
    input: EmailAccountRequest,
    options: EmailOperationOptions = {},
  ): Promise<EmailAccountStatus> {
    return this.execute('accounts.test', options, async (ctx) => {
      const { accountId } = validate(
        emailAccountRequestSchema,
        input,
        'INVALID_QUERY',
      );

      return this.withAccount(accountId, ctx, async (connector, account) => {
        const status = validate(
          emailAccountStatusSchema,
          await connector.testConnection(account, ctx),
          'PROVIDER_ERROR',
        );

        this.checkActive(ctx);

        if (status.state !== 'connected') {
          throw new EmailError(status.failureCategory ?? 'CONNECTION_FAILED');
        }

        this.saveStatus(accountId, status);

        return status;
      });
    });
  }

  async list(
    input: ListEmailsRequest,
    options: EmailOperationOptions = {},
  ): Promise<EmailPage> {
    return this.execute('list', options, async (ctx) => {
      const query = validate(listEmailsRequestSchema, input, 'INVALID_QUERY');

      return this.withAccount(
        query.accountId,
        ctx,
        async (connector, account) =>
          this.validatePage(
            await connector.list(account, query, ctx),
            query.accountId,
            query.limit,
          ),
      );
    });
  }

  async search(
    input: SearchEmailsRequest,
    options: EmailOperationOptions = {},
  ): Promise<EmailPage> {
    return this.execute('search', options, async (ctx) => {
      const query = validate(searchEmailsRequestSchema, input, 'INVALID_QUERY');

      return this.withAccount(
        query.accountId,
        ctx,
        async (connector, account) =>
          this.validatePage(
            await connector.search(account, query, ctx),
            query.accountId,
            query.limit,
          ),
      );
    });
  }

  async listFolders(
    input: EmailAccountRequest,
    options: EmailOperationOptions = {},
  ): Promise<EmailFolder[]> {
    return this.execute('listFolders', options, async (ctx) => {
      const { accountId } = validate(
        emailAccountRequestSchema,
        input,
        'INVALID_QUERY',
      );

      return this.withAccount(accountId, ctx, async (connector, account) =>
        validate(
          emailFoldersSchema,
          await connector.listFolders(account, ctx),
          'PROVIDER_ERROR',
        ),
      );
    });
  }

  async read(
    input: EmailReadRequest,
    options: EmailOperationOptions = {},
  ): Promise<EmailMessage> {
    return this.execute('read', options, async (ctx) => {
      const { accountId, messageId } = validate(
        emailReadRequestSchema,
        input,
        'INVALID_QUERY',
      );

      return this.withAccount(accountId, ctx, async (connector, account) => {
        const message = validate(
          emailMessageSchema,
          await connector.read(account, messageId, ctx),
          'PROVIDER_ERROR',
        );

        if (message.accountId !== accountId || message.id !== messageId) {
          throw new EmailError('PROVIDER_ERROR');
        }

        return message;
      });
    });
  }

  /** Idempotent resource release; never disconnects/removes accounts. */
  dispose(): Promise<void> {
    if (this.disposal) {
      return this.disposal;
    }

    this.disposed = true;

    for (const { controller } of this.active.values()) {
      controller.abort(new EmailError('CANCELLED'));
    }

    this.disposal = this.execute(
      'dispose',
      {},
      async () => {
        const results = await Promise.allSettled(
          this.connectors
            .list()
            .map((connector) =>
              this.execute(
                'connector.dispose',
                {},
                (ctx) => connector.dispose(ctx),
                this.operationTimeoutMs,
                true,
              ),
            ),
        );
        const failed = results.find((result) => result.status === 'rejected');

        if (failed?.status === 'rejected') {
          throw failed.reason;
        }
      },
      this.operationTimeoutMs,
      true,
    );

    return this.disposal;
  }

  private requireAccount(id: string): EmailAccountRegistration {
    const entry = this.accounts.get(id);

    if (!entry) {
      throw new EmailError('ACCOUNT_NOT_FOUND');
    }

    return entry;
  }

  private async withAccount<T>(
    accountId: string,
    ctx: EmailOperationContext,
    run: (
      connector: EmailConnector,
      account: EmailAccountContext,
    ) => Promise<T>,
  ): Promise<T> {
    const entry = this.requireAccount(accountId);

    if (!entry.usable) {
      throw new EmailError('CONFLICT');
    }

    const active = this.active.get(ctx);

    if (active) {
      active.accountId = accountId;
    }

    const connector = this.connectors.get(entry.account.connectorId);
    const value = await run(connector, { accountId });

    this.checkActive(ctx);

    return value;
  }

  private validatePage(
    raw: unknown,
    accountId: string,
    limit: number,
  ): EmailPage {
    const page = validate(emailPageSchema, raw, 'PROVIDER_ERROR');
    const exceedsLimit = page.items.length > limit;
    const hasInvalidItems = page.items.some(
      (item, index) =>
        item.accountId !== accountId ||
        (index > 0 && page.items[index - 1].receivedAt < item.receivedAt),
    );

    if (exceedsLimit || hasInvalidItems) {
      throw new EmailError('PROVIDER_ERROR');
    }

    return page;
  }

  private saveStatus(accountId: string, status: EmailAccountStatus): void {
    const entry = this.requireAccount(accountId);

    this.accounts.update({ ...entry, account: { ...entry.account, status } });
  }

  private updateFailure(
    accountId: string,
    error: EmailError,
    usable: boolean,
  ): void {
    const entry = this.accounts.get(accountId);

    if (!entry) {
      return;
    }

    let state: EmailAccountStatus['state'] = 'error';

    if (error.code === 'AUTHENTICATION_FAILED') {
      state = 'reauthentication_required';
    } else if (
      ['CONNECTION_FAILED', 'TIMEOUT', 'RATE_LIMITED'].includes(error.code)
    ) {
      state = 'unavailable';
    }

    this.accounts.update({
      ...entry,
      usable,
      account: {
        ...entry.account,
        status: {
          state,
          failureCategory: error.code,
          lastCheckedAt: new Date().toISOString(),
        },
      },
    });
  }

  private recordAccountFailure(accountId: string, error: EmailError): void {
    if (
      [
        'AUTHENTICATION_FAILED',
        'PERMISSION_DENIED',
        'CONNECTION_FAILED',
        'TIMEOUT',
        'RATE_LIMITED',
        'PROVIDER_ERROR',
      ].includes(error.code)
    ) {
      this.updateFailure(accountId, error, true);
    }
  }

  private cancelAccount(id: string): void {
    for (const active of this.active.values()) {
      if (active.accountId === id) {
        active.controller.abort(new EmailError('CANCELLED'));
      }
    }
  }

  private checkActive(ctx: EmailOperationContext): void {
    if (ctx.signal.aborted) {
      throw safeEmailError(ctx.signal.reason);
    }

    if (Date.now() >= ctx.deadline) {
      throw new EmailError('TIMEOUT');
    }
  }

  private async rollback(
    connector: EmailConnector,
    account: EmailAccountContext,
  ): Promise<void> {
    try {
      await this.execute(
        'accounts.rollback',
        {},
        (ctx) => connector.abortConnect(account, ctx),
        this.operationTimeoutMs,
        true,
      );
    } catch {
      // Failure is safely observable; the provisional account is never exposed.
    }
  }

  private async execute<T>(
    operation: string,
    options: EmailOperationOptions,
    run: (ctx: EmailOperationContext) => Promise<T>,
    budget: number = this.operationTimeoutMs,
    allowDisposed = false,
  ): Promise<T> {
    const started = Date.now();
    const controller = new AbortController();
    const deadline = Math.min(options.deadline ?? Infinity, started + budget);
    const ctx = { signal: controller.signal, deadline };
    const cancel = () => controller.abort(new EmailError('CANCELLED'));

    let failure: EmailError | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;

    try {
      if (this.disposed && !allowDisposed) {
        throw new EmailError('CANCELLED');
      }

      if (!Number.isFinite(deadline)) {
        throw new EmailError('INVALID_QUERY');
      }

      options.signal?.addEventListener('abort', cancel, { once: true });

      if (options.signal?.aborted) {
        cancel();
      }

      if (deadline <= started) {
        controller.abort(new EmailError('TIMEOUT'));
      }

      this.checkActive(ctx);
      this.active.set(ctx, { controller });

      const aborted = new Promise<never>((_, reject) => {
        onAbort = () => reject(safeEmailError(controller.signal.reason));
        controller.signal.addEventListener('abort', onAbort, { once: true });
      });

      timer = setTimeout(
        () => controller.abort(new EmailError('TIMEOUT')),
        Math.max(0, deadline - Date.now()),
      );

      const result = await Promise.race([run(ctx), aborted]);

      this.checkActive(ctx);

      return result;
    } catch (error) {
      failure = safeEmailError(error);

      const accountId = this.active.get(ctx)?.accountId;
      // Active tests report timeouts; cancelled reads leave cached status alone.
      const shouldRecordFailure =
        !ctx.signal.aborted || operation === 'accounts.test';

      if (
        accountId &&
        shouldRecordFailure &&
        this.accounts.get(accountId)?.usable
      ) {
        this.recordAccountFailure(accountId, failure);
      }

      // A timeout detected after synchronous work must also abort the adapter.
      if (failure.code === 'TIMEOUT') {
        controller.abort(failure);
      }

      throw failure;
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', cancel);

      if (onAbort) {
        controller.signal.removeEventListener('abort', onAbort);
      }

      this.active.delete(ctx);
      this.recordOperation(operation, started, failure);
    }
  }

  private recordOperation(
    operation: string,
    started: number,
    failure?: EmailError,
  ): void {
    let outcome: RecordRunInput['outcome'] = 'success';

    if (failure) {
      outcome = failure.code === 'CANCELLED' ? 'cancelled' : 'failure';
    }

    try {
      this.telemetry?.record({
        moduleId: 'email',
        operation,
        outcome,
        startedAt: new Date(started).toISOString(),
        durationMs: Date.now() - started,
        errorCode: failure?.code ?? null,
      });
    } catch {
      // Observability must not change mailbox operation outcomes.
    }
  }
}
