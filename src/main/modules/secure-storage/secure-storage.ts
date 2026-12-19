import fs from 'node:fs';
import path from 'node:path';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import { z } from 'zod';
import type { KeyProtector } from './key-protector';
import { SecureStorageError } from './secure-storage.error';
import {
  atomicWrite,
  flushDirectory,
  privateDirectory,
  readPrivateFile,
  statEntry,
} from './files';

export type ProtectionChoice =
  | { mode: 'os'; protector: KeyProtector }
  | {
      mode: 'local-key';
      acknowledgeKeyAndCiphertextPermitDecryption: true;
    };

export interface SecureStorageOptions {
  /** Existing, trusted application-data root; never a renderer-controlled path. */
  dataDir: string;
  protection: ProtectionChoice;
}

export interface ProtectionInfo {
  mode: ProtectionChoice['mode'];
  available: boolean;
}

const FORMAT_VERSION = 1;
const ENCRYPTION_ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const MAX_IDENTITY_LENGTH = 1024;
const MAX_SECRET_BYTES = 8 * 1024 * 1024;

const keySchema = z
  .object({
    version: z.literal(FORMAT_VERSION),
    mode: z.enum(['os', 'local-key']),
    key: z.string(),
  })
  .strict();

const recordSchema = z
  .object({
    version: z.literal(FORMAT_VERSION),
    algorithm: z.literal(ENCRYPTION_ALGORITHM),
    nonce: z.string(),
    tag: z.string(),
    ciphertext: z.string(),
  })
  .strict();

type KeyEnvelope = z.infer<typeof keySchema>;

type SecretRecord = z.infer<typeof recordSchema>;

// One main-process queue shared by all instances, including async OS key access.
// Exclusive linking also protects keys against competing first-use processes.
const queues = new Map<string, Promise<unknown>>();

function decode(value: string, length?: number): Buffer {
  const bytes = Buffer.from(value, 'base64');
  const invalidEncoding =
    bytes.toString('base64') !== value ||
    (length !== undefined && bytes.length !== length);

  if (invalidEncoding) {
    throw new SecureStorageError('CORRUPT_DATA');
  }

  return bytes;
}

function identityBytes(namespace: string, id: string): Buffer {
  for (const value of [namespace, id]) {
    const invalidIdentity =
      typeof value !== 'string' ||
      value.length === 0 ||
      value.length > MAX_IDENTITY_LENGTH ||
      !value.isWellFormed() ||
      /\p{Cc}/u.test(value);

    if (invalidIdentity) {
      throw new SecureStorageError('INVALID_IDENTITY');
    }
  }

  return Buffer.from(JSON.stringify([FORMAT_VERSION, namespace, id]), 'utf8');
}

