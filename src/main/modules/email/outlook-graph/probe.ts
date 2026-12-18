import { z } from 'zod';
import { EmailError } from '../email.error';
import { graphJson } from './graph';

const id = z.string().trim().min(1);
const address = z.email().max(320);

const profile = z.object({
  id,
  mail: z.string().nullish(),
  userPrincipalName: z.string().nullish(),
});

const inbox = z.object({ id });

async function get(path: string, token: string, signal: AbortSignal) {
  signal.throwIfAborted();

  const response = await fetch(`https://graph.microsoft.com/v1.0/me${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    redirect: 'error',
    signal,
  }).catch(() => {
    throw new EmailError('CONNECTION_FAILED');
  });

  if (response.ok && !response.redirected)
    return (await graphJson(response, 64 * 1024)).data;

  await response.body?.cancel();

  switch (response.status) {
    case 401:
      throw new EmailError('AUTHENTICATION_FAILED');
    case 403:
      throw new EmailError('PERMISSION_DENIED');
    case 429:
      throw new EmailError('RATE_LIMITED');
    default:
      throw new EmailError('PROVIDER_ERROR');
  }
}

export async function probe(
  token: string,
  username: string,
  signal: AbortSignal,
) {
  const me = profile.parse(
    await get('?$select=id,mail,userPrincipalName', token, signal),
  );

  const emailAddress = [me.mail, me.userPrincipalName, username].find(
    (value) => address.safeParse(value).success,
  );

  if (!emailAddress) throw new EmailError('PROVIDER_ERROR');

  inbox.parse(await get('/mailFolders/inbox?$select=id', token, signal));

  return { graphId: me.id, emailAddress };
}
