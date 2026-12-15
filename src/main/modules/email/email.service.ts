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
  EmailConnection,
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

interface ConnectionAttempt {
  account: EmailAccountContext;
  connector?: EmailConnector;
  rollbackStarted: boolean;
  registrationCommitted: boolean;
}

interface DisconnectAttempt {
  accountId?: string;
  invalidationCommitted: boolean;
}

interface OperationExecution {
  startedAt: number;
  controller: AbortController;
  context: EmailOperationContext;
  cancel: () => void;
  timer?: ReturnType<typeof setTimeout>;
  onAbort?: () => void;
}

const MAX_TIMER_DELAY_MS = 2_147_483_647;

const UNAVAILABLE_FAILURE_CODES: readonly EmailErrorCode[] = [
  'CONNECTION_FAILED',
  'TIMEOUT',
  'RATE_LIMITED',
];

const ACCOUNT_FAILURE_CODES: readonly EmailErrorCode[] = [
  'AUTHENTICATION_FAILED',
  'PERMISSION_DENIED',
  'CONNECTION_FAILED',
  'TIMEOUT',
  'RATE_LIMITED',
  'PROVIDER_ERROR',
];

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

function createOperationExecution(
  options: EmailOperationOptions,
  budget: number,
): OperationExecution {
  const startedAt = Date.now();
  const controller = new AbortController();
  const deadline = Math.min(options.deadline ?? Infinity, startedAt + budget);

  return {
    startedAt,
    controller,
    context: { signal: controller.signal, deadline },
    cancel: () => controller.abort(new EmailError('CANCELLED')),
  };
}

