import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import {
  CryptoProvider,
  ResponseMode,
  type PublicClientApplication,
} from '@azure/msal-node';
import { EmailError } from '../email.error';

export const authority = 'https://login.microsoftonline.com/common';
export const scopes = ['Mail.Read', 'User.Read'];

const maxFormLength = 32_768;

async function readCode(request: IncomingMessage, host: string, state: string) {
  const malformed = new EmailError('PROVIDER_ERROR');
  const contentType = request.headers['content-type']?.split(';')[0];

  if (
    request.method !== 'POST' ||
    request.url !== '/' ||
    request.headers.host !== host ||
    contentType !== 'application/x-www-form-urlencoded'
  ) {
    throw malformed;
  }

  let body = '';
  request.setEncoding('utf8');

  for await (const chunk of request) {
    body += chunk;
    if (body.length > maxFormLength) throw malformed;
  }

  const form = new URLSearchParams(body);

  if (
    form.getAll('state').length !== 1 ||
    form.get('state') !== state ||
    form.getAll('code').length + form.getAll('error').length !== 1
  ) {
    throw malformed;
  }

  switch (form.get('error')) {
    case 'user_cancelled':
      throw new EmailError('CANCELLED');
    case 'access_denied':
    case 'consent_required':
    case 'admin_consent_required':
      throw new EmailError('PERMISSION_DENIED');
    case 'temporarily_unavailable':
      throw new EmailError('CONNECTION_FAILED');
  }

  const code = form.get('code');
  if (!code?.trim()) throw malformed;

  return code;
}

function requestCode(
  server: Server,
  host: string,
  state: string,
  launch: () => Promise<void>,
) {
  return new Promise<string>((resolve, reject) => {
    server.once('error', reject);
    server.once('close', () => reject(new EmailError('CANCELLED')));

    server.once('request', (request, response) => {
      void readCode(request, host, state)
        .finally(() => {
          response.writeHead(200, {
            'Cache-Control': 'no-store',
            'Content-Type': 'text/plain',
            Connection: 'close',
          });
          response.end('Return to Kompas to check sign-in.');
        })
        .then(resolve, reject);
    });

    void launch().catch(() => reject(new EmailError('CONNECTION_FAILED')));
  });
}

// InteractiveRequest has no AbortSignal. Own the one-shot form_post listener
// so we can close even while MSAL discovery or the system opener is pending.
async function authorize(
  client: PublicClientApplication,
  openBrowser: (url: string) => Promise<void>,
  signal: AbortSignal,
) {
  const server = createServer();

  const close = () => {
    server.close();
    server.closeAllConnections();
  };

  signal.throwIfAborted();
  signal.addEventListener('abort', close, { once: true });

  try {
    server.listen({ port: 0, host: '127.0.0.1', signal });
    await once(server, 'listening', { signal });

    const address = server.address();

    if (!address || typeof address === 'string') {
      throw new EmailError('CONNECTION_FAILED');
    }

    const host = `localhost:${address.port}`;
    const redirectUri = `http://${host}`;
    const state = randomUUID();
    const nonce = randomUUID();
    const { challenge, verifier } =
      await new CryptoProvider().generatePkceCodes();

    signal.throwIfAborted();

    const url = await client.getAuthCodeUrl({
      redirectUri,
      state,
      nonce,
      scopes: [...scopes],
      prompt: 'select_account',
      responseMode: ResponseMode.FORM_POST,
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
    });

    signal.throwIfAborted();

    const target = new URL(url);

    if (
      target.origin !== new URL(authority).origin ||
      target.username ||
      target.password
    ) {
      throw new EmailError('PROVIDER_ERROR');
    }

    const code = await requestCode(server, host, state, () => openBrowser(url));

    return {
      code,
      redirectUri,
      codeVerifier: verifier,
      nonce,
      scopes: [...scopes],
    };
  } finally {
    signal.removeEventListener('abort', close);
    close();
  }
}

export async function interactive(
  client: PublicClientApplication,
  openBrowser: (url: string) => Promise<void>,
  signal: AbortSignal,
) {
  const request = await authorize(client, openBrowser, signal);
  signal.throwIfAborted();

  return client.acquireTokenByCode(request);
}
