# ADR0005: Background-funded monthly inference allowances

Status: proposed implementation, Task79 under site Story2738/Feature2637.

## Decision

Add optional portable `@plasius/ai-router/allowances`. Existing SQLite actor
accounting remains a single-host API, unchanged. A host-supplied linearizable
read/CAS store persists a shared monthly ledger. Background grants reserve small
bounded allowances before workers become ready. Synchronous worker admission
then reserves from this funded envelope without network/storage/provider-billing
I/O. Background reports settle known usage; closing returns only proven unused
funds. Expiry/crash/timeouts never release uncertain charges automatically.

The host owns authentication, project scope, trusted clocks, prices and valid
worst-case quotes, current remote flag/capabilities, provider transport and
production storage. Opening month spend must be explicitly reconciled before
any grant. No process-only authority, global singleton, billing credential or
game lore belongs in this library. The existing site supplies Cosmos CAS; tests
use serialized native stores and two independent installed consumers.

At most three CAS conflict attempts run in the background under one deadline;
no provider call is retried. Missing/malformed/unavailable storage, clock rollback,
expired grants and exhausted allowances fail closed. Exact IDs and cumulative
monotone reports survive retries/restarts. Old-month liabilities reduce new-month
headroom until positively settled. Scope, limits and record counts are bounded.

Warnings at80/90/95 are neutral numeric projections; hosts localize/present them
and poll status separately. Reserved money is not represented as billed spend.
The public helper neither enables a feature nor grants player access. Hosted
rollout inherits stored hearthward.family-playtest.enabled, backend evaluation,
hearthward.play/speech capabilities and persisted-disabled rollback. Local/CI
fixtures are not production spend or model-quality evidence.

Task81 exposed independent SQLite bootstrap contention in the existing full
suite. WAL-mode transitions can return SQLITE_BUSY without using SQLite's busy
handler. Retry only idempotent constructor initialization for at most one second
of lock waiting, with SQLite busy_timeout=0. Non-lock errors fail immediately;
ready-store operations retain their original immediate denial. A controlled
independent-process lock regression must fail the original and pass the fix.

## Acceptance

Tests precede code: competing final-cent grants, CAS contention/uncertain writes,
immutable inputs, duplicate/mismatched/stale reports, crash/expiry/UTC rollover,
unknown opening spend, price/cost overflow, local dispatch fencing/cancellation,
no remote I/O on the inference path, warning projections and bounded failure.
No old API/default/coverage gate change. All changed runtime in combined LCOV
>=80%, strict types/lint/build/pack/audit/docs and exact source/main CI plus
approved main/production release and registry qualification before adoption.
