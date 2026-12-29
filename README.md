# @plasius/ai-router

## Background-funded inference budgets

The optional `@plasius/ai-router/allowances` entry keeps monthly accounting off
the inference critical path. `createMonthlyAllowanceLedger` uses host-owned,
strongly consistent read/CAS storage to reserve bounded worker envelopes in the
background. Explicitly reconcile the opening month's spend before granting any
allowance. `createFundedAllowance` performs synchronous per-call reservation and
dispatch fencing within that already-funded envelope; it performs no I/O.

Hosts quote validated worst-case integer nano-USD costs before dispatch, settle
known usage, and asynchronously submit cumulative reports. Close an allowance
before returning its known-unused funds. Unknown attempted charges survive
expiry, process loss and UTC-month rollover; never recreate a spendable local
handle from a reused grant or release funds merely because a lease expired.
Reports include the immutable issuance month, preventing an old month's report
from settling a later grant that reuses an ID. Provider aggregate totals are
stored separately from the fixed opening balance and overlapping worker reports;
asynchronous arrival order cannot permanently double-charge the ledger.
Duplicate global grant IDs return no spendable envelope. Storage deadlines may
leave a committed grant; reconcile it rather than issuing an optimistic retry.

The projection distinguishes confirmed spend and warning thresholds80/90/95,
outstanding reservations, temporary reservation saturation, monthly exhaustion
and next UTC reset. Hosts authenticate/revoke workers, evaluate current remote
rollout, localize player notices and poll status independently of inference.
This library does not read provider billing, select models, authorize players,
implement a cloud database or guarantee spending by other clients sharing a key.
The existing Node SQLite API remains single-host. See
[ADR0005](docs/adrs/adr-0005-background-funded-budget-allowances.md).
Its constructor permits at most one second of SQLite bootstrap lock waiting;
ready-store reservation and settlement operations retain a zero busy timeout.

For per-principal quotas, pass `ownerLimits: [{owner, limitNanoUsd}]` to the
monthly ledger and explicit `openingOwnerSpend: [{owner, spentNanoUsd}]` to
`openMonth`. Every configured owner needs a baseline; their total must not exceed
the shared opening balance. `snapshotOwner({...context, owner})` returns shared
counters and that owner's counters only. Grant admission checks both limits in
one CAS, including uncertain old-month liabilities. Owner IDs come from trusted
server authentication; `generation` separately identifies the worker lifetime.
Unknown owners are denied. Quota configuration is defensively copied and
persisted; differently configured replicas fail closed, including older replicas
without owner quotas. No automatic policy migration or quota borrowing exists.
See [ADR0006](docs/adrs/0006-owner-monthly-allowances.md).

