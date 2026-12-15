import type {
  EmailAccountStatus,
  EmailFolder,
  EmailListQuery,
  EmailMessage,
  EmailPage,
  EmailSearchQuery,
} from '../../../shared/contracts/email';

export interface EmailOperationContext {
  signal: AbortSignal;
  /** Absolute epoch milliseconds; includes all work inside the connector. */
  deadline: number;
}

export interface EmailAccountContext {
  accountId: string;
}

export interface EmailConnection {
  /** Connector-normalised identity, used only for duplicate registration. */
  accountKey: string;
  emailAddress: string;
  displayName?: string;
  status: EmailAccountStatus;
}

/**
 * Connectors own setup validation, credentials and account-private state keyed
 * by accountId. No private state or credentials may appear in returned models.
 * Connect is provisional until the service registers it. abortConnect must be
 * idempotent, clean partial setup, and never damage another registration.
 * All methods must cooperate with cancellation, including setup rollback.
 *
 * List/search are non-recursive, inbox-scoped when folderId is absent, and
 * newest-first. All explicit constraints are ANDed or fail with a common error.
 * Cursors bind operation, account, filters and limit; reject stale/mismatched
 * continuations. IDs are account-scoped opaque references. Read never marks
 * mail read. No connector method may log content, credentials or raw errors.
 */
export interface EmailConnector {
  readonly id: string;
  connect(
    account: EmailAccountContext,
    setup: unknown,
    operation: EmailOperationContext,
  ): Promise<EmailConnection>;
  abortConnect(
    account: EmailAccountContext,
    operation: EmailOperationContext,
  ): Promise<void>;
  disconnect(
    account: EmailAccountContext,
    operation: EmailOperationContext,
  ): Promise<void>;
  /** Cached status only: no live connectivity check. */
  status(
    account: EmailAccountContext,
    operation: EmailOperationContext,
  ): Promise<EmailAccountStatus>;
  testConnection(
    account: EmailAccountContext,
    operation: EmailOperationContext,
  ): Promise<EmailAccountStatus>;
  list(
    account: EmailAccountContext,
    query: EmailListQuery,
    operation: EmailOperationContext,
  ): Promise<EmailPage>;
  search(
    account: EmailAccountContext,
    query: EmailSearchQuery,
    operation: EmailOperationContext,
  ): Promise<EmailPage>;
  listFolders(
    account: EmailAccountContext,
    operation: EmailOperationContext,
  ): Promise<EmailFolder[]>;
  read(
    account: EmailAccountContext,
    messageId: string,
    operation: EmailOperationContext,
  ): Promise<EmailMessage>;
  /** Release resources only; never revoke/delete configured credentials. */
  dispose(operation: EmailOperationContext): Promise<void>;
}
