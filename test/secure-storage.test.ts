import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SecureStorage,
  type ProtectionChoice,
} from '../src/main/modules/secure-storage/secure-storage';
import { SecureStorageError } from '../src/main/modules/secure-storage/secure-storage.error';
import {
  createElectronKeyProtector,
  type KeyProtector,
} from '../src/main/modules/secure-storage/key-protector';

const roots: string[] = [];
const local: ProtectionChoice = {
  mode: 'local-key',
  acknowledgeKeyAndCiphertextPermitDecryption: true,
};

function fixture(protection: ProtectionChoice = local) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kompas-secrets-'));
  roots.push(dataDir);
  const root = path.join(dataDir, 'secure-storage');
  const records = path.join(root, 'records');
  const master = path.join(root, 'keys', 'master.json');
  const open = () => SecureStorage.open({ dataDir, protection });
  const files = () =>
    fs
      .readdirSync(records)
      .filter((f) => f.endsWith('.json'))
      .map((file) => path.join(records, file));
  return { dataDir, root, records, master, open, files };
}

/** Synthetic OS boundary; real AES-GCM is still used for all stored secrets. */
function protector(): KeyProtector {
  const key = randomBytes(32);
  return {
    isAvailable: vi.fn(async () => true),
    protect: vi.fn(async (value) => {
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, nonce);
      const ciphertext = Buffer.concat([cipher.update(value), cipher.final()]);
      return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]);
    }),
    unprotect: vi.fn(async (value) => {
      const cipher = createDecipheriv(
        'aes-256-gcm',
        key,
        value.subarray(0, 12),
      );
      cipher.setAuthTag(value.subarray(12, 28));
      return Buffer.concat([
        cipher.update(value.subarray(28)),
        cipher.final(),
      ]).toString();
    }),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0))
    fs.rmSync(root, { recursive: true, force: true });
});

