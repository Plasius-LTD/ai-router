import { describe, expect, it } from "vitest";
import {
  createMonthlyAllowanceLedger,
  createFundedAllowance,
  type BudgetRecordStore,
} from "../src/budget-allowances.js";

const DEC = Date.UTC(2026, 11, 31, 23, 59, 0);
const JAN = Date.UTC(2027, 0, 1);
function fixture(limit = 100, options: { rows?: number } = {}) {
  let now = DEC, value: unknown = null, revision = 0, calls = 0;
  const store: BudgetRecordStore = {
    async read() { calls++; return value === null ? null : { revision: String(revision), value: structuredClone(value) }; },
    async compareExchange(input) {
      calls++;
      if (input.expectedRevision !== (value === null ? null : String(revision))) return { status: "conflict" };
      value = structuredClone(input.value); revision++;
      return { status: "written" };
    },
  };
  const ledger = () => createMonthlyAllowanceLedger({ scope: "neutral-project", limitNanoUsd: limit, maximumRecords: options.rows ?? 64, store, nowUtcMs: () => now });
  return { store, ledger, time: (t: number) => { now = t; }, now: () => now, calls: () => calls, raw: () => structuredClone(value), corrupt: (v: unknown) => { value = v; } };
}
const context = () => ({ signal: new AbortController().signal, timeoutMs: 1000 });
const request = (id = "grant-a", amountNanoUsd = 40, expiresAtUtcMs = DEC + 50000) => ({ id, owner: "worker-a", generation: "boot-a", amountNanoUsd, expiresAtUtcMs, ...context() });

