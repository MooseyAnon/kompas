import type { App, SafeStorage } from 'electron';
import { SecureStorageError } from './secure-storage.error';

/** Only the random master key crosses this platform boundary. */
export interface KeyProtector {
  isAvailable(): Promise<boolean>;
  protect(key: string): Promise<Buffer>;
  unprotect(wrapped: Buffer): Promise<string>;
}

type ElectronKeyStorage = Pick<
  SafeStorage,
  | 'isAsyncEncryptionAvailable'
  | 'encryptStringAsync'
  | 'decryptStringAsync'
  | 'getSelectedStorageBackend'
>;

/** Inject Electron after app readiness; importing this module has no OS effects. */
export function createElectronKeyProtector(
  app: Pick<App, 'isReady'>,
  storage: ElectronKeyStorage,
  platform: NodeJS.Platform = process.platform,
): KeyProtector {
  async function isAvailable(): Promise<boolean> {
    if (!app.isReady()) {
      return false;
    }

    if (!(await storage.isAsyncEncryptionAvailable())) {
      return false;
    }

    if (platform !== 'linux') {
      return true;
    }

    const backend = storage.getSelectedStorageBackend();

    return backend !== 'basic_text' && backend !== 'unknown';
  }

  async function requireAvailable(): Promise<void> {
    if (!(await isAvailable())) {
      throw new SecureStorageError('UNAVAILABLE');
    }
  }

  return {
    isAvailable,

    async protect(key) {
      await requireAvailable();

      return storage.encryptStringAsync(key);
    },

    async unprotect(wrapped) {
      await requireAvailable();

      return (await storage.decryptStringAsync(wrapped)).result;
    },
  };
}
