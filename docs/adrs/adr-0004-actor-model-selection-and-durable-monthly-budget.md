# ADR 0004: Host model quotation and durable monthly budget mechanisms

Status: accepted; policy boundary amended by ADR0005 before actor API release.

## Decision

The host supplies explicit model requirements, reviewed current metadata,
availability, monetary ceiling and admission. Shared utilities may quote suitable
models; the application chooses actual models, voices and usage. All application
policy and credentials stay outside this package. Quality metadata is an ordinal
supplied by the host, never calibrated semantic confidence or authority.

The Node text engine detaches messages, obtains the host's model choice, counts
exact input for that choice, requotes and reserves before inference under one
original deadline. Current admission is rechecked before prompt I/O, generation
and delivery. A late result may account existing charges, never authorize a new
late dispatch. No hidden retry or fallback can relax the configured ceiling.

## Durable accounting

Use safe integer nano-USD at reviewed conservative rates. SQLite immediate
transactions, FULL durability and zero busy wait preserve atomic reservations
and immutable project/request/fingerprint bindings. The portable root never
imports SQLite; actual ESM/CJS exports preserve the native `node:` protocol.

Attempted uncertain charges retain their full reserve across restart and real
UTC month rollover. Cross-month completion is conservatively accounted against
both admission and completion months. Invalid/missing evidence cannot release a
possible charge. Accounted charges are not invoices, provider credit balances
or visibility into spending from unrelated clients.

Recognized overruns persist an owner-only ledger-wide `.overrun` marker before
SQL writer acquisition. The immutable committed reservation is readable under
WAL; exclusive no-follow file creation, file fsync and parent-directory fsync
persist the safety evidence independently of a competing writer. Marker presence
blocks every connection/project sharing the file across restart. Preserve it
with the database; explicit reconciliation is required. Persistence failure
blocks the current owner for storage review. No lock retry or automatic reset.

Optional bounded occurrence primitives preserve original host-authenticated UTC,
reject expired/future or changed retained occurrences and never delete spend
fences during cleanup. The host decides what qualifies; counts imply no model
promotion. No credentials, raw prompts, dialogue or audio are stored in the ledger.

## Qualification

Requirements tests cover numeric/price/context/availability bounds, explicit
host selection, no defaults, concurrent actual SQLite writers, idempotency,
restart, crash recovery, original occurrence integrity, rollover and independent
overrun fencing. Every changed executable participates in combined coverage.
Source/main CI, normal review, approved package CD and registry qualification
precede downstream adoption. Protocol/storage tests do not establish provider
billing, inference quality, latency or production readiness.
