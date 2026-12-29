import { describe, expect, it } from "vitest";
import { createMonthlyAllowanceLedger, type BudgetRecordStore } from "../src/budget-allowances.js";

const DEC = Date.UTC(2026, 11, 31, 23, 59), JAN = Date.UTC(2027, 0, 1);
const limits = [{ owner: "player-a", limitNanoUsd: 25 }, { owner: "player-b", limitNanoUsd: 25 }, { owner: "player-c", limitNanoUsd: 25 }, { owner: "player-d", limitNanoUsd: 25 }];
const balances = limits.map(({ owner }) => ({ owner, spentNanoUsd: 0 }));
const context = () => ({ signal: new AbortController().signal, timeoutMs: 1000 });
function fixture() {
  let now = DEC, value: unknown = null, revision = 0;
  const store: BudgetRecordStore = {
    async read() { return value === null ? null : { revision: String(revision), value: structuredClone(value) }; },
    async compareExchange(input) {
      if (input.expectedRevision !== (value === null ? null : String(revision))) return { status: "conflict" };
      value = structuredClone(input.value); revision++; return { status: "written" };
    },
  };
  const ledger = (ownerLimits = limits) => createMonthlyAllowanceLedger({ scope: "neutral", limitNanoUsd: 100, ownerLimits, store, nowUtcMs: () => now });
  return { ledger, store, time: (time: number) => { now = time; } };
}
const grant = (owner: string, id: string, amountNanoUsd = 25, expiresAtUtcMs = DEC + 1000) => ({ ...context(), owner, id, generation: "boot", amountNanoUsd, expiresAtUtcMs });