function encryptRecord(
  secret: string,
  identity: Buffer,
  key: Buffer,
): SecretRecord {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv(ENCRYPTION_ALGORITHM, key, nonce);
  cipher.setAAD(identity);

  const ciphertext = Buffer.concat([
    cipher.update(secret, 'utf8'),
    cipher.final(),
  ]);

  return {
    version: FORMAT_VERSION,
    algorithm: ENCRYPTION_ALGORITHM,
    nonce: nonce.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
}

/**
 * Main-process secret strings only; no listing, IPC, provider or email dependency.
 */
export class SecureStorage {
  private readonly root: string;
  private readonly records: string;
  private readonly keys: string;
  private readonly masterFile: string;

  private constructor(private readonly options: SecureStorageOptions) {
    if (!path.isAbsolute(options.dataDir)) {
      throw new SecureStorageError('UNSAFE_PATH');
    }

    const stat = fs.lstatSync(options.dataDir);

    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      throw new SecureStorageError('UNSAFE_PATH');
    }

    this.root = path.join(fs.realpathSync(options.dataDir), 'secure-storage');
    this.records = path.join(this.root, 'records');
    this.keys = path.join(this.root, 'keys');
    this.masterFile = path.join(this.keys, 'master.json');
  }

  static async open(options: SecureStorageOptions): Promise<SecureStorage> {
    try {
      const store = new SecureStorage(options);

      await store.run(async () => {
        await store.loadKey(true);
      });

      return store;
    } catch (error) {
      throw error instanceof SecureStorageError
        ? error
        : new SecureStorageError('IO_ERROR');
    }
  }

  /** Restore only a published key, honouring its original protection mode. */
  static async restore(
    dataDir: string,
    protector: KeyProtector,
  ): Promise<SecureStorage | undefined> {
    const os = new SecureStorage({
      dataDir,
      protection: { mode: 'os', protector },
    });

    return os.run(async () => {
      const envelope = os.readKeyEnvelope();
      if (!envelope) {
        if (fs.readdirSync(os.records).length > 0) {
          throw new SecureStorageError('MISSING_KEY');
        }
        return undefined;
      }

      if (envelope.mode === 'os') {
        await os.unwrapKey(envelope);
        return os;
      }

      // A valid local envelope proves that this mode was already provisioned.
      const local = new SecureStorage({
        dataDir,
        protection: {
          mode: 'local-key',
          acknowledgeKeyAndCiphertextPermitDecryption: true,
        },
      });
      await local.unwrapKey(envelope);
      return local;
    });
  }

  /** Safe trusted-main-process information; no key, path or secret is returned. */
  async protectionInfo(): Promise<ProtectionInfo> {
    const protection = this.options.protection;

    try {
      return {
        mode: protection.mode,
        available:
          protection.mode === 'local-key' ||
          (await protection.protector.isAvailable()),
      };
    } catch {
      return { mode: protection.mode, available: false };
    }
  }

  async set(namespace: string, id: string, secret: string): Promise<void> {
    return this.run(async () => {
      const identity = identityBytes(namespace, id);
      const invalidSecret =
        typeof secret !== 'string' ||
        !secret.isWellFormed() ||
        Buffer.byteLength(secret) > MAX_SECRET_BYTES;

      if (invalidSecret) {
        throw new SecureStorageError('INVALID_IDENTITY');
      }

      const key = await this.loadKey();
      const file = this.recordPath(identity);

      // Never silently overwrite damaged or undecryptable existing data.
      this.readRecord(file, identity, key);

      const record = encryptRecord(secret, identity, key);

      atomicWrite(file, JSON.stringify(record));
    });
  }

  async get(namespace: string, id: string): Promise<string | undefined> {
    return this.run(async () => {
      const identity = identityBytes(namespace, id);

      return this.readRecord(
        this.recordPath(identity),
        identity,
        await this.loadKey(),
      );
    });
  }

  async exists(namespace: string, id: string): Promise<boolean> {
    return (await this.get(namespace, id)) !== undefined;
  }

  async delete(namespace: string, id: string): Promise<void> {
    return this.run(async () => {
      const identity = identityBytes(namespace, id);
      const file = this.recordPath(identity);

      // An inaccessible/corrupt value is not reported as absent or deleted.
      const secret = this.readRecord(file, identity, await this.loadKey());

      if (secret === undefined) {
        return;
      }

      fs.unlinkSync(file);
      flushDirectory(this.records);
    });
  }

  private recordPath(identity: Buffer): string {
    return path.join(
      this.records,
      `${createHash('sha256').update(identity).digest('hex')}.json`,
    );
  }

  private readRecord(
    file: string,
    identity: Buffer,
    key: Buffer,
  ): string | undefined {
    this.checkDirectories();

    const contents = readPrivateFile(file);

    if (contents === undefined) {
      return undefined;
    }

    let record: SecretRecord;

    try {
      record = recordSchema.parse(JSON.parse(contents));
    } catch {
      throw new SecureStorageError('CORRUPT_DATA');
    }

    const nonce = decode(record.nonce, NONCE_BYTES);
    const tag = decode(record.tag, AUTH_TAG_BYTES);
    const ciphertext = decode(record.ciphertext);

    try {
      const decipher = createDecipheriv(ENCRYPTION_ALGORITHM, key, nonce);
      decipher.setAAD(identity);
      decipher.setAuthTag(tag);

      return Buffer.concat([
        decipher.update(ciphertext),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      throw new SecureStorageError('DECRYPTION_FAILED');
    }
  }

  private async loadKey(initialize = false): Promise<Buffer> {
    const envelope = this.readKeyEnvelope();

    if (!envelope) {
      if (!initialize || fs.readdirSync(this.records).length > 0) {
        throw new SecureStorageError('MISSING_KEY');
      }

      await this.provisionKey();

      return this.loadKey();
    }

    return this.unwrapKey(envelope);
  }

  private readKeyEnvelope(): KeyEnvelope | undefined {
    const contents = readPrivateFile(this.masterFile);
    if (contents === undefined) return undefined;

    try {
      return keySchema.parse(JSON.parse(contents));
    } catch {
      throw new SecureStorageError('CORRUPT_DATA');
    }
  }

  private async unwrapKey(envelope: KeyEnvelope): Promise<Buffer> {
    const protection = this.options.protection;

    if (envelope.mode !== protection.mode) {
      throw new SecureStorageError('MODE_MISMATCH');
    }

    if (protection.mode === 'local-key') {
      this.requireLocalAcknowledgement();

      return decode(envelope.key, KEY_BYTES);
    }

    const wrapped = decode(envelope.key);

    if (wrapped.length === 0) {
      throw new SecureStorageError('CORRUPT_DATA');
    }

    await this.requireProtector();

    try {
      return decode(await protection.protector.unprotect(wrapped), KEY_BYTES);
    } catch {
      throw new SecureStorageError('DECRYPTION_FAILED');
    }
  }

  private async provisionKey(): Promise<void> {
    const protection = this.options.protection;
    let key = randomBytes(KEY_BYTES).toString('base64');

    if (protection.mode === 'local-key') {
      this.requireLocalAcknowledgement();
    } else {
      key = await this.wrapKey(protection.protector, key);
    }

    this.checkDirectories();

    atomicWrite(
      this.masterFile,
      JSON.stringify({
        version: FORMAT_VERSION,
        mode: protection.mode,
        key,
      }),
      true,
    );
  }

  private async wrapKey(protector: KeyProtector, key: string): Promise<string> {
    await this.requireProtector();

    try {
      const wrapped = await protector.protect(key);
      const encoded = wrapped.toString('base64');

      if (!encoded) {
        throw new SecureStorageError('UNAVAILABLE');
      }

      return encoded;
    } catch {
      throw new SecureStorageError('UNAVAILABLE');
    }
  }

  private requireLocalAcknowledgement(): void {
    const choice = this.options.protection;

    if (
      choice.mode !== 'local-key' ||
      choice.acknowledgeKeyAndCiphertextPermitDecryption !== true
    ) {
      throw new SecureStorageError('UNAVAILABLE');
    }
  }

  private async requireProtector(): Promise<void> {
    const choice = this.options.protection;

    try {
      if (choice.mode === 'os' && (await choice.protector.isAvailable())) {
        return;
      }
    } catch {
      // Never fall back or expose a platform cause.
    }

    throw new SecureStorageError('UNAVAILABLE');
  }

  private run<T>(operation: () => Promise<T>): Promise<T> {
    const previous = queues.get(this.root) ?? Promise.resolve();

    // A failed operation must not block the next queued operation.
    const ready = previous.catch(() => {});
    const pending = ready.then(async () => {
      try {
        // Recheck each operation; never follow managed symlinks.
        this.checkDirectories();

        if (statEntry(this.masterFile)?.isSymbolicLink()) {
          throw new SecureStorageError('UNSAFE_PATH');
        }

        return await operation();
      } catch (error) {
        throw error instanceof SecureStorageError
          ? error
          : new SecureStorageError('IO_ERROR');
      }
    });

    queues.set(this.root, pending);

    const releaseQueue = () => {
      if (queues.get(this.root) === pending) {
        queues.delete(this.root);
      }
    };

    // Release on either outcome without creating an unhandled rejection.
    void pending.then(releaseQueue, releaseQueue);

    return pending;
  }

  private checkDirectories(): void {
    for (const directory of [this.root, this.keys, this.records]) {
      privateDirectory(directory);
    }
  }
}
