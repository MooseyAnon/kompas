import { createHash } from 'node:crypto';
import {
  InteractionRequiredAuthError,
  PublicClientApplication,
  type AccountInfo,
} from '@azure/msal-node';
import { z } from 'zod';
import type { SecureStorage } from '../../secure-storage/secure-storage';
import type { EmailConnection, EmailOperationContext } from '../connector';
import { EmailError, safeEmailError } from '../email.error';
import type { EmailAccountRegistry } from '../registries';
import { authority, interactive, scopes } from './interactive';
import { probe } from './probe';

const namespace = 'outlook-graph';
const journal = 'pending-setups';

const pendingSchema = z.array(z.uuid()).max(256);
const identifier = z.string().min(1);

const bindingSchema = z.object({
  homeAccountId: identifier,
  localAccountId: identifier,
  tenantId: identifier,
  environment: identifier,
});

const recordSchema = z.object({
  version: z.literal(1),
  clientId: z.uuid(),
  binding: bindingSchema,
  graphId: identifier,
  cache: identifier,
});

type Binding = z.infer<typeof bindingSchema>;

type CredentialRecord = z.infer<typeof recordSchema>;

interface Options {
  clientId: string;
  accounts: Pick<EmailAccountRegistry, 'get'>;
  secrets: Pick<SecureStorage, 'get' | 'set' | 'delete'>;
  openBrowser: (url: string) => Promise<void>;
}

function accountKey(binding: Binding, graphId: string) {
  const identity = [
    binding.environment.toLowerCase(),
    binding.tenantId,
    binding.homeAccountId,
    binding.localAccountId,
    graphId,
  ];

  return (
    'outlook:v1:' +
    createHash('sha256').update(JSON.stringify(identity)).digest('base64url')
  );
}

function matches(account: AccountInfo | null, binding: Binding) {
  return (
    account?.homeAccountId === binding.homeAccountId &&
    account.localAccountId === binding.localAccountId &&
    account.environment === binding.environment &&
    account.tenantId === binding.tenantId
  );
}

function translate(error: unknown) {
  if (error instanceof InteractionRequiredAuthError) {
    return new EmailError('AUTHENTICATION_FAILED');
  }

  if (!error || typeof error !== 'object' || !('errorCode' in error)) {
    return safeEmailError(error);
  }

  switch (error.errorCode) {
    case 'access_denied':
    case 'admin_consent_required':
      return new EmailError('PERMISSION_DENIED');
    case 'invalid_grant':
    case 'no_tokens_found':
    case 'interaction_required':
    case 'login_required':
    case 'consent_required':
      return new EmailError('AUTHENTICATION_FAILED');
    case 'network_error':
    case 'endpoints_resolution_error':
    case 'post_request_failed':
    case 'get_request_failed':
      return new EmailError('CONNECTION_FAILED');
    case 'request_timeout':
      return new EmailError('TIMEOUT');
    default:
      return safeEmailError(error);
  }
}

function checkActive(signal: AbortSignal, deadline: number) {
  signal.throwIfAborted();
  if (Date.now() >= deadline) throw new EmailError('TIMEOUT');
}

