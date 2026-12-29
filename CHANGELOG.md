# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

- **Added**
  - (placeholder)

- **Changed**
  - (placeholder)

- **Fixed**
  - (placeholder)

- **Security**
  - (placeholder)

## [0.4.0] - 2026-12-29

- **Added**
  - Optional per-owner monthly limits and explicit attributed opening balances,
    checked atomically with the shared ceiling, plus isolated owner projections.

- **Changed**
  - (placeholder)

- **Fixed**
  - (placeholder)

- **Security**
  - (placeholder)

## [0.3.0] - 2026-12-29

- **Added**
  - Optional portable `allowances` entry for background-funded atomic monthly
    budgets, synchronous inference admission and cumulative usage reports.
    Retain uncertain liabilities across crashes and UTC-month rollover; project
    confirmed-spend warnings separately from temporary reservations.

- **Changed**
  - (placeholder)

- **Fixed**
  - Bound independent-process SQLite WAL/schema startup contention to one second
    before readiness; preserve immediate lock denial for ready-store operations.

- **Security**
  - (placeholder)

## [0.2.0] - 2026-12-26

- **Added**
  - Generic host-directed model quotation and bounded text dispatch. Require
    explicit host quality requirements and a model-choice callback; preserve
    availability, price, context, exact-count and budget validation of that choice.
  - Durable Node SQLite reservations, scoped observations, conservative monthly
    accounting and synced safety fences that survive contention and restart.
- **Changed**
  - Keep application model/voice choices, promotion rules, interaction usage,
    price catalogue, monetary allowance and credentials exclusively in the host.
    The unreleased actor API has no site-specific defaults or implicit observations.
- **Fixed**
  - Retain original observation times through cleanup/redelivery and fence
    safely priced usage overruns even during a competing SQLite write transaction.
- **Security**
  - Use released `@plasius/glob` for native coverage without weakening gates.
    Public runtime configuration is injected; private env/ledger data is not
    included in source or publish artifacts.

## [0.1.17] - 2026-12-13

- Refresh npm dependency lockfile to current supported stable versions (weekly maintenance, 2026-12-13). Refresh published Plasius package baselines after upstream releases.

- **Added**
  - (placeholder)

- **Changed**
  - (placeholder)

- **Fixed**
  - Route structurally valid reported cost overruns through durable blocking
    settlement before rejecting mismatched input/output usage. Persist an independent
    synced safety marker so SQLite writer contention cannot lose that fence.

- **Security**
  - (placeholder)

## [0.1.16] - 2026-12-06

- Refresh npm dependency lockfile to current supported stable versions (weekly maintenance, 2026-12-06). Refresh published Plasius package baselines after upstream releases.

- **Added**
  - (placeholder)

- **Changed**
  - (placeholder)

- **Fixed**
  - Route structurally valid reported cost overruns through durable blocking
    settlement before rejecting mismatched input/output usage. Persist an independent
    synced safety marker so SQLite writer contention cannot lose that fence.

- **Security**
  - (placeholder)

## [0.1.15] - 2026-11-22

- Consume the verified upstream security releases from the weekly dependency rollout; retain existing runtime contracts.

- **Added**
  - (placeholder)

- **Changed**
  - (placeholder)

- **Fixed**
  - Route structurally valid reported cost overruns through durable blocking
    settlement before rejecting mismatched input/output usage. Persist an independent
    synced safety marker so SQLite writer contention cannot lose that fence.

- **Security**
  - (placeholder)

## [0.1.14] - 2026-11-22

- Refresh supported npm dependency and security tooling baselines; preserve runtime API contracts (weekly maintenance, 2026-11-22).

- **Added**
  - (placeholder)

- **Changed**
  - (placeholder)

- **Fixed**
  - Route structurally valid reported cost overruns through durable blocking
    settlement before rejecting mismatched input/output usage. Persist an independent
    synced safety marker so SQLite writer contention cannot lose that fence.

- **Security**
  - (placeholder)

## [0.1.13] - 2026-10-18

- Refresh npm dependency lockfile to current supported stable versions (weekly maintenance, 2026-10-18). Refresh published Plasius package baselines after upstream releases.

