# ADR 0005: Site-owned model policy and secret-free shared mechanisms

Status: accepted for the unreleased actor API; amends ADR0004's policy boundary.

## Decision

The application owns every actual model/voice choice, usage decision, actor
classification/promotion rule, reviewed catalogue/pricing, monetary allowance,
credential provider and rollout authority. These are site specialities. Public
packages supply reusable mechanisms, receive explicit runtime configuration and
must contain no application defaults, real account IDs or credentials.

Retain an optional lowest-qualified-quote utility over explicit requirements.
Quality is a host-defined positive integer ordinal with no fixed tier scale or
semantic confidence. The bounded text engine requires the host's model-choice
callback; no default selection or silent substitution is allowed. Revalidate the
chosen model's current availability, capability, freshness, token bounds and
budget before count/requote/reserve/dispatch. Pass the selector a detached
snapshot so it cannot mutate the engine's internal reviewed metadata.

The host decides when an interaction qualifies and records it explicitly via
ledger primitives. The dispatcher does not infer behaviour from counts, classify
turns or promote actors. Identity, knowledge, memory, gameplay admission,
confidence and latency requirements remain the host's responsibility.

Generic integer accounting, durable idempotent reservations, original-occurrence
integrity, month rollover, cancellation and contention-safe overrun fences remain
shared. Preserve all existing spend/deadline correctness checks. No secret/env
loading, private catalogue, account-specific rates or fixed monetary ceiling is
added to the package. Credentials are injected transiently into the separate
server-only transport and are excluded from outputs, diagnostics and artifacts.

## Qualification

First-failing requirements tests cover explicit arbitrary host quality bands,
missing requirements/callbacks, a qualified non-cheapest host choice, unavailable
or unaffordable selected models, detached choice input, zero implicit observation
writes, and all existing concurrency/overrun/deadline/packaging guarantees.
Application policy cases move to the private site fixture and remain tested.
Only synthetic account/model/credential examples may be committed. Check source,
relevant public history/text/logs and actual publish archives without printing
secret values; retain sanitized evidence locally. Do not claim an internet-wide
scan from these bounded checks. Existing released legacy routing is unchanged.
