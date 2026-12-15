# Main-process secure storage

`SecureStorage` stores opaque secret strings independently of email and IPC.
Inject the existing `storage.layout.dataDir` (resolved from Electron userData).
The root must already exist. No production composition is installed here.

```ts
// After await app.whenReady(), using Electron's app and safeStorage:
const secrets = await SecureStorage.open({
  dataDir: storage.layout.dataDir,
  protection: {
    mode: 'os',
    protector: createElectronKeyProtector(app, safeStorage),
  },
});
await secrets.set('connector-owned-namespace', accountId, serializedSecret);
const restored = await secrets.get('connector-owned-namespace', accountId);
await secrets.exists('connector-owned-namespace', accountId);
await secrets.delete('connector-owned-namespace', accountId);
```

Imports are from `secure-storage.ts` and `key-protector.ts`. `get` returns
`undefined` only for an absent record; an empty string is a present secret.
`exists` validates/authenticates a record without returning its plaintext.
Deletion is idempotent for absence and affects one record only. Ordinary shutdown
has no deletion step. Unlinking ciphertext does not promise physical erasure.

## Explicit protection choice

OS mode uses Electron 45's asynchronous safeStorage APIs to wrap a random
32-byte key. The adapter checks readiness before invoking safeStorage, checks
availability at each use, and rejects Linux `basic_text` and `unknown` backends.
It never enables plaintext encryption. Actual OS protection still needs a
packaged, isolated-data smoke check on the target platform.

An explicitly trusted fallback choice is:

```ts
protection: {
  mode: 'local-key',
  acknowledgeKeyAndCiphertextPermitDecryption: true,
}
```

Local-key mode prevents accidental plaintext credential exposure. Copying its
key and ciphertext together permits decryption. It is not OS-backed protection
and does not protect against same-user malware or full data-directory theft.
Later Settings composition must obtain the user's choice before using this mode.
An existing store must always be opened in its original mode. Key rotation,
mode conversion, export and destructive recovery are not implemented.

## Layout and guarantees

- `secure-storage/keys/master.json`: version 1 key envelope; records mode and
  either the OS-wrapped key or the explicitly opted-in local key, base64 encoded.
- `secure-storage/records/<sha256>.json`: strict version 1 AES-256-GCM envelopes
  containing only algorithm, nonce, authentication tag and ciphertext. Each write
  uses a random 12-byte nonce and a 16-byte tag. JSON `[1, namespace, id]` is both
  AAD and the input to the deterministic filename hash. Names never become paths.
- Managed directories/files use POSIX 0700/0600. These bits do not implement
  Windows ACLs; Windows/Linux have not been platform-verified. Managed symlinks,
  non-regular files and hard-linked records/keys are rejected. The app-data root
  is trusted, not an arbitrary caller-provided path. This is not a sandbox against
  a same-user process actively replacing directory ancestors during I/O.

Operations across instances share a main-process queue, including async key
access. Small bounded file I/O is synchronous inside that queue. Writes use
unique same-directory 0600 temporary files, file fsync, atomic rename and POSIX
directory fsync. Key creation publishes by exclusive hard link: a competing
creator cannot replace the winner. Multiple production writer processes are not
a supported composition; use the application's single main-process owner.

A failed pre-publication write leaves the prior record intact. After a rename or
unlink, directory-flush errors are reported as failures although the operation
may already be visible; callers can reread/retry. Failed operations remove only
their own temporary files. Interrupted-process temporary files are ignored and
retained, never promoted or automatically removed: they may belong to another
writer. They contain only encrypted envelopes (or the chosen key material in the
key directory). Missing keys with any record-directory entries fail closed.
Corrupt/unknown envelopes are preserved and cannot be overwritten by `set`.

## Safe errors

`SecureStorageError` exposes a fixed message and one of:
`INVALID_IDENTITY`, `UNSAFE_PATH`, `UNAVAILABLE`, `MODE_MISMATCH`, `MISSING_KEY`,
`CORRUPT_DATA`, `DECRYPTION_FAILED`, `IO_ERROR`. No raw OS/crypto cause, path,
namespace, identifier or plaintext is retained. `protectionInfo()` returns only
the chosen mode and current platform availability, not a health check of every
record. Failure to open is conveyed by the safe error category.

There is no secret listing, generic secret IPC, backup, telemetry or email
dependency. Connector-specific reconciliation must use connector-owned known
keys/indexes, as described in the email module README.