[![npm version](https://img.shields.io/npm/v/@plasius/ai-router.svg)](https://www.npmjs.com/package/@plasius/ai-router)
[![Build Status](https://img.shields.io/github/actions/workflow/status/Plasius-LTD/ai-router/ci.yml?branch=main&label=build&style=flat)](https://github.com/Plasius-LTD/ai-router/actions/workflows/ci.yml)
[![coverage](https://img.shields.io/codecov/c/github/Plasius-LTD/ai-router)](https://codecov.io/gh/Plasius-LTD/ai-router)
[![License](https://img.shields.io/github/license/Plasius-LTD/ai-router)](./LICENSE)
[![Code of Conduct](https://img.shields.io/badge/code%20of%20conduct-yes-blue.svg)](./CODE_OF_CONDUCT.md)
[![Security Policy](https://img.shields.io/badge/security%20policy-yes-orange.svg)](./SECURITY.md)
[![Changelog](https://img.shields.io/badge/changelog-md-blue.svg)](./CHANGELOG.md)

Cost-aware AI task routing, budget, confidence, and SLO policy for Plasius agentic AI workloads.

## Scope

This package is part of the layered `@plasius/ai-*` package family. It provides deterministic route selection with confidence, budget, escalation, and fallback policy controls.

## Install

```bash
npm install @plasius/ai-router
```

## Usage

```ts
import { packageDescriptor } from "@plasius/ai-router";

console.log(packageDescriptor.packageName);
```

```ts
import {
  selectAiProviderRoute,
  type AiRoutingPolicy,
} from "@plasius/ai-router";
import type { AiProviderCandidate } from "@plasius/ai-providers";

declare const candidates: readonly AiProviderCandidate[];
declare const requestId: string;

declare const policy: AiRoutingPolicy;

const decision = selectAiProviderRoute(requestId, candidates, policy);
console.log(decision.mode, decision.selected?.providerId);
```

## Host-directed model mechanisms

The application owns which models and voices it uses, its eligibility and
quality requirements, actor behaviour, interaction classification, spending
allowance and credentials. This package contains no application model catalogue,
prices, account identifiers, secrets, actor tiers or automatic usage policy.

`selectActorModelRoute(input)` is an optional pure lowest-quote utility over
explicit host requirements and reviewed runtime metadata. Supply the required
positive-integer quality ordinal, capability, token bounds, current account
availability and remaining budget. Missing requirements fail closed; quality
ordinals have no built-in meaning and never establish calibrated confidence.
Qualified equal quotes use supplied priority, then stable model identity.

`createActorTextDispatcher` from `@plasius/ai-router/node` requires a host
`chooseModel` callback and explicit per-request quality requirement. The callback
may choose any suitable model, including a more expensive one. The engine
revalidates that SAME choice against capability, availability, fresh reviewed
prices, context/output bounds and current budget. There is no substitution if
the host declines or chooses an unavailable/unaffordable model.

The engine detaches input messages and the selection snapshot, counts exact
input through the released `@plasius/ai/openai-text` client (optional peer
1.5.1+), requotes, rechecks current host admission and atomically reserves before
generation. Every stage shares the original absolute deadline and cancellation;
late accounting may settle accepted work without delivering expired output.
It does not classify application interactions, promote characters or record
qualifying activity. The application decides when to call it and owns authorized
views, output validation, identity, memory and final effects. Root routing needs
no OpenAI peer.

## Durable local budget (Node.js 24)

`createSqliteActorBudgetStore` receives a private file path, trusted project
scope and an explicit site-configured ceiling in integer nano-USD. There is no
built-in monetary allowance. Retention windows, observation count and database
capacity limits are configurable. Inconsistent durable ceilings fail closed.

Only a fresh atomic `reserved` result permits dispatch. Request ID/fingerprint
bindings prevent redelivery from granting another dispatch. Valid usage settles
at reviewed conservative rates; snapshots report local accounted charges rather
than invoices or provider credit balances. Attempted uncertain calls retain the
complete reserve across restart and month rollover. All managed paths must
share the same store; other clients' project spending is outside its visibility.

A recognized priced overrun persists an owner-only `<filePath>.overrun` marker
with file/directory fsync before contended SQL settlement. Every connection and
reopened owner rejects work while it exists, across all projects sharing that
ledger. Preserve the marker with the database; authoritative reconciliation is
required. Failed persistence blocks the current owner for storage review.

The optional `observeInteraction`/`recentInteractions` primitives deduplicate
host-authenticated original occurrences, preserve original UTC across delayed
redelivery and compact bounded expired observations without deleting spend
fences. They assign no routing meaning to a count and are never called
implicitly by the dispatcher. Storage contention has zero busy wait/no retry.
Close the store with its owning lifecycle.

See [ADR0004](docs/adrs/adr-0004-actor-model-selection-and-durable-monthly-budget.md)
and [ADR0005](docs/adrs/adr-0005-site-owned-model-policy.md).

## Development

```bash
npm install
npm run build
npm run typecheck
npm run test
npm run test:coverage
npm run lint
npm run pack:check
```

## Release Workflow

Protected `main` releases use a two-step flow:

1. Run `.github/workflows/cd.yml` on `main` with `phase=prepare` and the appropriate version bump.
2. The approved preparation path creates the release commit through its governed PR.
3. Publication is dispatched for that exact release commit only after successful main CI, using the protected `production` environment. Do not publish locally.

## Governance

- Security policy: [SECURITY.md](./SECURITY.md)
- Code of conduct: [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)
- ADRs: [docs/adrs](./docs/adrs)
- CLA and legal docs: [legal](./legal)

## License

Apache-2.0
<!-- BEGIN PLASIUS RELEASE INTEGRITY -->
## Release integrity

Production package publication runs only from `.github/workflows/cd.yml` on
protected `main`. The job verifies that the prepared commit is still the
current main commit and has an exact successful `ci.yml` push result before it
mutates release state. Public package CI runs on GitHub-hosted capacity so it
cannot execute on company-managed runners. npm publication runs on
GitHub-hosted Node.js 24 with pinned npm 11.6.2, uses the protected `production` environment and
short-lived npm OIDC with provenance, and has no long-lived npm write-token
fallback. Rollback disables CD; it never rewrites published package history.
<!-- END PLASIUS RELEASE INTEGRITY -->
