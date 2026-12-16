# Gmail IMAP connector

`GmailImapConnector` in `gmail-imap.ts` implements `EmailConnector` directly.
Connector ID: `gmail-imap`. Main-process composition must await startup recovery
before exposing the service:

```ts
const accounts = new SqliteEmailAccountRegistry(storage.db);
const connector = await GmailImapConnector.open({ secrets, accounts });
const email = new EmailService({
  accounts,
  connectors: new EmailConnectorRegistry([connector]),
});
const account = await email.connect({
  connectorId: 'gmail-imap',
  setup: { emailAddress, appPassword },
});
```

Use the same registry for the connector and service. Maintain **one live connector
owner per secure-storage root** in the main process; dispose the previous owner
before opening its replacement. `createClient` is a trusted dependency-injection
seam for isolated protocol tests, not a settings field or renderer capability.
No application startup, settings, IPC or reset wiring is included here.

## Setup and private storage

Setup is a strict `{ emailAddress: string, appPassword: string }` object. The
address is trimmed and lowercased, with email syntax/254-character validation.
The generated 16-letter app password accepts presentation whitespace. Other
fields and password formats are rejected. Dots, plus aliases and domains are
never equated; Google Workspace addresses use the same fixed Gmail endpoint.
No setup object enters account metadata, logs or diagnostics.

Encrypted namespace `email.gmail-imap.v1` contains version-1 credential objects
`{ version: 1, emailAddress, appPassword }` keyed by the allocated account UUID.
The known `pending-setups` record is an encrypted bounded UUID array. Its update
queue serializes journal publication, credential writes and cleanup. The journal
is durable **before** the credential write; returning from connector connect does
not imply service registration. Entries persist until rollback, disconnect,
pruning of registered entries on subsequent setup, or startup reconciliation.

Startup validates the whole ownership set first. Registered Gmail IDs (including
non-usable pending-disconnect rows) retain credentials. Only absent journaled IDs
are deleted. A different connector owning a journaled ID fails closed. Failure
retains recovery evidence; startup performs no mailbox/network calls. Registered
accounts do not need to be in the journal to restore authentication by their ID.
Never sweep another namespace or delete all secrets to recover an account.

The registry and credential files are separate durable resources, so there is no
cross-store transaction. A crash between credential publication and registration
leaves a recoverable journaled orphan. Disconnect commits non-usability first;
interrupted deletion/removal leaves a discoverable row for explicit retry, even
if the secret is already absent. Post-publication storage errors preserve cleanup
authority in memory and on disk. Physical deletion of a corrupt record is not
authorized by these APIs: preserve it and resolve storage protection/recovery
through trusted owner-controlled handling. No new migration or public API version
is introduced.

## Sessions, cancellation and errors

Each network operation owns one independent short-lived ImapFlow session, capped
at eight simultaneous sessions. There is no pooling, selection race, cross-account
session reuse or connector reconnect loop. Authentication checks inbox access
before connect/test succeeds. Host `imap.gmail.com`, port 993, implicit TLS,
verified certificates/hostname and minimum TLS 1.2 are fixed. Logging, wire traces,
automatic IDLE, compression, auto-enable and binary fetch are disabled.

Plaintext credentials are loaded on demand. No credential cache is retained;
ImapFlow's password reference is cleared after authentication and on teardown.
JavaScript strings cannot be guaranteed physically zeroed. Abort/deadline closes
the owned socket and races pending SDK work; disconnect cancels only the selected
account. Socket teardown does not remove a registration. `dispose` is terminal,
resource-only and preserves durable state. It drains the serialized write queue
before returning; late rollback on a disposed owner leaves its durable journal
for startup recovery. If disposal times out, do not open a replacement owner
while the old write may still be pending; close the process and let startup
reconciliation recover it. `status` reads only cached metadata; active test failure
retains the account for user action.

Errors are fixed-message `EmailError`s. Settings should handle `INVALID_QUERY`
(setup/constraint correction), `CONFLICT` (duplicate or pending disconnect),
`AUTHENTICATION_FAILED` (missing/corrupt credential, restore protection or remove
and reconnect), `PERMISSION_DENIED`, `CONNECTION_FAILED`, `TIMEOUT`,
`RATE_LIMITED`, `PROVIDER_ERROR` (including storage failures), and retrieval errors.
Never silently replace missing/corrupt credentials. Failed disconnect must remain
visible and retryable. App passwords are **not** remotely revoked by disconnect;
the owner revokes them in Google account settings if desired.

## Read-only semantics and finite bounds

Mailbox access uses read-only `mailboxOpen` (EXAMINE). Fetch uses envelope,
INTERNALDATE, flags and BODYSTRUCTURE; selected text leaves use bounded
`BODY.PEEK[part]` only. No full message source, attachment payload, flag change,
mailbox mutation, send operation or external resource fetch is implemented.

- Omitted folder means semantic `INBOX`; explicit folders are non-recursive.
  `listFolders` uses LIST without message enumeration/counts, preserves parents
  and selectability, and maps known special-use flags.
- Search uses standard IMAP AND semantics: `from` → `FROM`, `to` → `TO`, `subject`
  → `SUBJECT`, `body` → `BODY`, `query` → `TEXT` (which can also search headers).
  Gmail is authoritative for text, including case, punctuation, address matching
  and MIME coverage. This replaces exact envelope equality and case-insensitive
  local substring checks; membership can change independently of `read.bodyText`.
  Strings are encoded as data by the SDK, not Gmail query syntax. Text is at most
  1,024 UTF-16 units; controls and isolated surrogates fail `INVALID_QUERY`.
  `SINCE`/`BEFORE` select a padded day superset; the connector applies exact UTC
  lower-inclusive and upper-exclusive boundaries to `INTERNALDATE`.
