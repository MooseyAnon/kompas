# In-process email service

`EmailService` is a provider-independent, read-only service. Composition supplies
an `EmailConnectorRegistry` of real adapters; no adapters are selected by default.
The deterministic adapters under `test/fixtures/email/` are test-only.

Shared transient models and runtime validators live in
`src/shared/contracts/email.ts` (also exported from the contracts index).
`connector.ts` defines the adapter boundary; `registries.ts` defines the account
metadata boundary and its in-memory implementation. There is no IPC exposure.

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
to semantic inbox, page size 50 (maximum 100). A continuation repeats the same
operation, account, filters and page size. The service normalises timestamps to
UTC and checks response shape, identity, size and newest-first ordering. It never
interprets IDs/cursors, invents folder IDs or translates provider queries.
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

The default registry is **memory-only**. Restart restoration, credential storage,
real providers, application composition/shutdown wiring and authorised UI/IPC
consumers are future integrations. A replacement registry must preserve atomic
duplicate rejection and isolation. Shutdown must call `dispose`, not disconnect.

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
