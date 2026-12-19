import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { SecureStorageError } from './secure-storage.error';

const PRIVATE_DIRECTORY_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;
const MAX_PRIVATE_FILE_BYTES = 16 * 1024 * 1024;

function hasErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === code
  );
}

function writeAndFlush(fd: number, contents: string): void {
  try {
    fs.writeFileSync(fd, contents, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

export function statEntry(file: string): fs.Stats | undefined {
  try {
    return fs.lstatSync(file);
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) {
      return undefined;
    }

    throw error;
  }
}

export function privateDirectory(directory: string): void {
  const existing = statEntry(directory);

  if (!existing) {
    try {
      fs.mkdirSync(directory, { mode: PRIVATE_DIRECTORY_MODE });
      flushDirectory(path.dirname(directory));
    } catch (error) {
      if (!hasErrorCode(error, 'EEXIST')) {
        throw error;
      }
    }
  }

  const stat = fs.lstatSync(directory);

  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new SecureStorageError('UNSAFE_PATH');
  }

  fs.chmodSync(directory, PRIVATE_DIRECTORY_MODE);
}

export function readPrivateFile(file: string): string | undefined {
  const stat = statEntry(file);

  if (!stat) {
    return undefined;
  }

  const unsafeEntry =
    !stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1;

  if (unsafeEntry) {
    throw new SecureStorageError('UNSAFE_PATH');
  }

  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);

  try {
    // Bound damaged/untrusted records before parsing them.
    if (fs.fstatSync(fd).size > MAX_PRIVATE_FILE_BYTES) {
      throw new SecureStorageError('CORRUPT_DATA');
    }

    fs.fchmodSync(fd, PRIVATE_FILE_MODE);

    return fs.readFileSync(fd, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
}

export function flushDirectory(directory: string): void {
  // Windows mode bits are not ACLs, and directory fsync is POSIX-specific.
  if (process.platform === 'win32') {
    return;
  }

  const fd = fs.openSync(directory, fs.constants.O_RDONLY);

  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

/** Publish complete bytes only. Exclusive publication never replaces a key. */
export function atomicWrite(
  destination: string,
  contents: string,
  exclusive = false,
): void {
  const directory = path.dirname(destination);
  const temporary = path.join(directory, `.write-${randomUUID()}.tmp`);
  const fd = fs.openSync(temporary, 'wx', PRIVATE_FILE_MODE);

  try {
    writeAndFlush(fd, contents);

    if (exclusive) {
      try {
        fs.linkSync(temporary, destination);
      } catch (error) {
        if (!hasErrorCode(error, 'EEXIST')) {
          throw error;
        }
      }
    } else {
      fs.renameSync(temporary, destination);
    }
  } finally {
    // Remove only this operation's temp; never remove another writer's file.
    if (statEntry(temporary)) {
      fs.unlinkSync(temporary);
    }
  }

  flushDirectory(directory);
}