describe("atomic owner quotas", () => {
  it("requires explicit complete, consistent opening attribution", async () => {
    const l = fixture().ledger();
    for (const openingOwnerSpend of [undefined, [], balances.slice(1), [...balances, balances[0]], [{ owner: "foreign", spentNanoUsd: 0 }], balances.map(b => ({ ...b, spentNanoUsd: -1 })), balances.map(b => ({ ...b, spentNanoUsd: 1 }))]) {
      expect(await l.openMonth({ ...context(), openingSpendNanoUsd: 0, openingOwnerSpend })).toMatchObject({ status: "denied", reason: "invalid-input" });
    }
    expect(await l.openMonth({ ...context(), openingSpendNanoUsd: 20, openingOwnerSpend: balances.map(b => ({ ...b, spentNanoUsd: b.owner === "player-a" ? 10 : 0 })) })).toMatchObject({ status: "ready", remainingNanoUsd: 80 });
    expect(await l.snapshotOwner({ ...context(), owner: "player-a" })).toMatchObject({ owner: { owner: "player-a", accountedNanoUsd: 10, remainingNanoUsd: 15 } });
    expect(await l.snapshotOwner({ ...context(), owner: "foreign" })).toMatchObject({ status: "denied" });
  });
  it("prevents one player borrowing another's quota across competing replicas", async () => {
    const f = fixture(), a = f.ledger(), b = f.ledger();
    await a.openMonth({ ...context(), openingSpendNanoUsd: 0, openingOwnerSpend: balances });
    const results = await Promise.all([a.grant(grant("player-a", "a1", 20)), b.grant(grant("player-a", "a2", 20)), a.grant(grant("player-b", "b1", 25)), b.grant(grant("player-c", "c1", 25))]);
    expect(results.filter(r => r.status === "granted")).toHaveLength(3);
    expect(await b.grant(grant("player-a", "a3", 6))).toMatchObject({ status: "denied", reason: "owner-budget" });
    expect(await a.grant(grant("unknown", "unknown", 1))).toMatchObject({ status: "denied", reason: "owner" });
    expect(await b.grant(grant("player-d", "d1", 25))).toMatchObject({ status: "granted" });
    expect(await a.snapshotOwner({ ...context(), owner: "player-d" })).toMatchObject({ remainingNanoUsd: 5, owner: { remainingNanoUsd: 0, state: "reserved", warningPercent: 0 } });
  });
  it("honours the global ceiling even when owner funds remain", async () => {
    const l = fixture().ledger(); await l.openMonth({ ...context(), openingSpendNanoUsd: 90, openingOwnerSpend: balances });
    expect(await l.grant(grant("player-a", "a", 11))).toMatchObject({ status: "denied", reason: "budget" });
    expect(await l.grant(grant("player-b", "b", 10))).toMatchObject({ status: "granted" });
  });
  it("retains attribution through reports, restart, rollover and rejects changed policies", async () => {
    const f = fixture(), l = f.ledger(); await l.openMonth({ ...context(), openingSpendNanoUsd: 0, openingOwnerSpend: balances });
    await l.grant(grant("player-a", "a"));
    expect(await f.ledger().snapshotOwner({ ...context(), owner: "player-a" })).toMatchObject({ owner: { outstandingNanoUsd: 25, remainingNanoUsd: 0 } });
    const report = { ...context(), id: "a", owner: "player-a", generation: "boot", month: "2026-12", sequence: 1, spentNanoUsd: 20, returnedNanoUsd: 0 };
    await l.report(report);
    expect(await l.snapshotOwner({ ...context(), owner: "player-a" })).toMatchObject({ owner: { accountedNanoUsd: 20, outstandingNanoUsd: 5, warningPercent: 80 } });
    expect(await f.ledger([{ owner: "player-a", limitNanoUsd: 10 }]).grant(grant("player-a", "changed", 1))).toMatchObject({ status: "unavailable" });
    f.time(JAN); await l.openMonth({ ...context(), openingSpendNanoUsd: 0, openingOwnerSpend: balances });
    expect(await l.snapshotOwner({ ...context(), owner: "player-a" })).toMatchObject({ owner: { accountedNanoUsd: 0, outstandingNanoUsd: 5, remainingNanoUsd: 20 } });
    await l.report({ ...report, sequence: 2, spentNanoUsd: 20, returnedNanoUsd: 5 });
    expect(await l.snapshotOwner({ ...context(), owner: "player-a" })).toMatchObject({ owner: { remainingNanoUsd: 25 } });
  });
  it("rejects malformed, duplicate or excessive owner policy and protects its copy", async () => {
    const f = fixture();
    for (const policy of [[], [...limits, limits[0]], [{ owner: "bad owner", limitNanoUsd: 25 }], [{ owner: "valid", limitNanoUsd: 0 }], Array.from({ length: 129 }, (_, i) => ({ owner: `owner-${i}`, limitNanoUsd: 1 }))]) {
      expect(() => f.ledger(policy)).toThrow();
    }
    const policy = structuredClone(limits), l = f.ledger(policy); policy[0].limitNanoUsd = 100;
    await l.openMonth({ ...context(), openingSpendNanoUsd: 0, openingOwnerSpend: balances });
    expect(await l.grant(grant("player-a", "large", 26))).toMatchObject({ status: "denied", reason: "owner-budget" });
    expect(await l.openMonth({ ...context(), openingSpendNanoUsd: 0, openingOwnerSpend: balances.map(b => ({ ...b, spentNanoUsd: 1 })) })).toMatchObject({ status: "denied" });
  });
  it("blocks a stale unconfigured replica and rejects tampered stored owner baselines", async () => {
    const f = fixture(), l = f.ledger();
    await l.openMonth({ ...context(), openingSpendNanoUsd: 10, openingOwnerSpend: balances });
    const old = createMonthlyAllowanceLedger({ scope: "neutral", limitNanoUsd: 100, store: f.store, nowUtcMs: () => DEC });
    expect(await old.grant(grant("player-a", "old", 1))).toMatchObject({ status: "unavailable" });
    expect(await l.openMonth({ ...context(), openingSpendNanoUsd: 10, openingOwnerSpend: [...balances].reverse() })).toMatchObject({ status: "ready" });
    expect(await l.openMonth({ ...context(), openingSpendNanoUsd: 10, openingOwnerSpend: balances.map(v => ({ ...v, spentNanoUsd: 1 })) })).toMatchObject({ status: "denied", reason: "conflict" });
    const stored = await f.store.read({ scope: "neutral", signal: context().signal });
    const corrupt = structuredClone(stored!.value) as { owners: { openingSpendNanoUsd: number }[] };
    corrupt.owners[0].openingSpendNanoUsd = 20;
    await f.store.compareExchange({ scope: "neutral", expectedRevision: stored!.revision, value: corrupt, signal: context().signal });
    expect(await l.snapshotOwner({ ...context(), owner: "player-a" })).toMatchObject({ status: "unavailable" });
  });
});
