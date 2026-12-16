import { z } from 'zod';
import { EmailError } from '../email.error';

interface MessageReference {
  path: string;
  validity: string;
  uid: number;
}

const IDENTITY_VERSION = 1;
const FOLDER_PREFIX = 'gf1.';
const MESSAGE_PREFIX = 'gm1.';
const MAX_IDENTITY_LENGTH = 4096;
const MAX_FOLDER_PATH_LENGTH = 1024;
const MAX_ACCOUNT_ID_LENGTH = 128;
const MAX_UID = 0xffffffff;

const folderPathSchema = z
  .string()
  .min(1)
  .max(MAX_FOLDER_PATH_LENGTH)
  .refine((path) => !/\p{Cc}/u.test(path));

const folderIdentitySchema = z.tuple([
  z.literal(IDENTITY_VERSION),
  folderPathSchema,
]);

const messageIdentitySchema = z.tuple([
  z.literal(IDENTITY_VERSION),
  z.string().min(1).max(MAX_ACCOUNT_ID_LENGTH),
  folderPathSchema,
  z.string().regex(/^[1-9]\d{0,19}$/),
  z.number().int().positive().max(MAX_UID),
]);

function encode(prefix: string, value: unknown): string {
  return prefix + Buffer.from(JSON.stringify(value)).toString('base64url');
}

function decode(value: string, prefix: string): unknown {
  if (value.length > MAX_IDENTITY_LENGTH || !value.startsWith(prefix)) {
    return undefined;
  }

  const encoded = value.slice(prefix.length);
  const bytes = Buffer.from(encoded, 'base64url');

  if (bytes.toString('base64url') !== encoded) {
    return undefined;
  }

  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    return undefined;
  }
}

export function folderId(path: string): string {
  if (!folderPathSchema.safeParse(path).success) {
    throw new EmailError('PROVIDER_ERROR');
  }

  return encode(FOLDER_PREFIX, [IDENTITY_VERSION, path]);
}

export function folderPath(id: string): string {
  const parsed = folderIdentitySchema.safeParse(decode(id, FOLDER_PREFIX));

  if (!parsed.success) {
    throw new EmailError('FOLDER_NOT_FOUND');
  }

  return parsed.data[1];
}

export function messageId(
  accountId: string,
  path: string,
  validity: string,
  uid: number,
): string {
  const value = [IDENTITY_VERSION, accountId, path, validity, uid];

  if (!messageIdentitySchema.safeParse(value).success) {
    throw new EmailError('PROVIDER_ERROR');
  }

  return encode(MESSAGE_PREFIX, value);
}

export function messageReference(
  id: string,
  accountId: string,
): MessageReference {
  const parsed = messageIdentitySchema.safeParse(decode(id, MESSAGE_PREFIX));

  if (!parsed.success || parsed.data[1] !== accountId) {
    throw new EmailError('MESSAGE_NOT_FOUND');
  }

  const [, , path, validity, uid] = parsed.data;

  return { path, validity, uid };
}
