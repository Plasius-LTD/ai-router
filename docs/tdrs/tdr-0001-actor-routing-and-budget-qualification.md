# TDR 0001: Actor routing and budget qualification

Task75. ADR0004 and ADR0005 define the generic mechanism/site policy boundary.
No application admission, confidence, latency or accuracy contract is altered.

The pure root selector accepts trusted host observations/configuration. It uses
exact safe integer nano-USD quotes, current runtime capability/pricing metadata
and actual provider availability. Explicit host requirements and a required
model-choice callback supply policy. A quality ordinal never establishes
confidence or permission. An initial input bound can rank candidates; generation requires an
exact count and requote of the SAME immutable selected request.

The Node-only domain adapter reuses actual SQLite immediate transactions and
FULL durability. The public text dispatcher invokes the released AI client; no
provider transport or private game copy is added. The host supplies
real UTC. Project/request binding survives restart and duplicate delivery.
Conservative accounted charges are distinct from provider invoice evidence.
All unresolved reservations survive month rollover; late results also account
against their completion month. A known attempt cannot become not-started later.

Requirements tests cover:

- arbitrary explicit host quality requirements, missing requirements/callback,
  qualified non-cheapest choices, unavailable/unaffordable chosen models,
  detached selector input and no implicit qualifying observations;
- available but unpriced, expired, capability/context/output-incompatible and
  ambiguous models, exact budget boundaries, overflow and stable ordering;
- independent-process SQLite competition and successful child exit, atomic
  request binding, restart, retained uncertainty, settlement/redelivery conflicts,
  clock rollback, month rollover and accounting overruns, including a competing
  actual SQLite writer during completion and durable marker enforcement after
  reopen;
- scoped observation counts, bounded cleanup without reservation deletion,
  immutable occurrence times after cleanup/redelivery, owner-only files and
  closed/invalid stores;
- public text orchestration with frozen counted input, original deadline,
  no late dispatch, cached availability, admission rechecks, no duplicate model
  request and no implicit observation writes; unknown billing stays held;
- actual built ESM/CJS interoperability through public exports. Native coverage
  evaluates the changed build config; the final LCOV combines its disjoint source
  records with Vitest. Native `node:` imports must survive bundling. The root
  remains portable and does not import SQLite.

Keep every changed executable in LCOV and the existing coverage gates. The
native coverage consumer uses released `@plasius/glob` rather than a vulnerable
glob dependency; actual c8/test-exclude behavior is exercised. Validation proves
protocol/storage/packaging properties, not model quality, provider billing,
production capacity, or recognition latency. Approved package CI/CD and registry
byte verification precede local fixture consumption.
