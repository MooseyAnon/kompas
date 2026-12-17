# In-process email service

`EmailService` is a provider-independent, read-only service. Composition supplies
an `EmailConnectorRegistry` of real adapters; no adapters are selected by default.
The deterministic adapters under `test/fixtures/email/` are test-only.

Shared transient models and runtime validators live in
`src/shared/contracts/email.ts` (also exported from the contracts index).
`connector.ts` defines the adapter boundary; `registries.ts` defines the account
metadata boundary and its in-memory implementation. `email.module.ts` exposes
the validated v1 commands to trusted Settings through the existing app bridge.

## Public API

All nine methods return promises:

- `listAccounts(options?)` → `EmailAccount[]`
- `connect({ connectorId, setup }, options?)` → `EmailAccount`
- `disconnect({ accountId }, options?)` → `void`
- `status({ accountId }, options?)` → `EmailAccountStatus`
- `testConnection({ accountId }, options?)` → `EmailAccountStatus`
- `list(ListEmailsRequest, options?)` → `EmailPage`
- `search(SearchEmailsRequest, options?)` → `EmailPage`
- `listFolders({ accountId }, options?)` → `EmailFolder[]`
- `read({ accountId, messageId }, options?)` → `EmailMessage`

`options` accepts an `AbortSignal` and an absolute epoch-ms `deadline`. Policy
caps operations at 30 seconds and interactive setup at 120 seconds by default.
Failed/cancelled setup additionally receives a fresh, bounded 30-second rollback
budget, independent of the cancelled caller. Trusted composition can override
these budgets. There are no automatic retries.

Every account-scoped call requires exactly one account ID. List/search default
to semantic inbox and a page limit of 50 (maximum 100). The limit is an upper
bound: pages can be partial or empty and still have a continuation. Use only
`nextCursor === null` to determine exhaustion. A continuation repeats the same
operation, account, filters and limit. Cursors are opaque, can expire and do not
guarantee a snapshot of a mutable mailbox. Ordering is provider/connector-defined,
with no chronological or relevance guarantee. The service normalises timestamps
to UTC and checks response shape, identity and size. It never interprets
IDs/cursors, invents folder IDs or translates provider queries.
Connectors must enforce every explicit constraint and cursor binding or return
`UNSUPPORTED_OPERATION`/another appropriate `EmailError`.

## Lifecycle and privacy

Connect creates a provisional UUID context. The connector validates opaque
`setup` and returns safe metadata plus a canonical `accountKey`. Registration
atomically rejects duplicate `(connectorId, accountKey)` pairs. The key is
internal routing metadata and must not contain credentials. Connector-private
credentials/sessions stay keyed by the provisional account ID inside the
connector. `abortConnect` must clean partial setup idempotently without touching
another registration, including after cancellation. The service also initiates
rollback when an aborted setup settles late, successfully or exceptionally.
Cleanup failure is diagnosed safely; no provisional registration becomes usable.

`status` returns the registry's last known integration state without calling
the connector. The connector's `status` contract is likewise cached-only;
connectors can use that snapshot to populate connect/test results. Active
`testConnection` validates and updates registry status. Authentication and
availability failures retain the account, with a sanitised failure category.

Disconnect first makes an account non-usable and aborts its in-flight work.
Successful cleanup removes it. Failure/cancellation/timeout leaves a discoverable
non-usable state; retry `disconnect` to complete cleanup. Concurrent disconnect
attempts conflict. Late results cannot reach callers or restore registrations.

`dispose()` is idempotent, cancels active work and bounds resource release for
every registered connector. It never calls disconnect or removes configured
accounts/credentials. Calls after disposal fail with `CANCELLED`. Connectors
must actually cooperate with cancellation to release their underlying resources;
the generic service can bound waiting and suppress late output, not forcibly
terminate third-party code. A timed-out cleanup may need connector-owned recovery.

The default registry is **memory-only**. Durable composition can inject
`new SqliteEmailAccountRegistry(storage.db)` from `sqlite-account-registry.ts`
after the normal database migrations. Shutdown must call `dispose`, not disconnect.
`composition.ts` owns the application's registry, service and Gmail connector.
Startup restores local state without contacting Gmail. Data & Storage's full
workspace reset drains email work and removes Gmail credentials and metadata
before scheduling database deletion. It preserves the shared key and unrelated
secret namespaces. Interrupted cleanup is reported and can be retried after restart.