- **Added**
  - (placeholder)

- **Changed**
  - (placeholder)

- **Fixed**
  - Route structurally valid reported cost overruns through durable blocking
    settlement before rejecting mismatched input/output usage. Persist an independent
    synced safety marker so SQLite writer contention cannot lose that fence.

- **Security**
  - (placeholder)

## [0.1.12] - 2026-10-11

- Refresh npm dependency lockfile to current supported stable versions (weekly maintenance, 2026-10-11). Refresh published Plasius package baselines after upstream releases.

- **Added**
  - (placeholder)

- **Changed**
  - (placeholder)

- **Fixed**
  - Route structurally valid reported cost overruns through durable blocking
    settlement before rejecting mismatched input/output usage. Persist an independent
    synced safety marker so SQLite writer contention cannot lose that fence.

- **Security**
  - (placeholder)

## [0.1.11] - 2026-10-04

- Refresh npm dependency lockfile to current supported stable versions (weekly maintenance, 2026-10-04). Refresh published Plasius package baselines after upstream releases.

- **Added**
  - (placeholder)

- **Changed**
  - (placeholder)

- **Fixed**
  - Route structurally valid reported cost overruns through durable blocking
    settlement before rejecting mismatched input/output usage. Persist an independent
    synced safety marker so SQLite writer contention cannot lose that fence.

- **Security**
  - (placeholder)

## [0.1.10] - 2026-09-28

- Refresh npm dependency lockfile to current supported stable versions (weekly maintenance, 2026-09-28). Refresh published Plasius package baselines after upstream releases.

- **Added**
  - (placeholder)

- **Changed**
  - (placeholder)

- **Fixed**
  - Restored exact branch and main validation on explicit GitHub-hosted runners with package-manager caching disabled and public-package integrity enforced.
  - (placeholder)

- **Security**
  - (placeholder)

## [0.1.9] - 2026-08-31

- **Added**
  - (placeholder)

- **Changed**
  - (placeholder)

- **Fixed**
  - Route structurally valid reported cost overruns through durable blocking
    settlement before rejecting mismatched input/output usage. Persist an independent
    synced safety marker so SQLite writer contention cannot lose that fence.

- **Security**
  - (placeholder)

## [0.1.8] - 2026-08-30

- **Added**
  - (placeholder)

- **Changed**
  - Restored exact-main npm publication on a GitHub-hosted runner through
    short-lived OIDC, with an enforced Node/npm runtime and no long-lived
    write-token fallback.
  - Moved public package CI to GitHub-hosted capacity so internal and external
    branches cannot queue on or execute against company-managed runners.
  - (placeholder)

- **Fixed**
  - Route structurally valid reported cost overruns through durable blocking
    settlement before rejecting mismatched input/output usage. Persist an independent
    synced safety marker so SQLite writer contention cannot lose that fence.

- **Security**
  - Pinned patched transitive npm dependencies to clear the current audit baseline.
  - (placeholder)

## [0.1.7] - 2026-07-12

- **Added**
  - (placeholder)

- **Changed**
  - Refreshed the lockfile to consume `@plasius/ai-config@0.1.8`, `@plasius/ai-providers@0.1.9`, and the latest stable compatible ESLint and Vitest releases.

- **Fixed**
  - Route structurally valid reported cost overruns through durable blocking
    settlement before rejecting mismatched input/output usage. Persist an independent
    synced safety marker so SQLite writer contention cannot lose that fence.

- **Security**
  - (placeholder)

## [0.1.6] - 2026-06-28

- **Added**
  - (placeholder)

- **Changed**
  - Refreshed `@plasius/ai-providers` to `^0.1.8`, refreshed `@plasius/ai-config` to `^0.1.7`, and updated development dependency baselines to `@types/node@26.0.1`, `@typescript-eslint/*@8.62.0`, `eslint@10.6.0`, `globals@17.7.0`, and `vitest@4.1.9`.

- **Fixed**
  - Route structurally valid reported cost overruns through durable blocking
    settlement before rejecting mismatched input/output usage. Persist an independent
    synced safety marker so SQLite writer contention cannot lose that fence.

