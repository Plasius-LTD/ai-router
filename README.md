# @plasius/ai-router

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

## Actor model routing

`selectActorModelRoute(input)` is an additive pure selector for dialogue and
supported speech. The host supplies actor importance (`system`, `key`,
`ordinary`), qualifying interaction count, complexity, a token allowance,
reviewed unexpired model metadata, account availability and remaining budget.
It chooses the least quoted cost meeting the required quality/capability,
context and output limits. Equal quotes use optional host `priority` (lower is
preferred), then stable lexical tie-breaking. All suitable
available models may participate. Unknown/ambiguous metadata stays unavailable.

Importance floors and the frequency threshold are configurable. Quality bands
are authored routing policy, never calibrated confidence. Actions and ambient
callouts stay on their existing local paths. Model choice changes no identity,
memory, knowledge, consent or game authority. Host stored services/capability
admission remains required; the router's own feature flag cannot activate actors.

Use an initial token bound for selection, then count the exact frozen request
with the selected model. Requote that same model with the authoritative count
and atomically reserve its maximum priced charge before generation. No fallback
or escalation from the legacy selector can override this separate hard cap.

## Durable local budget (Node.js 24)

Import `createSqliteActorBudgetStore` from `@plasius/ai-router/node`; the portable
root never imports SQLite. Supply a private `filePath`, trusted `projectScope`
and `monthlyLimitNanoUsd` (`100_000_000_000` for $100). Window, observation count
and database capacity limits are configurable. Files use owner-only permissions.
Budget ceilings are durable: inconsistent startup configuration fails closed.

`reserve` binds a host-generated request ID, immutable request fingerprint and
maximum charge. Only a fresh `reserved` result permits dispatch; redelivery
returns `duplicate`, never another dispatch permission. `settle` uses
`accountedCostNanoUsd`, derived from verified usage at reviewed conservative
rates. Snapshot `accountedNanoUsd` is local conservative accounting, not an
invoice. Missing billing evidence retains the complete reservation. A later
`not-started` assertion cannot release an already attempted uncertain call.
An overrun contradicting the reservation fences future dispatch for review.
The private `<filePath>.overrun` marker is written and file/directory-synced
before contended SQL settlement. Its presence blocks EVERY project sharing that
ledger file, including already-open connections and restarts; ordinary write
contention cannot discard this evidence. Keep the marker with the database and
never delete it to recover capacity. Reconciliation requires authoritative
billing review, not a timeout/reset. If marker persistence fails, the current
owner remains blocked and reports unavailable; storage recovery needs review.

The ledger uses real UTC calendar months independently of game time. Outstanding
reservations from every month reduce current capacity. A cross-month completion
is conservatively accounted against admission and completion months. Restarts,
timeouts and month rollover cannot erase uncertain charges. All managed cloud
paths, including TTS, must share the same ledger. Other clients' project spend
and provider credit balances are not observable through this local store.

`observeInteraction` records a bounded host occurrence; `recentInteractions`
reads the current window without counting a speech-render retry as new activity.
Every occurrence supplies immutable `occurredAtUtcMs` separately from current
delivery time. Expired deliveries cannot become fresh after cleanup; a changed
original time conflicts while retained. The host authenticates original time
rather than accepting a player-supplied timestamp.
These are routing observations, not action queues or authoritative world memory.
Only the host may authenticate/record them. Expired observation cleanup never
deletes reservation fences. SQLite contention uses zero busy wait and no retry;
unavailable storage falls back locally. Close the store with its owner lifecycle.

See [ADR0004](docs/adrs/adr-0004-actor-model-selection-and-durable-monthly-budget.md).

`createActorTextDispatcher` from the Node entry composes the released
`@plasius/ai` client (optional peer 1.5.1+) with this ledger. It caches bounded
account availability, freezes messages, selects/counts/requotes the same model,
rechecks host admission and reserves before generation. Every stage shares the
original deadline/abort signal; even a stalled injected provider cannot authorize
a late new dispatch. Failed attempted calls retain their reserve; valid late
usage may reconcile charges but cannot deliver expired text. Request IDs identify
model invocations, while immutable occurrence IDs/times identify user turns, so
a rewrite does not count the same interaction twice. Structurally valid usage
that demonstrates a priced overrun fences further admission, even when its
input/output counts also violate the request contract. Authenticated views, output
moderation and final world authority remain the application's responsibility.
Root routing needs no OpenAI peer.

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