/** In-process email facade; message operations are read-only. No fallback. */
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
      const invalidBudget =
        !Number.isSafeInteger(budget) ||
        budget <= 0 ||
        budget > MAX_TIMER_DELAY_MS;

      if (invalidBudget) {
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
    const attempt: ConnectionAttempt = {
      account: { accountId: crypto.randomUUID() },
      rollbackStarted: false,
      registrationCommitted: false,
    };

    try {
      return await this.execute(
        'accounts.connect',
        options,
        (ctx) => this.connectAccount(input, attempt, ctx),
        this.setupTimeoutMs,
      );
    } catch (error) {
      const rollback = this.rollbackConnection(attempt);

      if (rollback) {
        await rollback;
      }

      throw error;
    }
  }

  async disconnect(
    input: EmailAccountRequest,
    options: EmailOperationOptions = {},
  ): Promise<void> {
    const attempt: DisconnectAttempt = { invalidationCommitted: false };

    try {
      await this.execute('accounts.disconnect', options, (ctx) =>
        this.disconnectAccount(input, attempt, ctx),
      );
    } catch (error) {
      this.recordDisconnectFailure(attempt, error);

      throw error;
    } finally {
      if (attempt.accountId) {
        this.disconnecting.delete(attempt.accountId);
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

        const mismatchedIdentity =
          message.accountId !== accountId || message.id !== messageId;

        if (mismatchedIdentity) {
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
      () => this.disposeConnectors(),
      this.operationTimeoutMs,
      true,
    );

    return this.disposal;
  }

  private async connectAccount(
    input: EmailConnectRequest,
    attempt: ConnectionAttempt,
    ctx: EmailOperationContext,
  ): Promise<EmailAccount> {
    const request = validate(emailConnectRequestSchema, input, 'INVALID_QUERY');
    const connector = this.connectors.get(request.connectorId);
    attempt.connector = connector;

    const pending = connector.connect(attempt.account, request.setup, ctx);

    // Retry idempotent rollback if an aborted adapter creates state late.
    const cleanupLateSetup = () => {
      if (ctx.signal.aborted && attempt.rollbackStarted) {
        void this.rollbackSetup(connector, attempt.account);
      }
    };

    void pending.then(cleanupLateSetup, cleanupLateSetup);

    const connection = validate(
      connectionSchema,
      await pending,
      'PROVIDER_ERROR',
    );

    this.checkActive(ctx);

    const metadata = this.registerAccount(
      attempt.account.accountId,
      connector.id,
      connection,
    );
    attempt.registrationCommitted = true;

    return metadata;
  }

  private registerAccount(
    accountId: string,
    connectorId: string,
    connection: EmailConnection,
  ): EmailAccount {
    const metadata = validate(
      emailAccountSchema,
      {
        id: accountId,
        connectorId,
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
      account: metadata,
      accountKey: connection.accountKey,
      usable: true,
    });

    return metadata;
  }

  private rollbackConnection(
    attempt: ConnectionAttempt,
  ): Promise<void> | undefined {
    if (attempt.registrationCommitted) {
      try {
        this.accounts.remove(attempt.account.accountId);
      } catch (persistenceError) {
        // Retain credentials if a late deadline/cancellation committed an
        // account whose durable registration cannot be removed.
        throw safeEmailError(persistenceError);
      }
    }

    if (attempt.connector) {
      attempt.rollbackStarted = true;

      return this.rollbackSetup(attempt.connector, attempt.account);
    }

    return undefined;
  }

  private async rollbackSetup(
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
      // Telemetry records cleanup failure; preserve the original setup error.
    }
  }

  private async disconnectAccount(
    input: EmailAccountRequest,
    attempt: DisconnectAttempt,
    ctx: EmailOperationContext,
  ): Promise<void> {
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
    attempt.accountId = accountId;

    this.accounts.update({ ...entry, usable: false });
    attempt.invalidationCommitted = true;

    this.cancelAccount(accountId);

    const connector = this.connectors.get(entry.account.connectorId);
    await connector.disconnect({ accountId }, ctx);

    this.checkActive(ctx);
    this.accounts.remove(accountId);
  }

  private recordDisconnectFailure(
    attempt: DisconnectAttempt,
    error: unknown,
  ): void {
    if (!attempt.accountId || !attempt.invalidationCommitted) {
      return;
    }

    try {
      this.updateFailure(attempt.accountId, safeEmailError(error), false);
    } catch (persistenceError) {
      // Durable invalidation keeps cleanup retryable even if saving its final
      // failure status is impossible.
      throw safeEmailError(persistenceError);
    }
  }

  private async disposeConnectors(): Promise<void> {
    const pending = this.connectors
      .list()
      .map((connector) =>
        this.execute(
          'connector.dispose',
          {},
          (ctx) => connector.dispose(ctx),
          this.operationTimeoutMs,
          true,
        ),
      );
    const results = await Promise.allSettled(pending);
    const failed = results.find((result) => result.status === 'rejected');

    if (failed?.status === 'rejected') {
      throw failed.reason;
    }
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
    const hasInvalidItems = page.items.some((item, index) => {
      const belongsToAnotherAccount = item.accountId !== accountId;

      if (belongsToAnotherAccount) {
        return true;
      }

      const previousItem = page.items[index - 1];
      const outOfOrder = index > 0 && previousItem.receivedAt < item.receivedAt;

      return outOfOrder;
    });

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
    } else if (UNAVAILABLE_FAILURE_CODES.includes(error.code)) {
      state = 'unavailable';
    }

    const status: EmailAccountStatus = {
      state,
      failureCategory: error.code,
      lastCheckedAt: new Date().toISOString(),
    };

    this.accounts.update({
      ...entry,
      usable,
      account: { ...entry.account, status },
    });
  }

  private recordAccountFailure(accountId: string, error: EmailError): void {
    if (ACCOUNT_FAILURE_CODES.includes(error.code)) {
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

  private async execute<T>(
    operation: string,
    options: EmailOperationOptions,
    run: (ctx: EmailOperationContext) => Promise<T>,
    budget: number = this.operationTimeoutMs,
    allowDisposed = false,
  ): Promise<T> {
    const execution = createOperationExecution(options, budget);
    const { context, controller, startedAt } = execution;
    let failure: EmailError | undefined;

    try {
      const aborted = this.startOperation(execution, options, allowDisposed);
      const result = await Promise.race([run(context), aborted]);

      this.checkActive(context);

      return result;
    } catch (error) {
      failure = safeEmailError(error);
      failure = this.recordOperationFailure(operation, context, failure);

      // A timeout detected after synchronous work must also abort the adapter.
      if (failure.code === 'TIMEOUT') {
        controller.abort(failure);
      }

      throw failure;
    } finally {
      this.finishOperation(execution, options);
      this.recordOperation(operation, startedAt, failure);
    }
  }

  private startOperation(
    execution: OperationExecution,
    options: EmailOperationOptions,
    allowDisposed: boolean,
  ): Promise<never> {
    const { context, controller, startedAt, cancel } = execution;
    const { signal, deadline } = context;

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

    if (deadline <= startedAt) {
      controller.abort(new EmailError('TIMEOUT'));
    }

    this.checkActive(context);
    this.active.set(context, { controller });

    const aborted = new Promise<never>((_, reject) => {
      const onAbort = () => reject(safeEmailError(signal.reason));
      execution.onAbort = onAbort;
      signal.addEventListener('abort', onAbort, { once: true });
    });

    execution.timer = setTimeout(
      () => controller.abort(new EmailError('TIMEOUT')),
      Math.max(0, deadline - Date.now()),
    );

    return aborted;
  }

  private finishOperation(
    execution: OperationExecution,
    options: EmailOperationOptions,
  ): void {
    const { context, cancel, timer, onAbort } = execution;

    clearTimeout(timer);
    options.signal?.removeEventListener('abort', cancel);

    if (onAbort) {
      context.signal.removeEventListener('abort', onAbort);
    }

    this.active.delete(context);
  }

  private recordOperationFailure(
    operation: string,
    ctx: EmailOperationContext,
    failure: EmailError,
  ): EmailError {
    const accountId = this.active.get(ctx)?.accountId;

    // Active tests report timeouts; cancelled reads leave cached status alone.
    const shouldRecordFailure =
      !ctx.signal.aborted || operation === 'accounts.test';

    if (
      !accountId ||
      !shouldRecordFailure ||
      !this.accounts.get(accountId)?.usable
    ) {
      return failure;
    }

    try {
      this.recordAccountFailure(accountId, failure);
    } catch (persistenceError) {
      return safeEmailError(persistenceError);
    }

    return failure;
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