describe("background shared monthly allowances", () => {
  it("fences an old report after a completed grant ID is reused in a new month", async () => {
    const f = fixture(), l = f.ledger(); await l.openMonth({ openingSpendNanoUsd: 0, ...context() });
    const first = await l.grant(request("same-id", 40)); if (first.status !== "granted") throw Error("grant");
    const local = createFundedAllowance({ grant: first.grant, nowUtcMs: f.now });
    const old = { ...local.close(), month: "2026-12" }; await l.report({ ...old, ...context() });
    f.time(JAN); await l.openMonth({ openingSpendNanoUsd: 0, ...context() });
    expect(await l.grant(request("same-id", 40, JAN + 1000))).toMatchObject({ status: "granted" });
    expect(await l.report({ ...old, ...context() })).toMatchObject({ status: "denied" });
    expect(await l.snapshot(context())).toMatchObject({ outstandingNanoUsd: 40, remainingNanoUsd: 60 });
  });

  it("does not double count provider reconciliation received before a worker report", async () => {
    const f = fixture(), l = f.ledger(); await l.openMonth({ openingSpendNanoUsd: 0, ...context() }); await l.grant(request());
    await l.reconcile({ confirmedSpendNanoUsd: 40, ...context() });
    await l.report({ id: "grant-a", owner: "worker-a", generation: "boot-a", month: "2026-12", sequence: 1, spentNanoUsd: 40, returnedNanoUsd: 0, ...context() });
    expect(await l.snapshot(context())).toMatchObject({ accountedNanoUsd: 40, outstandingNanoUsd: 0, remainingNanoUsd: 60 });
    expect(await l.reconcile({ confirmedSpendNanoUsd: 40, ...context() })).toMatchObject({ accountedNanoUsd: 40 });
  });
  it("requires a reconciled opening balance and shares the final funds atomically", async () => {
    const f = fixture(), a = f.ledger(), b = f.ledger();
    expect(await a.grant(request())).toMatchObject({ status: "denied", reason: "uninitialized" });
    expect(await a.openMonth({ openingSpendNanoUsd: 20, ...context() })).toMatchObject({ status: "ready", remainingNanoUsd: 80 });
    const results = await Promise.all([a.grant(request("a", 30)), b.grant(request("b", 30)), a.grant(request("c", 30)), b.grant(request("d", 30))]);
    expect(results.filter(r => r.status === "granted")).toHaveLength(2);
    expect(await b.snapshot(context())).toMatchObject({ status: "ready", accountedNanoUsd: 20, outstandingNanoUsd: 60, remainingNanoUsd: 20 });
  });

  it("replays a grant exactly once and rejects reuse with different authority or cost", async () => {
    const f = fixture(), l = f.ledger(); await l.openMonth({ openingSpendNanoUsd: 0, ...context() });
    expect(await l.grant(request())).toMatchObject({ status: "granted" });
    expect(await l.grant(request())).toMatchObject({ status: "duplicate" });
    for (const change of [{ amountNanoUsd: 41 }, { owner: "another" }, { generation: "another" }, { expiresAtUtcMs: DEC + 40000 }]) {
      expect(await l.grant({ ...request(), ...change })).toMatchObject({ status: "denied", reason: "conflict" });
    }
    expect(await l.snapshot(context())).toMatchObject({ outstandingNanoUsd: 40 });
  });

  it("settles cumulative reports and returns only known-unused funds", async () => {
    const f = fixture(), l = f.ledger(); await l.openMonth({ openingSpendNanoUsd: 0, ...context() });
    const result = await l.grant(request()); if (result.status !== "granted") throw Error("grant");
    const local = createFundedAllowance({ grant: result.grant, nowUtcMs: f.now });
    expect(await l.report({ ...local.report(), ...context() })).toMatchObject({ status: "duplicate" });
    const before = f.calls();
    expect(local.reserve({ id: "call-a", maximumCostNanoUsd: 30 })).toMatchObject({ status: "reserved" });
    expect(local.markDispatched("call-a")).toBe(true);
    expect(local.settle({ id: "call-a", dispatch: "attempted", accountedCostNanoUsd: 10 })).toMatchObject({ status: "settled" });
    expect(local.reserve({ id: "call-b", maximumCostNanoUsd: 20 })).toMatchObject({ status: "reserved" });
    expect(local.markDispatched("call-b")).toBe(true);
    expect(local.settle({ id: "call-b", dispatch: "attempted" })).toMatchObject({ status: "retained" });
    expect(local.close()).toMatchObject({ spentNanoUsd: 10, returnedNanoUsd: 10 });
    expect(f.calls()).toBe(before);
    const report = local.report();
    expect(await l.report({ ...report, ...context() })).toMatchObject({ status: "recorded" });
    expect(await l.report({ ...report, ...context() })).toMatchObject({ status: "duplicate" });
    expect(await l.snapshot(context())).toMatchObject({ accountedNanoUsd: 10, outstandingNanoUsd: 20, remainingNanoUsd: 70 });
    expect(local.reserve({ id: "late", maximumCostNanoUsd: 1 })).toMatchObject({ status: "denied" });
  });

  it("retains crashed/expired old-month allowances across restart and rollover", async () => {
    const f = fixture(), l = f.ledger(); await l.openMonth({ openingSpendNanoUsd: 80, ...context() });
    expect(await l.grant(request("old", 20))).toMatchObject({ status: "granted" });
    f.time(JAN);
    expect(await f.ledger().grant(request("new", 1, JAN + 1000))).toMatchObject({ status: "denied", reason: "uninitialized" });
    expect(await f.ledger().openMonth({ openingSpendNanoUsd: 0, ...context() })).toMatchObject({ outstandingNanoUsd: 20, remainingNanoUsd: 80 });
    expect(await l.report({ id: "old", owner: "worker-a", generation: "boot-a", month: "2026-12", sequence: 1, spentNanoUsd: 15, returnedNanoUsd: 5, ...context() })).toMatchObject({ status: "recorded" });
    expect(await l.snapshot(context())).toMatchObject({ accountedNanoUsd: 0, outstandingNanoUsd: 0, remainingNanoUsd: 100 });
  });

  it("projects confirmed warnings and distinguishes reserved from spent", async () => {
    for (const [spend, warningPercent] of [[0, 0], [79, 0], [80, 80], [89, 80], [90, 90], [94, 90], [95, 95], [100, 100], [101, 100]]) {
      const f = fixture(), l = f.ledger();
      expect(await l.openMonth({ openingSpendNanoUsd: spend!, ...context() })).toMatchObject({ warningPercent, month: "2026-12", resetsAtUtcMs: JAN, state: spend! >= 100 ? "exhausted" : "available" });
    }
    const f = fixture(), l = f.ledger(); await l.openMonth({ openingSpendNanoUsd: 0, ...context() });
    await l.grant(request("all", 100));
    expect(await l.snapshot(context())).toMatchObject({ state: "reserved", warningPercent: 0 });
    expect(await l.reconcile({ confirmedSpendNanoUsd: 95, ...context() })).toMatchObject({ warningPercent: 95, state: "reserved" });
  });

  it("rejects invalid reports, decreasing totals, authority swaps and record overflow", async () => {
    const f = fixture(100, { rows: 1 }), l = f.ledger(); await l.openMonth({ openingSpendNanoUsd: 0, ...context() }); await l.grant(request());
    const report = { id: "grant-a", owner: "worker-a", generation: "boot-a", month: "2026-12", sequence: 2, spentNanoUsd: 10, returnedNanoUsd: 0, ...context() };
    expect(await l.report(report)).toMatchObject({ status: "recorded" });
    for (const change of [{ sequence: 1 }, { spentNanoUsd: 9, sequence: 3 }, { owner: "wrong" }, { spentNanoUsd: 41 }, { returnedNanoUsd: -1 }, { id: "missing" }]) {
      expect(await l.report({ ...report, ...change })).toMatchObject({ status: "denied" });
    }
    expect(await l.grant(request("overflow", 1))).toMatchObject({ status: "denied", reason: "capacity" });
  });

  it("fails closed on corrupt state, changed limits, storage failure and clock rollback", async () => {
    const f = fixture(), l = f.ledger(); await l.openMonth({ openingSpendNanoUsd: 0, ...context() });
    f.time(DEC - 1); expect(await l.snapshot(context())).toMatchObject({ status: "unavailable" });
    f.time(DEC); const state = f.raw() as Record<string, unknown>;
    f.corrupt({ ...state, limitNanoUsd: 99 }); expect(await l.snapshot(context())).toMatchObject({ status: "unavailable" });
    f.corrupt({ secret: "must-not-escape" }); expect(JSON.stringify(await l.snapshot(context()))).not.toContain("must-not-escape");
    const bad: BudgetRecordStore = { read: async () => { throw Error("secret"); }, compareExchange: async () => { throw Error("secret"); } };
    const broken = createMonthlyAllowanceLedger({ scope: "neutral", limitNanoUsd: 100, store: bad, nowUtcMs: () => DEC });
    expect(await broken.snapshot(context())).toEqual({ status: "unavailable", reason: "storage" });
  });

  it("bounds conflict and noncooperative storage work under one deadline", async () => {
    const f = fixture(), l = f.ledger(); await l.openMonth({ openingSpendNanoUsd: 0, ...context() });
    let attempts = 0;
    const conflicted = createMonthlyAllowanceLedger({ scope: "neutral-project", limitNanoUsd: 100, nowUtcMs: f.now, store: { read: f.store.read, compareExchange: async () => { attempts++; return { status: "conflict" }; } } });
    expect(await conflicted.grant(request())).toMatchObject({ status: "unavailable", reason: "contention" }); expect(attempts).toBe(3);
    const stalled = createMonthlyAllowanceLedger({ scope: "neutral-project", limitNanoUsd: 100, store: { read: () => new Promise(() => {}), compareExchange: f.store.compareExchange }, nowUtcMs: f.now });
    expect(await stalled.snapshot({ ...context(), timeoutMs: 5 })).toMatchObject({ status: "unavailable", reason: "deadline" });
    const c = new AbortController(); c.abort();
    expect(await l.snapshot({ signal: c.signal, timeoutMs: 1000 })).toMatchObject({ status: "unavailable", reason: "cancelled" });
  });

  it("retains uncertain committed grants and never reissues them after a lost acknowledgement", async () => {
    const f = fixture(), base = f.ledger(); await base.openMonth({ openingSpendNanoUsd: 0, ...context() });
    const uncertain = createMonthlyAllowanceLedger({ scope: "neutral-project", limitNanoUsd: 100, nowUtcMs: f.now, store: {
      read: f.store.read,
      compareExchange: async input => { await f.store.compareExchange(input); throw Error("lost-ack-private-detail"); },
    } });
    expect(await uncertain.grant(request())).toEqual({ status: "unavailable", reason: "storage" });
    expect(await base.grant(request())).toEqual({ status: "duplicate" });
    expect(await base.snapshot(context())).toMatchObject({ outstandingNanoUsd: 40, remainingNanoUsd: 60 });
  });

  it("snapshots grant inputs before asynchronous reads and preserves opaque Cosmos revisions", async () => {
    const f = fixture(), base = f.ledger(); await base.openMonth({ openingSpendNanoUsd: 0, ...context() });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const slow = createMonthlyAllowanceLedger({ scope: "neutral-project", limitNanoUsd: 100, nowUtcMs: f.now, store: {
      read: async input => { await gate; const row = await f.store.read(input); return row && { ...row, revision: '"opaque-etag"' }; },
      compareExchange: input => f.store.compareExchange({ ...input, expectedRevision: "1" }),
    } });
    const input = request(), pending = slow.grant(input); input.amountNanoUsd = 99; input.owner = "changed"; release();
    expect(await pending).toMatchObject({ status: "granted", grant: { amountNanoUsd: 40, owner: "worker-a" } });
  });

  it("bounds physical storage operations even when cancellation is ignored", async () => {
    const stalled = createMonthlyAllowanceLedger({ scope: "neutral", limitNanoUsd: 100, store: { read: () => new Promise(() => {}), compareExchange: async () => ({ status: "written" }) } });
    await Promise.all(Array.from({ length: 8 }, () => stalled.snapshot({ ...context(), timeoutMs: 5 })));
    expect(await stalled.snapshot(context())).toEqual({ status: "unavailable", reason: "capacity" });
    const f = fixture(), l = f.ledger();
    expect(await l.openMonth({ openingSpendNanoUsd: -1, ...context() })).toMatchObject({ status: "denied" });
    expect(await l.snapshot({ ...context(), timeoutMs: 0 })).toMatchObject({ status: "unavailable" });
    expect(() => createMonthlyAllowanceLedger({ scope: "bad scope", limitNanoUsd: 100, store: f.store })).toThrow("Invalid budget configuration");
    const clock = createMonthlyAllowanceLedger({ scope: "neutral", limitNanoUsd: 100, store: f.store, nowUtcMs: () => NaN });
    expect(await clock.snapshot(context())).toEqual({ status: "unavailable", reason: "clock" });
  });
});

