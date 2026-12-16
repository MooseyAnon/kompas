import { ImapFlow, type ImapFlowOptions } from 'imapflow';
import type { EmailOperationContext } from '../connector';
import { EmailError } from '../email.error';
import { checkOperation, gmailError } from './errors';
import { MAX_TEXT_BYTES } from './mail';

export interface GmailCredentials {
  emailAddress: string;
  appPassword: string;
}

const GMAIL_HOST = 'imap.gmail.com';
const GMAIL_PORT = 993;
const MAX_METADATA_BYTES = 64 * 1024;
const MAX_OPERATION_BYTES = 8 * 1024 * 1024;
const MAX_REQUESTS = 96;
const MAX_RESPONSE_TOKENS = 8192;

function gmailOptions(
  credentials: GmailCredentials,
  remainingMs: number,
): ImapFlowOptions {
  return {
    host: GMAIL_HOST,
    port: GMAIL_PORT,
    secure: true,
    servername: GMAIL_HOST,
    tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    auth: { user: credentials.emailAddress, pass: credentials.appPassword },
    logger: false,
    logRaw: false,
    emitLogs: false,
    disableAutoIdle: true,
    disableCompression: true,
    disableAutoEnable: true,
    disableBinary: true,
    connectionTimeout: remainingMs,
    greetingTimeout: remainingMs,
    socketTimeout: remainingMs,
    maxLineLength: MAX_METADATA_BYTES,
    maxLiteralSize: MAX_TEXT_BYTES + 1,
    maxResponseSize: MAX_TEXT_BYTES + MAX_METADATA_BYTES,
    maxResponseTokens: MAX_RESPONSE_TOKENS,
  };
}

/** Owns authentication, resource limits and socket teardown for one operation. */
export class GmailSession {
  readonly client: ImapFlow;

  readonly ctx: EmailOperationContext;

  private readonly cancellation = new AbortController();

  private requests = 0;

  private terminal?: EmailError;

  private readonly stopped: Promise<never>;

  private rejectStopped!: (error: EmailError) => void;

  private readonly timer: ReturnType<typeof setTimeout>;

  private readonly onAbort = () => {
    const reason = this.ctx.signal.reason;
    const timedOut = reason instanceof EmailError && reason.code === 'TIMEOUT';

    this.stop(new EmailError(timedOut ? 'TIMEOUT' : 'CANCELLED'));
  };

  constructor(
    operation: EmailOperationContext,
    credentials: GmailCredentials,
    createClient: (options: ImapFlowOptions) => ImapFlow = (options) =>
      new ImapFlow(options),
  ) {
    this.ctx = {
      deadline: operation.deadline,
      signal: AbortSignal.any([operation.signal, this.cancellation.signal]),
    };

    const ctx = this.ctx;

    checkOperation(ctx);

    const remainingMs = Math.max(1, ctx.deadline - Date.now());

    this.client = createClient(gmailOptions(credentials, remainingMs));
    this.stopped = new Promise<never>((_, reject) => {
      this.rejectStopped = reject;
    });

    // Observe cancellation even if it happens before the first request race.
    void this.stopped.catch(() => {});

    ctx.signal.addEventListener('abort', this.onAbort, { once: true });
    this.timer = setTimeout(
      () => this.stop(new EmailError('TIMEOUT')),
      remainingMs,
    );

    this.observeClient();

    if (ctx.signal.aborted) {
      this.onAbort();
    }
  }

  async connect(): Promise<void> {
    await this.request(() => this.client.connect());

    // No reconnect: do not retain the SDK's password after authentication.
    this.clearPassword();
  }

  async request<T>(run: () => Promise<T>): Promise<T> {
    this.checkActive();

    if (
      ++this.requests > MAX_REQUESTS ||
      this.client.stats().received > MAX_OPERATION_BYTES
    ) {
      throw new EmailError('UNSUPPORTED_OPERATION');
    }

    const result = await Promise.race([run(), this.stopped]);

    this.checkActive();

    if (this.client.stats().received > MAX_OPERATION_BYTES) {
      throw new EmailError('UNSUPPORTED_OPERATION');
    }

    return result;
  }

  cancel(): void {
    this.stop(new EmailError('CANCELLED'));
  }

  checkActive(): void {
    if (this.terminal) {
      throw this.terminal;
    }

    checkOperation(this.ctx);
  }

  close(): void {
    clearTimeout(this.timer);
    this.ctx.signal.removeEventListener('abort', this.onAbort);

    this.clearPassword();
    this.client.close();
  }

  private observeClient(): void {
    this.client.on('error', (error) => this.stop(gmailError(error)));
    this.client.on('messageLimit', () =>
      this.stop(new EmailError('UNSUPPORTED_OPERATION')),
    );

    this.client.on('response', (response) => {
      const code = response.code?.toUpperCase();
      if (code === 'THROTTLED' || code === 'LIMIT') {
        this.stop(new EmailError('RATE_LIMITED'));
      }

      // The SDK collapses tagged SEARCH refusals to false. BADCHARSET is an
      // explicit capability refusal, unlike an unqualified NO or BAD.
      if (code === 'BADCHARSET' && response.response.toUpperCase() === 'NO') {
        this.stop(new EmailError('UNSUPPORTED_OPERATION'));
      }

      if (this.client.stats().received > MAX_OPERATION_BYTES) {
        this.stop(new EmailError('UNSUPPORTED_OPERATION'));
      }
    });
  }

  private clearPassword(): void {
    if (this.client.options.auth) {
      this.client.options.auth.pass = undefined;
    }
  }

  private stop(error: EmailError): void {
    if (this.terminal) {
      return;
    }

    this.terminal = error;
    this.rejectStopped(error);
    this.cancellation.abort(error);
    this.client.close();
  }
}