describe('secure storage', () => {
  it.each(['local-key', 'os'] as const)(
    'persists isolated CRUD in %s mode',
    async (mode) => {
      const f = fixture(
        mode === 'os' ? { mode, protector: protector() } : local,
      );
      const store = await f.open();
      expect(await store.get('mail', 'absent')).toBeUndefined();
      await store.delete('mail', 'absent');
      await store.set('mail', 'account', 'synthetic credential');
      await store.set('other', 'account', 'separate synthetic credential');
      await store.set('mail', 'empty', '');
      expect(await store.exists('mail', 'empty')).toBe(true);
      const reopened = await f.open();
      expect(await reopened.get('mail', 'account')).toBe(
        'synthetic credential',
      );
      expect(await reopened.protectionInfo()).toEqual({
        mode,
        available: true,
      });
      await reopened.delete('mail', 'account');
      await reopened.delete('mail', 'account');
      expect(await store.exists('mail', 'account')).toBe(false);
      expect(await store.get('other', 'account')).toBe(
        'separate synthetic credential',
      );
      expect(fs.existsSync(f.master)).toBe(true);
      for (const file of f.files()) {
        expect(fs.readFileSync(file, 'utf8').includes('credential')).toBe(
          false,
        );
      }
    },
  );

  it('uses fresh nonces and authenticates identity, ciphertext, tag and version', async () => {
    const f = fixture();
    const store = await f.open();
    await store.set('mail', 'a', 'synthetic secret');
    const [file] = f.files();
    const first = JSON.parse(fs.readFileSync(file, 'utf8'));
    await store.set('mail', 'a', 'synthetic secret');
    const original = fs.readFileSync(file, 'utf8');
    const second = JSON.parse(original);
    expect(first.nonce).not.toBe(second.nonce);
    expect(Buffer.from(second.nonce, 'base64')).toHaveLength(12);
    expect(Buffer.from(second.tag, 'base64')).toHaveLength(16);
    expect(original.includes('synthetic secret')).toBe(false);
    await store.set('mail', 'b', 'other');
    const otherFile = f.files().find((p) => p !== file)!;
    fs.writeFileSync(otherFile, original);
    await expect(store.get('mail', 'b')).rejects.toMatchObject({
      code: 'DECRYPTION_FAILED',
    });
    for (const field of ['ciphertext', 'tag', 'nonce']) {
      const changed = { ...second };
      const bytes = Buffer.from(changed[field], 'base64');
      bytes[0] ^= 1;
      changed[field] = bytes.toString('base64');
      fs.writeFileSync(file, JSON.stringify(changed));
      await expect(store.get('mail', 'a')).rejects.toMatchObject({
        code: 'DECRYPTION_FAILED',
      });
    }
    for (const changed of [
      { ...second, version: 2 },
      { ...second, algorithm: 'unknown' },
      { ...second, nonce: 'AA==' },
      { ...second, tag: '' },
      { ...second, ciphertext: '!invalid!' },
      { ...second, unexpected: true },
    ]) {
      fs.writeFileSync(file, JSON.stringify(changed));
      await expect(store.get('mail', 'a')).rejects.toBeInstanceOf(
        SecureStorageError,
      );
      await expect(
        store.set('mail', 'a', 'replacement'),
      ).rejects.toBeInstanceOf(SecureStorageError);
      expect(fs.readFileSync(file, 'utf8')).toBe(JSON.stringify(changed));
    }
    fs.writeFileSync(file, '{broken');
    await expect(store.exists('mail', 'a')).rejects.toMatchObject({
      code: 'CORRUPT_DATA',
    });
    await expect(store.delete('mail', 'a')).rejects.toMatchObject({
      code: 'CORRUPT_DATA',
    });
  });

  it('never regenerates a missing/corrupt key or silently switches protection', async () => {
    const f = fixture();
    const store = await f.open();
    await store.set('mail', 'a', 'synthetic secret');
    const original = fs.readFileSync(f.master, 'utf8');
    fs.unlinkSync(f.master);
    await expect(f.open()).rejects.toMatchObject({ code: 'MISSING_KEY' });
    expect(fs.existsSync(f.master)).toBe(false);
    for (const content of [
      '{bad',
      JSON.stringify({ version: 2, mode: 'local-key', key: '' }),
      JSON.stringify({ version: 1, mode: 'local-key', key: 'AA==' }),
    ]) {
      fs.writeFileSync(f.master, content);
      await expect(f.open()).rejects.toMatchObject({ code: 'CORRUPT_DATA' });
      expect(fs.readFileSync(f.master, 'utf8')).toBe(content);
    }
    fs.writeFileSync(f.master, original);
    await expect(
      SecureStorage.open({
        dataDir: f.dataDir,
        protection: { mode: 'os', protector: protector() },
      }),
    ).rejects.toMatchObject({ code: 'MODE_MISMATCH' });
    const wrong = JSON.parse(original);
    wrong.key = randomBytes(32).toString('base64');
    fs.writeFileSync(f.master, JSON.stringify(wrong));
    await expect(store.get('mail', 'a')).rejects.toMatchObject({
      code: 'DECRYPTION_FAILED',
    });
  });

  it('requires explicit local acknowledgement and never downgrades an OS key', async () => {
    const osProtector = protector();
    const f = fixture({ mode: 'os', protector: osProtector });
    vi.mocked(osProtector.isAvailable).mockResolvedValue(false);
    await expect(f.open()).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    expect(fs.existsSync(f.master)).toBe(false);
    vi.mocked(osProtector.isAvailable).mockResolvedValue(true);
    const store = await f.open();
    await store.set('mail', 'a', 'synthetic secret');
    const original = fs.readFileSync(f.master, 'utf8');
    vi.mocked(osProtector.isAvailable).mockResolvedValue(false);
    expect(await store.protectionInfo()).toEqual({
      mode: 'os',
      available: false,
    });
    await expect(f.open()).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await expect(
      SecureStorage.open({ dataDir: f.dataDir, protection: local }),
    ).rejects.toMatchObject({ code: 'MODE_MISMATCH' });
    expect(fs.readFileSync(f.master, 'utf8')).toBe(original);
    const fresh = fixture();
    const unacknowledged = { mode: 'local-key' } as ProtectionChoice;
    await expect(
      SecureStorage.open({
        dataDir: fresh.dataDir,
        protection: unacknowledged,
      }),
    ).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });

  it('redacts OS failures and rejects a wrong protector', async () => {
    const p = protector();
    const f = fixture({ mode: 'os', protector: p });
    vi.mocked(p.protect).mockRejectedValueOnce(
      new Error('private platform payload'),
    );
    const error = await f.open().catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'UNAVAILABLE' });
    expect(String(error).includes('private platform payload')).toBe(false);
    expect(error).not.toHaveProperty('cause');
    await f.open();
    await expect(
      SecureStorage.open({
        dataDir: f.dataDir,
        protection: { mode: 'os', protector: protector() },
      }),
    ).rejects.toMatchObject({ code: 'DECRYPTION_FAILED' });
  });

  it('shares one key across concurrent first-use instances and ordered writes', async () => {
    const p = protector();
    const f = fixture({ mode: 'os', protector: p });
    const stores = await Promise.all(
      Array.from({ length: 12 }, () => f.open()),
    );
    expect(p.protect).toHaveBeenCalledTimes(1);
    await Promise.all(
      stores.map((store, index) => store.set('mail', 'same', String(index))),
    );
    expect(await stores[0].get('mail', 'same')).toBe('11');
    await Promise.all(
      stores.map((store, index) =>
        store.set('mail', String(index), String(index)),
      ),
    );
    const reopened = await f.open();
    for (let index = 0; index < stores.length; index++) {
      expect(await reopened.get('mail', String(index))).toBe(String(index));
    }
  });

  it('encodes arbitrary identities without traversal or tuple collisions', async () => {
    const f = fixture();
    const store = await f.open();
    const pairs = [
      ['../outside', '/a/b'],
      ['a/b', 'c'],
      ['a', 'b/c'],
      ['a', '🌱'],
    ];
    for (const [namespace, id] of pairs)
      await store.set(namespace, id, 'synthetic');
    expect(f.files()).toHaveLength(4);
    expect(fs.readdirSync(f.dataDir)).toEqual(['secure-storage']);
    expect(
      fs
        .readdirSync(f.records)
        .every((name) => /^[a-f0-9]{64}\.json$/.test(name)),
    ).toBe(true);
    for (const invalid of ['', '\0', '\ud800', 'x'.repeat(1025)]) {
      await expect(store.get(invalid, 'a')).rejects.toMatchObject({
        code: 'INVALID_IDENTITY',
      });
    }
  });

  it.each(['root', 'keys', 'records', 'key', 'record'])(
    'rejects symlinks at %s',
    async (target) => {
      const f = fixture();
      const store = await f.open();
      await store.set('mail', 'a', 'synthetic');
      const selected = {
        root: f.root,
        keys: path.dirname(f.master),
        records: f.records,
        key: f.master,
        record: f.files()[0],
      }[target]!;
      const outside = path.join(f.dataDir, 'outside');
      fs.renameSync(selected, outside);
      fs.symlinkSync(outside, selected);
      await expect(store.get('mail', 'a')).rejects.toMatchObject({
        code: 'UNSAFE_PATH',
      });
      await expect(store.set('mail', 'a', 'replacement')).rejects.toMatchObject(
        { code: 'UNSAFE_PATH' },
      );
    },
  );

  it('uses private POSIX permissions and rejects linked records', async () => {
    const f = fixture();
    const store = await f.open();
    await store.set('mail', 'a', 'synthetic');
    if (process.platform !== 'win32') {
      for (const dir of [f.root, f.records, path.dirname(f.master)]) {
        expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
      }
      for (const file of [f.master, ...f.files()]) {
        expect(fs.statSync(file).mode & 0o777).toBe(0o600);
      }
    }
    fs.linkSync(f.files()[0], path.join(f.dataDir, 'linked'));
    await expect(store.get('mail', 'a')).rejects.toMatchObject({
      code: 'UNSAFE_PATH',
    });
  });

  it('keeps valid data on rejected/partial writes, cleans own temps and ignores interrupted temps', async () => {
    const f = fixture();
    const store = await f.open();
    await store.set('mail', 'a', 'original');
    const realWrite = fs.writeFileSync;
    vi.spyOn(fs, 'writeFileSync').mockImplementationOnce((file) => {
      realWrite(file, 'partial ciphertext');
      throw new Error('private IO payload');
    });
    await expect(store.set('mail', 'a', 'new')).rejects.toMatchObject({
      code: 'IO_ERROR',
    });
    expect(fs.readdirSync(f.records)).toHaveLength(1);
    expect(await store.get('mail', 'a')).toBe('original');
    vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
      throw new Error('rejected');
    });
    await expect(store.set('mail', 'a', 'new')).rejects.toMatchObject({
      code: 'IO_ERROR',
    });
    expect(await store.get('mail', 'a')).toBe('original');
    fs.writeFileSync(
      path.join(f.records, '.write-interrupted.tmp'),
      'interrupted ciphertext',
    );
    expect(await (await f.open()).get('mail', 'a')).toBe('original');
    const fresh = fixture();
    vi.spyOn(fs, 'linkSync').mockImplementationOnce(() => {
      throw new Error('rejected');
    });
    await expect(fresh.open()).rejects.toMatchObject({ code: 'IO_ERROR' });
    expect(fs.existsSync(fresh.master)).toBe(false);
    expect(fs.readdirSync(path.dirname(fresh.master))).toEqual([]);
    await fresh.open();
  });

  it('distinguishes inaccessible reads from absence and preserves data on flush failure', async () => {
    const f = fixture();
    const store = await f.open();
    await store.set('mail', 'a', 'original');
    vi.spyOn(fs, 'readFileSync').mockImplementationOnce(() => {
      throw new Error('private read error');
    });
    await expect(store.get('mail', 'a')).rejects.toMatchObject({
      code: 'IO_ERROR',
    });
    vi.spyOn(fs, 'fsyncSync').mockImplementationOnce(() => {
      throw new Error('private flush error');
    });
    await expect(store.set('mail', 'a', 'replacement')).rejects.toMatchObject({
      code: 'IO_ERROR',
    });
    expect(await (await f.open()).get('mail', 'a')).toBe('original');
    expect(fs.readdirSync(f.records)).toHaveLength(1);
  });

  it('rechecks managed directories after awaiting the platform boundary', async () => {
    const p = protector();
    const f = fixture({ mode: 'os', protector: p });
    const store = await f.open();
    await store.set('mail', 'a', 'original');
    const unprotect = vi.mocked(p.unprotect).getMockImplementation()!;
    vi.mocked(p.unprotect).mockImplementationOnce(async (key) => {
      const result = await unprotect(key);
      const outside = path.join(f.dataDir, 'outside');
      fs.renameSync(f.records, outside);
      fs.symlinkSync(outside, f.records);
      return result;
    });
    await expect(store.get('mail', 'a')).rejects.toMatchObject({
      code: 'UNSAFE_PATH',
    });
  });
});