- Each traversal runs one strict `UID SEARCH`. The connector deduplicates the
  returned UIDs and reverses ImapFlow's ascending sequence as an internal recency
  heuristic. There is no received-date or relevance ordering guarantee. Each
  page fetches metadata for at most `limit` candidates in batches of up to 25.
  Exact timestamp filtering may leave partial or empty pages; use `nextCursor`,
  not result count, to determine exhaustion. Valid zero-hit searches fetch no
  metadata. Refused, malformed or incomplete searches fail explicitly.
- Each session allows at most **96 explicit SDK requests** and **8 MiB received**.
  SDK initialization may issue its own bounded capability/LIST commands; socket
  bytes/deadline still cover them. Response bounds: 64 KiB line, 1 MiB+1 literal,
  1 MiB+64 KiB assembled response and 8,192 tokens. IMAP throttling and partial
  message-limit notices stop the session. An exceeded resource or deadline bound
  fails explicitly. Narrow the folder/date range if a search exceeds response
  bounds; lowering the page limit reduces metadata work, not SEARCH reply size.
- List, search and continuation fetch metadata only. Search exhaustion is relative
  to Gmail's returned results and supported content, not an independent index.
  No mailbox/message data is persisted or indexed.

## Identities, continuation and MIME

Folder IDs are `gf1.` plus canonical base64url JSON `[1, path]`; message IDs are
`gm1.` plus `[1, accountId, path, UIDVALIDITY-decimal, UID]`. Consumers must treat
them as opaque, not authorization tokens. Lengths/types/canonical encoding and
account binding are checked before network access. Read checks UIDVALIDITY and
exact UID existence; stale/moved/deleted references return `MESSAGE_NOT_FOUND`.
A Gmail message in multiple labels has separate mailbox-scoped references.
Membership reports only the selected mailbox, not a fabricated full label set.

Random `gc1.` UUID cursors reference an in-memory account/operation/filter/limit
binding, mailbox path, UIDVALIDITY, a packed UID sequence and its next offset.
A successful continuation consumes its token, reusing the sequence under a new
token if more candidates remain. Tokens expire after five minutes or on
restart/dispose/account disconnect. The cache holds at most 128 tokens and 1 MiB
of UID arrays (four bytes per UID). It prunes expired tokens and evicts the oldest
at the entry cap; exceeding the byte budget fails with `UNSUPPORTED_OPERATION`.

The initial UID sequence defines traversal membership. New mail does not enter
an existing traversal, and metadata can change between pages. Changed UIDVALIDITY
invalidates the cursor. FETCH must cover the requested UIDs: an omitted row could
mean deletion or an incomplete provider response, so the connector returns
`PROVIDER_ERROR` and does not consume the token. Retry the page for a transient
failure, or start a new traversal if the candidate was removed. There is no
snapshot guarantee or membership recheck. Invalid or mismatched continuations
return `INVALID_CURSOR`.

BODYSTRUCTURE traversal permits 128 nodes, depth 16 and 32 selected text leaves.
Multipart alternatives prefer a plain and HTML representation; mixed parts are
joined. Aggregate encoded text is bounded to 1 MiB per message; unknown sizes use
the cap conservatively. Partial/malformed transfer data, unsupported encodings,
unknown charsets and limit overflow fail safely. MailParser decodes transfer and
character encodings with a two-second parse budget bounded by the caller deadline.
HTML traversal uses parse5, rejecting depth over 64 or 20,000 visited nodes even
for retained alternatives. When plain text is not selected, HTML-derived text
omits executable/style markup and retains useful link URLs.
Optional HTML is original **untrusted** markup and must not be rendered directly.

Attachment metadata comes only from structure, including named/identifiable
inline files and embedded messages. Unknown filenames are empty strings; unknown
optional metadata is absent. Encoded wire size is not misreported as decoded file
size: `sizeBytes` is returned only for unencoded parts. Encoded headers/filenames
are decoded by ImapFlow. Missing collections become empty arrays; missing
INTERNALDATE is an error. No raw headers or bodies appear in summaries.

Dependencies `imapflow` 2.15.0 and `mailparser` 3.15.5 are pinned, MIT-licensed,
pure JavaScript and require Node >=20 (compatible with the installed Electron 45
and repository Node 23). Mailparser includes its own declarations; no separate
type package is needed. Existing parse5 supplies bounded HTML normalization.
There is no production composition in this stage, so the normal application
bundle does not yet import this connector. Repeat package/runtime bundling checks
when email is wired into the main process in the settings stage.

## Verification

`test/gmail-imap.test.ts` runs the shared connector conformance suite
against this connector, real ImapFlow and the isolated in-memory IMAP server in
`test/fixtures/email/imap-server.ts`. It also covers durable SQLite/encrypted
storage, cancellation, protocol behavior, limits, MIME and failures. The shared
fixture accepts an optional registry so real durable composition uses the same
registry for service and connector.

`SMOKE.md` describes the separately gated live check. Offline tests and packaging
do not establish live Gmail acceptance or OS-backed Keychain protection.