## Durable accounts and connector recovery

Migration `024_email_accounts.sql` (SQLite schema version 26) adds only safe
registration metadata to the existing app database. The registry performs direct
SQL reads/writes without an in-memory cache. SQL uniqueness constraints atomically
reject duplicate IDs and `(connectorId, accountKey)` pairs, including updates.
Insertion order survives reopening; returned values are independently parsed
copies. No credentials, setup payloads, sessions or message data belong here.
The constructor validates all existing rows and fails safely on missing schema or
malformed metadata, without resetting data. Registry errors use the existing
`EmailError` categories (`CONFLICT`, `ACCOUNT_NOT_FOUND`, `PROVIDER_ERROR`);
retrieval contracts and API version remain unchanged.

```ts
const accounts = new SqliteEmailAccountRegistry(storage.db);
const email = new EmailService({
  accounts,
  connectors: new EmailConnectorRegistry([connector]),
});
```

Reopening restores stable identity, last-known status and usability only, without
network/authentication calls or a new connected status. The connector must restore
its own private context using those stable IDs and the secure-storage module.
Missing credentials/connectors must produce a safe error for the selected ID;
never substitute another account. Gmail's connector-specific restoration is
described below.

Registration failure still invokes bounded `abortConnect`; a failed atomic add
does not require a registry removal first. If connect commits metadata but exceeds
its deadline, the service tries to remove it before provisional cleanup. If that
removal fails, it returns a safe failure and retains credentials for the durable,
discoverable registration. The user can subsequently disconnect that account.

Disconnect persists `usable: false` **before** cancelling work or invoking cleanup.
Failed invalidation returns an error without deleting credentials. Cleanup/removal
failures leave a non-usable registration for retry, including after restart or
after credentials were already deleted. If saving the final failure status also
fails, the earlier non-usable state remains durable with its prior cached status.
Status-write failures are safely translated and never report successful tests.

### Provisional-secret reconciliation

There is intentionally no generic secret enumeration. Connectors maintain an
encrypted, connector-owned pending-setup index under a **known key** in their own
namespace. Serialize index changes inside the connector:

1. Journal the provisional account ID before writing its credential record.
2. `connect` may write the secret under that ID; `abortConnect` idempotently
   deletes only that provisional ID's record. A failed rollback leaves the index
   entry for the next launch. Do not remove the index entry merely on returning
   from connector `connect`: service registration has not yet committed.
3. Before admitting any new setup at startup, read that index and compare IDs
   with the durable registry. Retain matching registrations routed to this
   connector; clean only absent provisional IDs in this connector's namespace.
   Treat a mismatched connector ID as a recovery error, not permission to delete.
4. Clear index entries only after successful reconciliation/cleanup. Preserve
   entries on storage failure. Registered IDs can be removed from the pending
   index while their credentials remain. Interrupted disconnects are represented
   by non-usable registry rows and must remain available for explicit retry.

This connector-owned journal design is demonstrated with synthetic secrets in
`test/email-account-registry.test.ts` and implemented by the Gmail connector.
No new registry interface or production reset wiring is added here. In 2.3,
coordinate reset with secure-storage deletion explicitly. The reset inventory
does not include `secure-storage/` and must not be assumed to remove it.

Errors are reconstructed as fixed-message `EmailError` instances with a common
category, retryability and optional numeric retry delay. No raw cause is retained.
Telemetry uses the existing recorder with only operation, outcome, timing and
safe category: no account/connector/message IDs, addresses, setup or query data.
Message HTML is untrusted; no rendering or resource fetching happens here.

## Verification entry points

```sh
npm test -- test/email-service.test.ts test/email-connector-contract.test.ts
```

`runEmailConnectorContract` in `test/fixtures/email/connector-contract.ts` is the
reusable public-service conformance suite. Supply a fresh connector, two isolated
account setups, provider folder IDs and the documented synthetic seed data. The
two fake instances demonstrate provider-independent registration and routing.
These offline tests do not establish real mailbox/authentication support.

## Gmail IMAP

The importable `gmail-imap/gmail-imap.ts` connector uses durable encrypted
credentials and the injected account registry. Await `GmailImapConnector.open`
before constructing the service. See `gmail-imap/README.md` for setup, recovery,
read-only protocol enforcement, query bounds and identities; `gmail-imap/SMOKE.md`
provides the explicitly owner-gated live acceptance procedure. Production
composition, settings and IPC remain subsequent integration work.
