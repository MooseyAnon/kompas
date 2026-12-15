import {
  emailErrorCodeSchema,
  type EmailErrorCode,
} from '../../../shared/contracts/email';

const MESSAGES: Record<EmailErrorCode, string> = {
  ACCOUNT_NOT_FOUND: 'The email account is not available.',
  CONNECTOR_NOT_FOUND: 'The email connector is not available.',
  AUTHENTICATION_FAILED: 'Reconnect the email account to continue.',
  PERMISSION_DENIED: 'Access to this email operation was denied.',
  CONNECTION_FAILED: 'The email connection failed.',
  TIMEOUT: 'The email operation timed out.',
  RATE_LIMITED: 'The email service is rate limiting requests.',
  MESSAGE_NOT_FOUND: 'The message is no longer available.',
  FOLDER_NOT_FOUND: 'The folder is no longer available.',
  INVALID_QUERY: 'Check the email request constraints.',
  INVALID_CURSOR: 'The email continuation is invalid or stale.',
  UNSUPPORTED_OPERATION: 'The connector cannot satisfy this operation.',
  CANCELLED: 'The email operation was cancelled.',
  PROVIDER_ERROR: 'The email connector could not complete the operation.',
  CONFLICT: 'The email registration conflicts with an existing operation.',
};

export class EmailError extends Error {
  readonly safeMessage: string;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;

  constructor(
    readonly code: EmailErrorCode,
    options: { retryable?: boolean; retryAfterMs?: number } = {},
  ) {
    super(MESSAGES[code]);
    this.name = 'EmailError';
    this.safeMessage = MESSAGES[code];
    this.retryable =
      options.retryable ??
      ['CONNECTION_FAILED', 'TIMEOUT', 'RATE_LIMITED'].includes(code);
    if (
      Number.isSafeInteger(options.retryAfterMs) &&
      options.retryAfterMs !== undefined &&
      options.retryAfterMs >= 0
    ) {
      this.retryAfterMs = options.retryAfterMs;
    }
  }
}

/** Reconstruct even trusted common errors: never retain raw causes or text. */
export function safeEmailError(error: unknown): EmailError {
  if (
    error instanceof EmailError &&
    emailErrorCodeSchema.safeParse(error.code).success
  ) {
    return new EmailError(error.code, {
      retryable: typeof error.retryable === 'boolean' && error.retryable,
      retryAfterMs: error.retryAfterMs,
    });
  }
  return new EmailError('PROVIDER_ERROR');
}