describe('Electron key protector boundary', () => {
  it('guards readiness, weak/unknown Linux backends and unavailable encryption', async () => {
    const app = { isReady: vi.fn(() => false) };
    const storage = {
      isAsyncEncryptionAvailable: vi.fn(async () => true),
      getSelectedStorageBackend: vi.fn(
        (): 'basic_text' | 'unknown' | 'gnome_libsecret' => 'basic_text',
      ),
      encryptStringAsync: vi.fn(async () => Buffer.from('wrapped')),
      decryptStringAsync: vi.fn(async () => ({
        result: 'key',
        shouldReEncrypt: false,
      })),
    };
    const p = createElectronKeyProtector(app, storage, 'linux');
    expect(await p.isAvailable()).toBe(false);
    expect(storage.isAsyncEncryptionAvailable).not.toHaveBeenCalled();
    await expect(p.protect('key')).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });
    app.isReady.mockReturnValue(true);
    expect(await p.isAvailable()).toBe(false);
    storage.getSelectedStorageBackend.mockReturnValue('unknown');
    expect(await p.isAvailable()).toBe(false);
    storage.getSelectedStorageBackend.mockReturnValue('gnome_libsecret');
    expect(await p.isAvailable()).toBe(true);
    expect(await p.unprotect(await p.protect('key'))).toBe('key');
    storage.isAsyncEncryptionAvailable.mockResolvedValue(false);
    expect(await p.isAvailable()).toBe(false);
    const mac = createElectronKeyProtector(app, storage, 'darwin');
    storage.isAsyncEncryptionAvailable.mockResolvedValue(true);
    storage.getSelectedStorageBackend.mockClear();
    expect(await mac.isAvailable()).toBe(true);
    expect(storage.getSelectedStorageBackend).not.toHaveBeenCalled();
  });
});
