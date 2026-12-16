import type { EmailOperationContext } from '../connector';
import { EmailError, safeEmailError } from '../email.error';

const CONNECTION_ERROR_CODES = [
  'NoConnection',
  'EConnectionClosed',
  'StateLogout',
];

const RESPONSE_LIMIT_ERROR_CODES = [
  'LineTooLarge',
  'LiteralTooLarge',
  'ResponseTooLarge',
  'TooManyTokens',
  'BodyStructureTooLarge',
];

const CONNECTION_ERROR_PATTERN =
  /^E(CONN|NET|HOST|PIPE|AI_)|^ENOTFOUND|^ERR_TLS|^CERT_|^DEPTH_|^UNABLE_/;

export function checkOperation(ctx: EmailOperationContext): void {
  if (ctx.signal.aborted) {
    const timedOut =
      ctx.signal.reason instanceof EmailError &&
      ctx.signal.reason.code === 'TIMEOUT';

    throw new EmailError(timedOut ? 'TIMEOUT' : 'CANCELLED');
  }

  if (Date.now() >= ctx.deadline) {
    throw new EmailError('TIMEOUT');
  }
}

export function gmailError(error: unknown): EmailError {
  if (error instanceof EmailError) {
    return safeEmailError(error);
  }

  if (!error || typeof error !== 'object') {
    return new EmailError('PROVIDER_ERROR');
  }

  const code = 'code' in error ? error.code : undefined;
  const responseCode =
    'serverResponseCode' in error ? error.serverResponseCode : undefined;

  if ('authenticationFailed' in error && error.authenticationFailed) {
    return new EmailError('AUTHENTICATION_FAILED');
  }

  if ('tlsFailed' in error && error.tlsFailed) {
    return new EmailError('CONNECTION_FAILED');
  }

  if (responseCode === 'NOPERM') {
    return new EmailError('PERMISSION_DENIED');
  }

  if (code === 'ETHROTTLE' || responseCode === 'LIMIT') {
    return new EmailError('RATE_LIMITED');
  }

  if (typeof code !== 'string') {
    return new EmailError('PROVIDER_ERROR');
  }

  if (/TIMEOUT|Timeout/.test(code)) {
    return new EmailError('TIMEOUT');
  }

  const connectionFailed =
    CONNECTION_ERROR_PATTERN.test(code) ||
    CONNECTION_ERROR_CODES.includes(code);

  if (connectionFailed) {
    return new EmailError('CONNECTION_FAILED');
  }

  if (RESPONSE_LIMIT_ERROR_CODES.includes(code)) {
    return new EmailError('UNSUPPORTED_OPERATION');
  }

  return new EmailError('PROVIDER_ERROR');
}
