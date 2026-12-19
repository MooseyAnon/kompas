import { z } from 'zod';
import type { SqliteDatabase } from '../../core/db/connection';
import {
  emailAccountSchema,
  emailIdentifierSchema,
} from '../../../shared/contracts/email';
import { EmailError, safeEmailError } from './email.error';
import type {
  EmailAccountRegistration,
  EmailAccountRegistry,
} from './registries';

const registrationSchema = z
  .object({
    account: emailAccountSchema,
    accountKey: emailIdentifierSchema,
    usable: z.boolean(),
  })
  .strict();

interface Row {
  id: string;
  connector_id: string;
  account_key: string;
  email_address: string;
  display_name: string | null;
  created_at: string;
  status_json: string;
  usable: number;
}

function fromRow(row: Row): EmailAccountRegistration {
  if (row.usable !== 0 && row.usable !== 1)
    throw new EmailError('PROVIDER_ERROR');
  return registrationSchema.parse({
    account: {
      id: row.id,
      connectorId: row.connector_id,
      emailAddress: row.email_address,
      ...(row.display_name === null ? {} : { displayName: row.display_name }),
      createdAt: row.created_at,
      status: JSON.parse(row.status_json),
    },
    accountKey: row.account_key,
    usable: row.usable === 1,
  });
}

function parameters(input: EmailAccountRegistration) {
  const { account, accountKey, usable } = registrationSchema.parse(input);
  return {
    id: account.id,
    connectorId: account.connectorId,
    accountKey,
    emailAddress: account.emailAddress,
    displayName: account.displayName ?? null,
    createdAt: account.createdAt,
    status: JSON.stringify(account.status),
    usable: usable ? 1 : 0,
  };
}

/** Uses the app's migrated SQLite handle; no cache, network or startup effects. */
export class SqliteEmailAccountRegistry implements EmailAccountRegistry {
  constructor(private readonly db: SqliteDatabase) {
    // Fail explicitly on absent migration or malformed metadata before use.
    this.list();
  }

  list(): EmailAccountRegistration[] {
    return this.access(() => {
      const rows = this.db
        .prepare('SELECT * FROM email_accounts ORDER BY position')
        .all() as Row[];
      return rows.map(fromRow);
    });
  }

  get(id: string): EmailAccountRegistration | undefined {
    return this.access(() => {
      const row = this.db
        .prepare('SELECT * FROM email_accounts WHERE id = ?')
        .get(id) as Row | undefined;
      return row ? fromRow(row) : undefined;
    });
  }

  add(entry: EmailAccountRegistration): void {
    this.access(() => {
      this.db
        .prepare(`INSERT INTO email_accounts
        (id, connector_id, account_key, email_address, display_name,
         created_at, status_json, usable)
        VALUES (@id, @connectorId, @accountKey, @emailAddress, @displayName,
                @createdAt, @status, @usable)`)
        .run(parameters(entry));
    });
  }

  update(entry: EmailAccountRegistration): void {
    this.access(() => {
      const result = this.db
        .prepare(`UPDATE email_accounts SET
        connector_id = @connectorId, account_key = @accountKey,
        email_address = @emailAddress, display_name = @displayName,
        created_at = @createdAt, status_json = @status, usable = @usable
        WHERE id = @id`)
        .run(parameters(entry));
      if (!result.changes) throw new EmailError('ACCOUNT_NOT_FOUND');
    });
  }

  remove(id: string): void {
    this.access(() => {
      this.db.prepare('DELETE FROM email_accounts WHERE id = ?').run(id);
    });
  }

  private access<T>(operation: () => T): T {
    try {
      return operation();
    } catch (error) {
      if ((error as { code?: string })?.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        throw new EmailError('CONFLICT');
      }
      throw safeEmailError(error);
    }
  }
}