describe("synchronous funded inference admission", () => {
  const grant = { id: "allowance", owner: "worker", generation: "boot", scope: "neutral", month: "2026-12", amountNanoUsd: 50, issuedAtUtcMs: DEC, expiresAtUtcMs: DEC + 1000 };
  it("fences duplicate dispatch, attempted cancellation and late settlement", () => {
    const local = createFundedAllowance({ grant, nowUtcMs: () => DEC });
    expect(local.reserve({ id: "a", maximumCostNanoUsd: 30 })).toMatchObject({ status: "reserved" });
    expect(local.reserve({ id: "a", maximumCostNanoUsd: 30 })).toMatchObject({ status: "duplicate" });
    expect(local.reserve({ id: "a", maximumCostNanoUsd: 31 })).toMatchObject({ status: "denied" });
    expect(local.markDispatched("a")).toBe(true); expect(local.markDispatched("a")).toBe(false);
    expect(local.settle({ id: "a", dispatch: "not-started" })).toMatchObject({ status: "denied" });
    expect(local.settle({ id: "a", dispatch: "attempted" })).toMatchObject({ status: "retained" });
    expect(local.reserve({ id: "b", maximumCostNanoUsd: 21 })).toMatchObject({ status: "denied", reason: "budget" });
    expect(local.settle({ id: "a", dispatch: "attempted", accountedCostNanoUsd: 12 })).toMatchObject({ status: "settled" });
    expect(local.settle({ id: "a", dispatch: "attempted", accountedCostNanoUsd: 12 })).toMatchObject({ status: "duplicate" });
    expect(local.close()).toMatchObject({ spentNanoUsd: 12, returnedNanoUsd: 38 });
  });
  it("returns unstarted work, rejects overrun and closes on expiry/revocation", () => {
    let now = DEC; const local = createFundedAllowance({ grant, nowUtcMs: () => now, admit: () => true });
    local.reserve({ id: "a", maximumCostNanoUsd: 40 }); expect(local.settle({ id: "a", dispatch: "not-started" })).toMatchObject({ status: "released" });
    local.reserve({ id: "b", maximumCostNanoUsd: 40 }); local.markDispatched("b");
    expect(local.settle({ id: "b", dispatch: "attempted", accountedCostNanoUsd: 41 })).toMatchObject({ status: "denied" });
    expect(local.reserve({ id: "c", maximumCostNanoUsd: 1 })).toMatchObject({ status: "denied" });
    const fresh = createFundedAllowance({ grant, nowUtcMs: () => now }); now = DEC + 1000;
    expect(fresh.reserve({ id: "a", maximumCostNanoUsd: 1 })).toMatchObject({ status: "denied" });
    const revoked = createFundedAllowance({ grant, nowUtcMs: () => DEC, admit: () => false });
    expect(revoked.reserve({ id: "a", maximumCostNanoUsd: 1 })).toMatchObject({ status: "denied" });
  });

  it("bounds calls, preserves unknown costs and treats authorization failures as denial", () => {
    const local = createFundedAllowance({ grant, nowUtcMs: () => DEC, maximumCalls: 1 });
    expect(local.reserve({ id: "bad", maximumCostNanoUsd: NaN })).toMatchObject({ status: "denied" });
    expect(local.markDispatched("missing")).toBe(false);
    expect(local.settle({ id: "missing", dispatch: "attempted", accountedCostNanoUsd: 0 })).toMatchObject({ status: "denied" });
    local.reserve({ id: "a", maximumCostNanoUsd: 20 });
    expect(local.settle({ id: "a", dispatch: "attempted", accountedCostNanoUsd: 1 })).toMatchObject({ status: "denied" });
    expect(local.reserve({ id: "b", maximumCostNanoUsd: 1 })).toMatchObject({ status: "denied", reason: "capacity" });
    local.markDispatched("a"); const report = local.close(); expect(report.returnedNanoUsd).toBe(30);
    expect(local.settle({ id: "a", dispatch: "attempted", accountedCostNanoUsd: 5 })).toMatchObject({ status: "settled" });
    expect(local.close()).toMatchObject({ spentNanoUsd: 5, returnedNanoUsd: 45 });
    const broken = createFundedAllowance({ grant, nowUtcMs: () => DEC, admit: () => { throw Error("private"); } });
    expect(broken.reserve({ id: "a", maximumCostNanoUsd: 1 })).toEqual({ status: "denied", reason: "authority" });
    expect(() => createFundedAllowance({ grant, maximumCalls: 0 })).toThrow("Invalid allowance");
    expect(() => createFundedAllowance({ grant: { ...grant, expiresAtUtcMs: JAN + 1 } })).toThrow("Invalid allowance");
  });
});
