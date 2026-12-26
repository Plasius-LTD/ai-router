# ADR 0004: Actor model selection and durable monthly budget

Status: accepted for ai-router#75, site Story2672 / Feature2606.
Stored actor-services flag remains disabled. Router availability alone never
activates actor services or hosted Hearthward access.

## Decision

Add a pure deterministic actor-interaction selector. Host-owned importance
(System, key figure, ordinary), interaction complexity and recent qualifying
interaction counts determine a configurable required model quality band. Choose
the least costly suitable model meeting that band, capability/context/output
limits and the remaining budget. Intersect reviewed, unexpired capability/price
metadata with actual account availability. Unknown pricing or capabilities fail
closed; do not infer them from a model name or model output. Quality bands are
authored routing policy, never calibrated semantic confidence.

Text dialogue and supported speech rendering are separate capabilities. Ambient
callouts and action admission do not use or promote this cloud route. Model
selection changes neither actor identity nor knowledge/memory/consent. The host
keeps the >=0.90 calibrated-confidence, original complete 250 ms action-admission
deadline and exact-clear/zero-wrong gates unchanged. Cloud dialogue has its own
bounded asynchronous allowance and cannot extend action admission.

All suitable account-available models may participate once their reviewed
metadata is present; there is no one-model or player-selected paid-tier shortcut.
Hard budget admission is separate from the legacy router's estimates, fallback
and escalation defaults. Those defaults cannot relax this ceiling.

## Exact accounting and host persistence

Use safe integer nano-USD, with upward-rounded verified unit rates. The user set
a $100 calendar-month ceiling. Before generation, count the exact frozen text
request using the selected model and reserve input plus maximum output at the
reviewed conservative rates. Speech reserves its bounded worst-case input and
output cost. Never count a model-tier score as confidence evidence.

A domain-specific Node SQLite adapter is exported only through `./node`; pure
routing remains portable. Existing public packages have no local durable AI
budget store. Reuse Node's transactional SQLite engine rather than implement
generic locking, money storage or a private game copy. Hosted implementations
may supply the same port using their approved existing storage boundaries.
Preserve `node:` protocol imports in both builds: Node's SQLite builtin has no
bare `sqlite` import. Actual ESM/CJS interoperation tests evaluate the build
configuration under native coverage and preserve portable root imports.

Reserve and settle atomically by project/request identity and exact fingerprint.
Duplicate delivery cannot authorize another dispatch; distinct deliberate calls
use distinct identities. A not-started result can release its reservation. Any
attempted/uncertain failure retains the full amount, including after restart.
Do not age out an ambiguous reservation or clear it at month rollover.

Monthly availability subtracts settled charges for the current admission or
settlement month plus ALL unresolved reservations, including earlier months.
A result completing across a month boundary is conservatively charged against
both affected months; this prevents rollover from freeing in-flight capacity.
Actual settlement cannot exceed its reserved maximum; mismatches fail closed
and require reconciliation. A recognized overrun is persisted before SQL writer
acquisition: the immutable committed reservation is readable under WAL, and a
private ledger-wide `.overrun` marker is created independently with exclusive
no-follow open, file fsync and parent-directory fsync. Existing connections and
restarted owners reject all projects sharing the ledger while any marker exists.
No custom lock, busy wait or SQL retry is introduced. Contention cannot discard
the safety evidence. Failed marker persistence blocks the current owner and
requires storage/billing review; no automatic reset or invented settlement.
Preserve the marker alongside its database through backup/restore. Local managed-host accounting cannot observe spend
from unrelated clients or establish provider free-credit balance/invoice timing.

The adapter uses immediate SQLite transactions, FULL synchronous durability and
zero busy wait: contention denies new work rather than blocking an event loop or
retrying. Private files contain opaque request fingerprints and bounded host
interaction observations, never credentials, raw prompts, dialogue or audio.
Observation history is bounded/configurable and cannot delete budget fences.
The host observes authenticated qualifying interactions, never client-supplied
importance/counts, and supplies real UTC independently of MCC world time.
Original occurrence UTC is immutable and separate from delivery time. Reject
future/expired deliveries and changed retained timestamps; retries cannot become
fresh after cleanup. Shape alone does not authenticate the original timestamp.

The Node text dispatcher composes the released AI client and ledger publicly,
instead of putting a reusable count/requote/reserve/dispatch pipeline in a game.
Cache bounded account availability and detach/freeze messages. Recheck host
admission, retain one original deadline across all stages and forbid late new
dispatch even if a provider ignores cancellation. Late verified usage may settle
accepted work without delivering expired dialogue. No provider error or model
reply establishes authority or frees an ambiguous charge.

## Qualification

Tests first: model suitability, importance/complexity/frequency, unknown/expired
metadata, no confidence or action-route substitution, exact cost/overflow and
strict budget bounds. Actual SQLite tests cover concurrent reservation winners,
redelivery/fingerprint conflicts, restart, cancellation ambiguity, month rollover,
old-month settlement, bounded observations and file privacy. These are protocol
and storage observations, not provider billing, model quality or latency proof.
Publish only after reviewed PR, exact-main CI and approved package CD, before
thin Hearthward fixture consumption. No production activation is introduced.
