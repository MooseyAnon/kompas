const MESSAGES = {
  INVALID_IDENTITY: 'Use a valid secret namespace and identifier.',
  UNSAFE_PATH: 'Secure storage contains an unsafe filesystem entry.',
  UNAVAILABLE: 'Unlock the OS key store and retry; local-key mode is opt-in.',
  MODE_MISMATCH: 'Open this store using its original protection mode.',
  MISSING_KEY: 'The encryption key is missing. Preserve data for recovery.',
  CORRUPT_DATA: 'Secure storage is damaged. Preserve data for recovery.',
  DECRYPTION_FAILED:
    'The secret cannot be decrypted. Preserve data for recovery.',
  IO_ERROR: 'Secure storage could not be accessed. Check storage permissions.',
} as const;

export type SecureStorageErrorCode = keyof typeof MESSAGES;

/**
 * Fixed messages only: platform errors, paths and raw causes are never retained.
 */
export class SecureStorageError extends Error {
  constructor(readonly code: SecureStorageErrorCode) {
    super(MESSAGES[code]);

    this.name = 'SecureStorageError';
  }
}