// Keep the lock until storage settles. SDK instances have no persistence
// hooks, so abandoning a late network result cannot mutate another request.
async function interruptible<T>(signal: AbortSignal, task: Promise<T>) {
  const stopped = Promise.withResolvers<never>();
  const cancel = () => stopped.reject(new EmailError('CANCELLED'));

  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) cancel();

  try {
    return await Promise.race([task, stopped.promise]);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

/** One owner per secure-storage root. Await open before serving requests. */
export class OutlookAuth {
  private readonly shutdown = new AbortController();
  private readonly queues = new Map<string, Promise<void>>();

  private constructor(private readonly options: Options) {}

  static async open(options: Options, ctx: EmailOperationContext) {
    if (
      !z.uuid().safeParse(options.clientId).success ||
      options.clientId === '00000000-0000-0000-0000-000000000000'
    ) {
      throw new EmailError('INVALID_QUERY');
    }

    const auth = new OutlookAuth(options);
    await auth.run(null, ctx, (signal) => auth.reconcilePending(signal));

    return auth;
  }

  /** Registry.add is the commit. Until then, rollback owns this UUID only. */
  prepare(id: string, ctx: EmailOperationContext): Promise<EmailConnection> {
    return this.run(id, ctx, async (signal) => {
      if (
        this.options.accounts.get(id) ||
        (await this.options.secrets.get(namespace, id)) !== undefined
      ) {
        throw new EmailError('CONFLICT');
      }

      signal.throwIfAborted();

      const client = this.client();
      const result = await interruptible(
        signal,
        interactive(client, this.options.openBrowser, signal),
      );

      if (!result.account || !result.accessToken) {
        throw new EmailError('AUTHENTICATION_FAILED');
      }

      const binding = bindingSchema.parse(result.account);
      const cache = client.getTokenCache();
      const cached = await cache.getAllAccounts();

      if (cached.length !== 1 || !matches(cached[0], binding)) {
        throw new EmailError('AUTHENTICATION_FAILED');
      }

      const { graphId, emailAddress } = await interruptible(
        signal,
        probe(result.accessToken, result.account.username, signal),
      );

      const record = recordSchema.parse({
        version: 1,
        clientId: this.options.clientId,
        binding,
        graphId,
        cache: cache.serialize(),
      });

      await this.publish(id, record, signal, ctx.deadline);

      return {
        accountKey: accountKey(binding, graphId),
        emailAddress,
        status: { state: 'connected' },
      };
    });
  }

  /** Main-process Graph calls only. Never return the token across IPC. */
  acquire(id: string, ctx: EmailOperationContext, forceRefresh = false) {
    return this.run(id, ctx, async (signal) => {
      const entry = this.options.accounts.get(id);

      if (!entry?.usable || entry.account.connectorId !== namespace) {
        throw new EmailError('ACCOUNT_NOT_FOUND');
      }

      const raw = await this.options.secrets.get(namespace, id);
      signal.throwIfAborted();

      const client = this.client();
      const { account, record, cache } = await this.restoreAccount(
        client,
        raw,
        entry.accountKey,
      );

      signal.throwIfAborted();

      const result = await interruptible(
        signal,
        client.acquireTokenSilent({
          account,
          scopes: [...scopes],
          forceRefresh,
        }),
      );

      if (!matches(result.account, record.binding) || !result.accessToken) {
        throw new EmailError('AUTHENTICATION_FAILED');
      }

      signal.throwIfAborted();
      const updated = cache.serialize();
      if (Date.now() >= ctx.deadline) throw new EmailError('TIMEOUT');

      if (updated !== record.cache) {
        await this.options.secrets.set(
          namespace,
          id,
          JSON.stringify({ ...record, cache: updated }),
        );
      }

      return result.accessToken;
    });
  }

  rollback(id: string, ctx: EmailOperationContext) {
    return this.remove(id, ctx, false);
  }

  disconnect(id: string, ctx: EmailOperationContext) {
    return this.remove(id, ctx, true);
  }

  async dispose() {
    this.shutdown.abort();
    await Promise.all(this.queues.values());
  }

  private client() {
    return new PublicClientApplication({
      auth: { clientId: this.options.clientId, authority },
      system: {
        loggerOptions: { piiLoggingEnabled: false, loggerCallback: () => {} },
      },
    });
  }

  private async restoreAccount(
    client: PublicClientApplication,
    raw: string | undefined,
    expectedKey: string,
  ) {
    const cache = client.getTokenCache();
    let record: CredentialRecord;
    let accounts: AccountInfo[];

    try {
      record = recordSchema.parse(JSON.parse(raw ?? 'null'));
      cache.deserialize(record.cache);
      accounts = await cache.getAllAccounts();
    } catch {
      throw new EmailError('AUTHENTICATION_FAILED');
    }

    const { binding, graphId } = record;
    const selected = accounts.filter((account) => matches(account, binding));

    if (
      record.clientId !== this.options.clientId ||
      expectedKey !== accountKey(binding, graphId) ||
      selected.length !== 1
    ) {
      throw new EmailError('AUTHENTICATION_FAILED');
    }

    return { account: selected[0], record, cache };
  }

  private async reconcilePending(signal: AbortSignal) {
    const ids = await this.pending();

    for (const id of ids) {
      signal.throwIfAborted();

      if (!this.options.accounts.get(id)) {
        await this.options.secrets.delete(namespace, id);
      }
    }

    signal.throwIfAborted();
    if (ids.length) await this.options.secrets.delete(namespace, journal);
  }

  private async pending() {
    const raw = await this.options.secrets.get(namespace, journal);
    const ids = pendingSchema.parse(JSON.parse(raw ?? '[]'));

    for (const id of ids) {
      const entry = this.options.accounts.get(id);

      if (entry && entry.account.connectorId !== namespace) {
        throw new EmailError('CONFLICT');
      }
    }

    return ids;
  }

  private publish(
    id: string,
    record: CredentialRecord,
    signal: AbortSignal,
    deadline: number,
  ) {
    return this.serial(journal, async () => {
      const ids = await this.pending();

      if (ids.includes(id) || this.options.accounts.get(id)) {
        throw new EmailError('CONFLICT');
      }

      const pending = ids.filter((key) => !this.options.accounts.get(key));

      checkActive(signal, deadline);
      await this.options.secrets.set(
        namespace,
        journal,
        JSON.stringify(pendingSchema.parse([...pending, id])),
      );

      checkActive(signal, deadline);
      await this.options.secrets.set(namespace, id, JSON.stringify(record));
    });
  }

  private remove(id: string, ctx: EmailOperationContext, registered: boolean) {
    return this.run(id, ctx, (signal) =>
      this.serial(journal, async () => {
        const ids = await this.pending();
        const entry = this.options.accounts.get(id);
        const pending = ids.includes(id);

        if (!registered && (entry || !pending)) return;

        if (
          registered &&
          (entry?.account.connectorId !== namespace || entry.usable)
        ) {
          throw new EmailError('CONFLICT');
        }

        signal.throwIfAborted();
        await this.options.secrets.delete(namespace, id);

        signal.throwIfAborted();
        if (pending) {
          await this.options.secrets.set(
            namespace,
            journal,
            JSON.stringify(ids.filter((key) => key !== id)),
          );
        }
      }),
    );
  }

  private serial<T>(key: string, work: () => Promise<T>) {
    const task = (this.queues.get(key) ?? Promise.resolve()).then(work);

    const done = () => {
      if (this.queues.get(key) === barrier) this.queues.delete(key);
    };
    const barrier = task.then(done, done);
    this.queues.set(key, barrier);

    return task;
  }

  private async run<T>(
    id: string | null,
    ctx: EmailOperationContext,
    work: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    if (id !== null && !z.uuid().safeParse(id).success) {
      throw new EmailError('INVALID_QUERY');
    }

    const timeout = new AbortController();
    const timer = setTimeout(
      () => timeout.abort(),
      Math.max(0, ctx.deadline - Date.now()),
    );
    const signal = AbortSignal.any([
      ctx.signal,
      this.shutdown.signal,
      timeout.signal,
    ]);

    try {
      const result = await interruptible(
        signal,
        this.serial(id ?? journal, async () => {
          checkActive(signal, ctx.deadline);
          return work(signal);
        }),
      );

      if (Date.now() >= ctx.deadline) throw new EmailError('TIMEOUT');

      return result;
    } catch (error) {
      if (timeout.signal.aborted) throw new EmailError('TIMEOUT');
      if (signal.aborted) throw new EmailError('CANCELLED');
      throw translate(error);
    } finally {
      clearTimeout(timer);
    }
  }
}
