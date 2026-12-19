import {
  emailIdentifierSchema,
  type EmailAccount,
} from '../../../shared/contracts/email';
import type { EmailConnector } from './connector';
import { EmailError } from './email.error';

export class EmailConnectorRegistry {
  private readonly connectors = new Map<string, EmailConnector>();

  constructor(connectors: EmailConnector[] = []) {
    for (const connector of connectors) this.register(connector);
  }

  register(connector: EmailConnector): void {
    if (!emailIdentifierSchema.safeParse(connector.id).success) {
      throw new EmailError('INVALID_QUERY');
    }
    if (this.connectors.has(connector.id)) throw new EmailError('CONFLICT');
    const methods = [
      'connect',
      'abortConnect',
      'disconnect',
      'status',
      'testConnection',
      'list',
      'search',
      'listFolders',
      'read',
      'dispose',
    ] as const;
    if (methods.some((method) => typeof connector[method] !== 'function')) {
      throw new EmailError('UNSUPPORTED_OPERATION');
    }
    this.connectors.set(connector.id, connector);
  }

  get(id: string): EmailConnector {
    const connector = this.connectors.get(id);
    if (!connector) throw new EmailError('CONNECTOR_NOT_FOUND');
    return connector;
  }

  list(): EmailConnector[] {
    return [...this.connectors.values()];
  }
}

export interface EmailAccountRegistration {
  account: EmailAccount;
  accountKey: string;
  /** False after a failed/in-progress disconnect; retry disconnect to remove. */
  usable: boolean;
}

/** Synchronous atomic metadata boundary; never stores connector-private state. */
export interface EmailAccountRegistry {
  list(): EmailAccountRegistration[];
  get(id: string): EmailAccountRegistration | undefined;
  add(registration: EmailAccountRegistration): void;
  update(registration: EmailAccountRegistration): void;
  remove(id: string): void;
}

export class InMemoryEmailAccountRegistry implements EmailAccountRegistry {
  private readonly accounts = new Map<string, EmailAccountRegistration>();

  list(): EmailAccountRegistration[] {
    return structuredClone([...this.accounts.values()]);
  }

  get(id: string): EmailAccountRegistration | undefined {
    const entry = this.accounts.get(id);
    return entry ? structuredClone(entry) : undefined;
  }

  add(entry: EmailAccountRegistration): void {
    const duplicate = this.list().some(
      (existing) =>
        existing.account.connectorId === entry.account.connectorId &&
        existing.accountKey === entry.accountKey,
    );
    if (this.accounts.has(entry.account.id) || duplicate) {
      throw new EmailError('CONFLICT');
    }
    this.accounts.set(entry.account.id, structuredClone(entry));
  }

  update(entry: EmailAccountRegistration): void {
    if (!this.accounts.has(entry.account.id)) {
      throw new EmailError('ACCOUNT_NOT_FOUND');
    }
    this.accounts.set(entry.account.id, structuredClone(entry));
  }

  remove(id: string): void {
    this.accounts.delete(id);
  }
}