- **Security**
  - (placeholder)

## [0.1.5] - 2026-06-22

- **Added**
  - (placeholder)

- **Changed**
  - (placeholder)

- **Fixed**
  - Route structurally valid reported cost overruns through durable blocking
    settlement before rejecting mismatched input/output usage. Persist an independent
    synced safety marker so SQLite writer contention cannot lose that fence.

- **Security**
  - (placeholder)

## [0.1.4] - 2026-06-22

- **Added**
  - (placeholder)

- **Changed**
  - (placeholder)

- **Fixed**
  - Route structurally valid reported cost overruns through durable blocking
    settlement before rejecting mismatched input/output usage. Persist an independent
    synced safety marker so SQLite writer contention cannot lose that fence.

- **Security**
  - (placeholder)

## [0.1.3] - 2026-05-20

- **Added**
  - Added `selectAiProviderRoute` with multi-phase policy selection for primary, escalation, and fallback routing.
  - Added routing policy contracts for confidence, budget, allow/deny lists, and decision telemetry.

- **Changed**
  - Updated package feature flag contract to `ai.cost-aware-routing.enabled`.
  - Added dependency on `@plasius/ai-providers` and routing policy tests.

- **Fixed**
  - Release automation now prepares version/changelog updates on a release PR before publishing from protected `main`.
  - Budgeted routing now treats missing provider cost estimates as over budget instead of selectable.

- **Security**
  - (placeholder)

## [0.1.2] - 2026-05-13

- **Added**
  - (placeholder)

- **Changed**
  - Refreshed dependencies to the latest stable published versions.
  - (placeholder)

- **Fixed**
  - Route structurally valid reported cost overruns through durable blocking
    settlement before rejecting mismatched input/output usage. Persist an independent
    synced safety marker so SQLite writer contention cannot lose that fence.

- **Security**
  - (placeholder)

## [0.1.1] - 2026-05-13

- Added initial public package scaffold with governance, legal, docs, build, test, and pack-check baselines.


[0.1.1]: https://github.com/Plasius-LTD/ai-router/releases/tag/v0.1.1
[0.1.2]: https://github.com/Plasius-LTD/ai-router/releases/tag/v0.1.2
[0.1.3]: https://github.com/Plasius-LTD/ai-router/releases/tag/v0.1.3
[0.1.4]: https://github.com/Plasius-LTD/ai-router/releases/tag/v0.1.4
[0.1.5]: https://github.com/Plasius-LTD/ai-router/releases/tag/v0.1.5
[0.1.6]: https://github.com/Plasius-LTD/ai-router/releases/tag/v0.1.6
[0.1.7]: https://github.com/Plasius-LTD/ai-router/releases/tag/v0.1.7
[0.1.8]: https://github.com/Plasius-LTD/ai-router/releases/tag/v0.1.8
[0.1.9]: https://github.com/Plasius-LTD/ai-router/releases/tag/v0.1.9
[0.1.10]: https://github.com/Plasius-LTD/ai-router/releases/tag/v0.1.10
[0.1.11]: https://github.com/Plasius-LTD/ai-router/releases/tag/v0.1.11
[0.1.12]: https://github.com/Plasius-LTD/ai-router/releases/tag/v0.1.12
[0.1.13]: https://github.com/Plasius-LTD/ai-router/releases/tag/v0.1.13
[0.1.14]: https://github.com/Plasius-LTD/ai-router/releases/tag/v0.1.14
[0.1.15]: https://github.com/Plasius-LTD/ai-router/releases/tag/v0.1.15
[0.1.16]: https://github.com/Plasius-LTD/ai-router/releases/tag/v0.1.16
[0.1.17]: https://github.com/Plasius-LTD/ai-router/releases/tag/v0.1.17
[0.2.0]: https://github.com/Plasius-LTD/ai-router/releases/tag/v0.2.0
[0.3.0]: https://github.com/Plasius-LTD/ai-router/releases/tag/v0.3.0
[0.4.0]: https://github.com/Plasius-LTD/ai-router/releases/tag/v0.4.0
