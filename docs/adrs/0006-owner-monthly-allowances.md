# Owner quotas within the monthly allowance ledger

Task83, site Story2738 / Feature2637. Inherits the host's remotely controlled
`hearthward.family-playtest.enabled` and capabilities; this generic package
does not evaluate identity or enable a product.

Keep optional owner limits and their explicit opening balances in the same
durable record as the shared ceiling. Grant admission checks both projections
before the existing atomic compare/exchange. The owner is a server-derived
billable principal; generation identifies the dispensing process lifetime.
Never accept either identity or opening balances from an untrusted client.

Configure at most 128 distinct owners. Opening balances must include every
configured owner, total no greater than the shared opening spend. Unattributed
opening spend still reduces the shared balance. Persist the quota policy and
reject a differently configured replica: changing limits must not silently
discard historic usage or give an old replica permission to exceed a new cap.
Until a separately designed migration exists, policy changes fail closed.

Project only a requested owner's counters, alongside the shared projection.
Spend and unresolved grants count against both limits. Expiry does not return
unknown charges. Opening a new UTC month requires explicit new balances and
carries unresolved old grants, including their owner attribution. Existing
callers without quotas retain their original storage and API behavior.

Tests precede implementation: competing replicas, independent owner exhaustion,
explicit baseline validation, unknown owners, malformed policy, incompatible
replicas, restart and old-month liability. Funded call dispatch remains entirely
synchronous; this change adds no inference-path storage or provider calls.
