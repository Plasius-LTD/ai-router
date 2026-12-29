/** Atomic background storage supplied by the authenticated host. Reads must be
 * strongly consistent; compareExchange must atomically fence the exact revision.
 * A timed-out write may have committed and must never be assumed rolled back. */
export interface BudgetRecordStore {
  read(input: { scope: string; signal: AbortSignal }): Promise<{ revision: string; value: unknown } | null>;
  compareExchange(input: { scope: string; expectedRevision: string | null; value: unknown; signal: AbortSignal }): Promise<{ status: "written" | "conflict" }>;
}
/** A funded envelope. Hosts keep this server-side and never accept client claims
 * as proof of funding, worker identity, prices or authorization. */
export interface BudgetAllowanceGrant {
  readonly id: string;
  readonly owner: string;
  readonly generation: string;
  readonly scope: string;
  readonly month: string;
  readonly amountNanoUsd: number;
  readonly issuedAtUtcMs: number;
  readonly expiresAtUtcMs: number;
}
/** Cumulative monotonic accounting, batched outside inference. Unknown attempted
 * calls stay reserved; returned funds must be proven unused by a closed worker. */
export interface BudgetAllowanceReport {
  readonly id: string;
  readonly owner: string;
  readonly generation: string;
  /** Immutable grant issuance month, fencing delayed reports after ID reuse. */
  readonly month: string;
  readonly sequence: number;
  readonly spentNanoUsd: number;
  readonly returnedNanoUsd: number;
}
export interface BudgetOperationContext {
  readonly signal: AbortSignal;
  readonly timeoutMs: number;
}
interface StoredGrant extends BudgetAllowanceGrant {
  sequence: number;
  spentNanoUsd: number;
  returnedNanoUsd: number;
}
interface LedgerRecord {
  version: 1;
  scope: string;
  limitNanoUsd: number;
  month: string;
  openingSpendNanoUsd: number;
  confirmedSpendNanoUsd: number;
  updatedAtUtcMs: number;
  grants: StoredGrant[];
  owners?: { owner: string; limitNanoUsd: number; openingSpendNanoUsd: number }[];
}
type Failure = { status: "unavailable" | "denied"; reason: string };
const unavailable = (reason: string): Failure => ({ status: "unavailable", reason });
const denied = (reason: string): Failure => ({ status: "denied", reason });
const integer = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const positive = (value: unknown): value is number => integer(value) && value > 0;
const key = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
const plain = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) return false;
  return Object.values(Object.getOwnPropertyDescriptors(value)).every(d => "value" in d);
};
const monthOf = (time: number): string => {
  if (!integer(time) || time > 253402300799999) throw Error("clock");
  return new Date(time).toISOString().slice(0, 7);
};
const monthEnd = (time: number) => {
  const d = new Date(time);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
};
const sum = (values: readonly number[]) => {
  const n = values.reduce((a, b) => a + b, 0);
  if (!integer(n)) throw Error("overflow");
  return n;
};
function validGrant(g: unknown): g is BudgetAllowanceGrant {
  if (!plain(g)) return false;
  return [g.id, g.owner, g.generation, g.scope].every(key) &&
    typeof g.month === "string" && /^\d{4}-\d{2}$/.test(g.month) &&
    positive(g.amountNanoUsd) && integer(g.issuedAtUtcMs) && integer(g.expiresAtUtcMs) &&
    g.expiresAtUtcMs > g.issuedAtUtcMs && g.expiresAtUtcMs - g.issuedAtUtcMs <= 300000 &&
    g.month === monthOf(g.issuedAtUtcMs) && g.expiresAtUtcMs <= monthEnd(g.issuedAtUtcMs);
}
function validReport(r: unknown): r is BudgetAllowanceReport {
  return plain(r) && [r.id, r.owner, r.generation].every(key) && typeof r.month === "string" && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(r.month) && integer(r.sequence) &&
    integer(r.spentNanoUsd) && integer(r.returnedNanoUsd);
}
/** Background ledger only. Opening spend is trusted reconciler input, never a
 * browser value or an assumed zero. No provider calls occur in this library. */
export function createMonthlyAllowanceLedger(options: {
  readonly scope: string;
  readonly limitNanoUsd: number;
  readonly maximumRecords?: number;
  /** Server-derived billable owners, enforced atomically with the shared cap.
   * Changing a persisted policy fails closed; never use a client-supplied list. */
  readonly ownerLimits?: readonly { readonly owner: string; readonly limitNanoUsd: number }[];
  readonly store: BudgetRecordStore;
  readonly nowUtcMs?: () => number;
}) {
  const { scope, limitNanoUsd, store } = options;
  const maximumRecords = options.maximumRecords ?? 2048;
  const clock = options.nowUtcMs ?? Date.now;
  if (!key(scope) || !positive(limitNanoUsd) || !positive(maximumRecords) || maximumRecords > 10000) throw Error("Invalid budget configuration");
  const ownerLimits = options.ownerLimits === undefined ? undefined : (() => {
    const value = options.ownerLimits;
    if (!Array.isArray(value) || value.length < 1 || value.length > 128 || value.some(v => !plain(v) || !key(v.owner) || !positive(v.limitNanoUsd)) || new Set(value.map(v => v.owner)).size !== value.length) throw Error("Invalid owner configuration");
    return value.map(v => ({ owner: v.owner, limitNanoUsd: v.limitNanoUsd })).sort((a, b) => a.owner.localeCompare(b.owner));
  })();
  let active = 0, lastClock = 0;
  function parse(value: unknown): LedgerRecord {
    if (!plain(value) || value.version !== 1 || value.scope !== scope || value.limitNanoUsd !== limitNanoUsd ||
      typeof value.month !== "string" || !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(value.month) ||
      !integer(value.openingSpendNanoUsd) || !integer(value.confirmedSpendNanoUsd) || value.confirmedSpendNanoUsd < value.openingSpendNanoUsd || !integer(value.updatedAtUtcMs) ||
      value.month > monthOf(value.updatedAtUtcMs) ||
      !Array.isArray(value.grants) || value.grants.length > maximumRecords) throw Error("state");
    if (ownerLimits === undefined ? value.owners !== undefined : !Array.isArray(value.owners) || value.owners.length !== ownerLimits.length || value.owners.some((v, i) => !plain(v) || v.owner !== ownerLimits[i]!.owner || v.limitNanoUsd !== ownerLimits[i]!.limitNanoUsd || !integer(v.openingSpendNanoUsd))) throw Error("owner-policy");
    if (Array.isArray(value.owners) && sum(value.owners.map(v => v.openingSpendNanoUsd)) > value.openingSpendNanoUsd) throw Error("owner-opening");
    const ids = new Set<string>();
    for (const g of value.grants) {
      if (!validGrant(g) || !plain(g) || !integer(g.sequence) || !integer(g.spentNanoUsd) ||
        !integer(g.returnedNanoUsd) || sum([g.spentNanoUsd, g.returnedNanoUsd]) > g.amountNanoUsd ||
        g.scope !== scope || ids.has(g.id) || g.month > value.month || g.issuedAtUtcMs > value.updatedAtUtcMs) throw Error("state");
      ids.add(g.id);
    }
    const record = structuredClone(value) as unknown as LedgerRecord;
    project(record);
    return record;
  }
  function project(record: LedgerRecord) {
    const trackedNanoUsd = sum([record.openingSpendNanoUsd, ...record.grants.filter(g => g.month === record.month).map(g => g.spentNanoUsd)]);
    // Provider totals and worker reports overlap. The opening balance is fixed;
    // never permanently add an unmatched aggregate into it.
    const accountedNanoUsd = Math.max(record.confirmedSpendNanoUsd, trackedNanoUsd);
    const outstandingNanoUsd = sum(record.grants.map(g => g.amountNanoUsd - g.spentNanoUsd - g.returnedNanoUsd));
    const chargedAndReserved = sum([accountedNanoUsd, outstandingNanoUsd]);
    const warningPercent = accountedNanoUsd >= limitNanoUsd ? 100 : accountedNanoUsd / limitNanoUsd >= .95 ? 95 : accountedNanoUsd / limitNanoUsd >= .9 ? 90 : accountedNanoUsd / limitNanoUsd >= .8 ? 80 : 0;
    return {
      status: "ready" as const,
      month: record.month,
      limitNanoUsd,
      accountedNanoUsd,
      outstandingNanoUsd,
      remainingNanoUsd: Math.max(0, limitNanoUsd - chargedAndReserved),
      warningPercent,
      resetsAtUtcMs: monthEnd(record.updatedAtUtcMs),
      state: accountedNanoUsd >= limitNanoUsd ? "exhausted" as const : chargedAndReserved >= limitNanoUsd ? "reserved" as const : "available" as const,
    };
  }
  function projectOwner(record: LedgerRecord, owner: string) {
    const policy = record.owners?.find(v => v.owner === owner);
    if (!policy) return null;
    const grants = record.grants.filter(g => g.owner === owner);
    const accountedNanoUsd = sum([policy.openingSpendNanoUsd, ...grants.filter(g => g.month === record.month).map(g => g.spentNanoUsd)]);
    const outstandingNanoUsd = sum(grants.map(g => g.amountNanoUsd - g.spentNanoUsd - g.returnedNanoUsd));
    const used = sum([accountedNanoUsd, outstandingNanoUsd]), limit = policy.limitNanoUsd;
    return { owner, limitNanoUsd: limit, accountedNanoUsd, outstandingNanoUsd, remainingNanoUsd: Math.max(0, limit - used),
      warningPercent: accountedNanoUsd >= limit ? 100 : accountedNanoUsd / limit >= .95 ? 95 : accountedNanoUsd / limit >= .9 ? 90 : accountedNanoUsd / limit >= .8 ? 80 : 0,
      state: accountedNanoUsd >= limit ? "exhausted" as const : used >= limit ? "reserved" as const : "available" as const };
  }
  type Projection = ReturnType<typeof project>;
  type MutationResult<T> = { result: T; write?: LedgerRecord };
  async function run<T>(context: BudgetOperationContext, apply: (record: LedgerRecord | null, now: number) => MutationResult<T>): Promise<T | Failure> {
    if (!context || !(context.signal instanceof AbortSignal) || !positive(context.timeoutMs) || context.timeoutMs > 30000) return unavailable("invalid-input");
    const signal = context.signal, timeoutMs = context.timeoutMs;
    if (signal.aborted) return unavailable("cancelled");
    if (active >= 8) return unavailable("capacity");
    let now: number;
    try { now = clock(); monthOf(now); if (now < lastClock) return unavailable("clock"); lastClock = now; } catch { return unavailable("clock"); }
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const abort = () => controller.abort();
    signal.addEventListener("abort", abort, { once: true });
    active++;
    const work = (async (): Promise<T | Failure> => {
      try {
        for (let attempt = 0; attempt < 3; attempt++) {
          if (controller.signal.aborted) return unavailable("cancelled");
          let stored: Awaited<ReturnType<BudgetRecordStore["read"]>>;
          try { stored = await store.read({ scope, signal: controller.signal }); } catch { return unavailable("storage"); }
          let record: LedgerRecord | null;
          try {
            if (stored !== null && (!plain(stored) || typeof stored.revision !== "string" || !stored.revision.length || stored.revision.length > 512 || Array.from(stored.revision).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127))) return unavailable("state");
            record = stored === null ? null : parse(stored.value);
            if (record && now < record.updatedAtUtcMs) return unavailable("clock");
          } catch { return unavailable("state"); }
          const mutation = apply(record, now);
          if (!mutation.write) return mutation.result;
          if (controller.signal.aborted) return unavailable("cancelled");
          let result: Awaited<ReturnType<BudgetRecordStore["compareExchange"]>>;
          try { result = await store.compareExchange({ scope, expectedRevision: stored?.revision ?? null, value: mutation.write, signal: controller.signal }); } catch { return unavailable("storage"); }
          if (result?.status === "written") return mutation.result;
          if (result?.status !== "conflict") return unavailable("storage");
        }
        return unavailable("contention");
      } catch { return unavailable("state"); }
      finally { active--; }
    })();
    const interruption = new Promise<Failure>(resolve => {
      controller.signal.addEventListener("abort", () => resolve(unavailable(signal.aborted ? "cancelled" : "deadline")), { once: true });
      if (controller.signal.aborted) resolve(unavailable("cancelled"));
      timer = setTimeout(() => controller.abort(), timeoutMs);
    });
    try { return await Promise.race([work, interruption]); }
    finally { clearTimeout(timer!); signal.removeEventListener("abort", abort); }
  }
  return Object.freeze({
    openMonth(input: BudgetOperationContext & { openingSpendNanoUsd: number; openingOwnerSpend?: readonly { readonly owner: string; readonly spentNanoUsd: number }[] }) {
      const opening = input.openingSpendNanoUsd;
      const incoming = input.openingOwnerSpend;
      const balances = Array.isArray(incoming) && incoming.length <= 128 && incoming.every(v => plain(v) && key(v.owner) && integer(v.spentNanoUsd)) ? incoming.map(v => ({ owner: v.owner, spentNanoUsd: v.spentNanoUsd })).sort((a, b) => a.owner.localeCompare(b.owner)) : undefined;
      return run<Projection | Failure>(input, (record, now) => {
        if (!integer(opening)) return { result: denied("invalid-input") };
        if (ownerLimits === undefined ? incoming !== undefined : !balances || balances.length !== ownerLimits.length || balances.some((v, i) => v.owner !== ownerLimits[i]!.owner) || sum(balances.map(v => v.spentNanoUsd)) > opening) return { result: denied("invalid-input") };
        const owners = ownerLimits?.map((v, i) => ({ ...v, openingSpendNanoUsd: balances![i]!.spentNanoUsd }));
        const month = monthOf(now);
        if (record?.month === month) return { result: opening === record.openingSpendNanoUsd && JSON.stringify(owners) === JSON.stringify(record.owners) ? project(record) : denied("conflict") };
        const write: LedgerRecord = { version: 1, scope, limitNanoUsd, month, openingSpendNanoUsd: opening, confirmedSpendNanoUsd: opening, updatedAtUtcMs: now, grants: record?.grants.filter(g => g.amountNanoUsd > g.spentNanoUsd + g.returnedNanoUsd) ?? [], ...(owners ? { owners } : {}) };
        return { result: project(write), write };
      });
    },
    snapshot(input: BudgetOperationContext) {
      return run<Projection | Failure>(input, (record, now) => ({ result: record?.month === monthOf(now) ? project(record) : denied("uninitialized") }));
    },
    snapshotOwner(input: BudgetOperationContext & { owner: string }) {
      const owner = input.owner;
      return run<Projection & { owner: NonNullable<ReturnType<typeof projectOwner>> } | Failure>(input, (record, now) => {
        if (!key(owner)) return { result: denied("invalid-input") };
        if (!record || record.month !== monthOf(now)) return { result: denied("uninitialized") };
        const summary = projectOwner(record, owner);
        return { result: summary ? { ...project(record), owner: summary } : denied("owner") };
      });
    },
    grant(input: BudgetOperationContext & Omit<BudgetAllowanceGrant, "scope" | "month" | "issuedAtUtcMs">) {
      const captured = { id: input.id, owner: input.owner, generation: input.generation, amountNanoUsd: input.amountNanoUsd, expiresAtUtcMs: input.expiresAtUtcMs };
      return run<{ status: "granted"; grant: BudgetAllowanceGrant } | { status: "duplicate" } | Failure>(input, (record, now) => {
        if (!record || record.month !== monthOf(now)) return { result: denied("uninitialized") };
        const grant: BudgetAllowanceGrant = { ...captured, scope, month: record.month, issuedAtUtcMs: now };
        if (!validGrant(grant)) return { result: denied("invalid-input") };
        const owner = projectOwner(record, grant.owner);
        if (ownerLimits && !owner) return { result: denied("owner") };
        const old = record.grants.find(g => g.id === captured.id);
        if (old) return { result: old.owner === grant.owner && old.generation === grant.generation && old.amountNanoUsd === grant.amountNanoUsd && old.expiresAtUtcMs === grant.expiresAtUtcMs ? { status: "duplicate" } : denied("conflict") };
        if (record.grants.length >= maximumRecords) return { result: denied("capacity") };
        if (project(record).remainingNanoUsd < grant.amountNanoUsd) return { result: denied("budget") };
        if (owner && owner.remainingNanoUsd < grant.amountNanoUsd) return { result: denied("owner-budget") };
        record.grants.push({ ...grant, sequence: 0, spentNanoUsd: 0, returnedNanoUsd: 0 });
        record.updatedAtUtcMs = now;
        return { result: { status: "granted", grant: Object.freeze(grant) }, write: record };
      });
    },
    report(input: BudgetOperationContext & BudgetAllowanceReport) {
      const captured = { id: input.id, owner: input.owner, generation: input.generation, month: input.month, sequence: input.sequence, spentNanoUsd: input.spentNanoUsd, returnedNanoUsd: input.returnedNanoUsd };
      return run<{ status: "recorded" | "duplicate" } | Failure>(input, (record, now) => {
        if (!validReport(captured)) return { result: denied("invalid-input") };
        const grant = record?.grants.find(g => g.id === captured.id && g.month === captured.month);
        if (!record || !grant || grant.owner !== captured.owner || grant.generation !== captured.generation) return { result: denied("authority") };
        const total = sum([captured.spentNanoUsd, captured.returnedNanoUsd]);
        if (total > grant.amountNanoUsd || captured.sequence < grant.sequence || captured.spentNanoUsd < grant.spentNanoUsd || captured.returnedNanoUsd < grant.returnedNanoUsd) return { result: denied("conflict") };
        if (captured.sequence === grant.sequence) return { result: captured.spentNanoUsd === grant.spentNanoUsd && captured.returnedNanoUsd === grant.returnedNanoUsd ? { status: "duplicate" } : denied("conflict") };
        Object.assign(grant, captured);
        record.updatedAtUtcMs = now;
        return { result: { status: "recorded" }, write: record };
      });
    },
    reconcile(input: BudgetOperationContext & { confirmedSpendNanoUsd: number }) {
      const confirmed = input.confirmedSpendNanoUsd;
      return run<Projection | Failure>(input, (record, now) => {
        if (!integer(confirmed)) return { result: denied("invalid-input") };
        if (!record || record.month !== monthOf(now)) return { result: denied("uninitialized") };
        record.confirmedSpendNanoUsd = Math.max(record.confirmedSpendNanoUsd, confirmed);
        record.updatedAtUtcMs = now;
        return { result: project(record), write: record };
      });
    },
  });
}

/** Synchronous admission against an already-funded allowance. The host supplies
 * fresh authorization and validated worst-case quotes. Never clone/recreate an
 * active allowance: after process loss its remaining liability stays reserved. */
export function createFundedAllowance(options: {
  readonly grant: BudgetAllowanceGrant;
  readonly nowUtcMs?: () => number;
  readonly admit?: () => boolean;
  readonly maximumCalls?: number;
}) {
  if (!validGrant(options.grant)) throw Error("Invalid allowance");
  const grant = Object.freeze({ ...options.grant }), now = options.nowUtcMs ?? Date.now;
  const maximumCalls = options.maximumCalls ?? 1024;
  if (!positive(maximumCalls) || maximumCalls > 10000) throw Error("Invalid allowance");
  const calls = new Map<string, { quote: number; attempted: boolean; settled: boolean; cost: number }>();
  let spent = 0, returned = 0, held = 0, sequence = 0, closed = false, blocked = false, lastClock = grant.issuedAtUtcMs;
  const authorized = () => {
    try {
      const t = now();
      if (!integer(t) || t < lastClock || t < grant.issuedAtUtcMs || t >= grant.expiresAtUtcMs || (options.admit && options.admit() !== true)) { closed = true; return false; }
      lastClock = t;
      return !closed && !blocked;
    } catch { closed = true; return false; }
  };
  const report = (): BudgetAllowanceReport => Object.freeze({ id: grant.id, owner: grant.owner, generation: grant.generation, month: grant.month, sequence, spentNanoUsd: spent, returnedNanoUsd: returned });
  return Object.freeze({
    reserve(input: { id: string; maximumCostNanoUsd: number }) {
      if (!authorized()) return denied("authority");
      if (!key(input.id) || !positive(input.maximumCostNanoUsd)) return denied("invalid-input");
      const existing = calls.get(input.id);
      if (existing) return existing.quote === input.maximumCostNanoUsd ? { status: "duplicate" as const } : denied("conflict");
      if (calls.size >= maximumCalls) return denied("capacity");
      if (input.maximumCostNanoUsd > grant.amountNanoUsd - spent - returned - held) return denied("budget");
      calls.set(input.id, { quote: input.maximumCostNanoUsd, attempted: false, settled: false, cost: 0 });
      held += input.maximumCostNanoUsd;
      return { status: "reserved" as const };
    },
    markDispatched(id: string) {
      const call = calls.get(id);
      if (!call || call.attempted || call.settled || !authorized()) return false;
      call.attempted = true;
      return true;
    },
    settle(input: { id: string; dispatch: "not-started" | "attempted"; accountedCostNanoUsd?: number }) {
      const call = calls.get(input.id);
      if (!call || !["not-started", "attempted"].includes(input.dispatch)) return denied("invalid-input");
      const cost = input.accountedCostNanoUsd;
      if (call.settled) return (input.dispatch === "attempted" ? call.attempted && cost === call.cost : !call.attempted) ? { status: "duplicate" as const } : denied("conflict");
      if (input.dispatch === "not-started") {
        if (call.attempted || cost !== undefined) return denied("conflict");
      } else {
        if (!call.attempted) return denied("conflict");
        if (cost === undefined) return { status: "retained" as const };
        if (!integer(cost) || cost > call.quote) { blocked = true; return denied("overrun"); }
      }
      call.settled = true; call.cost = cost ?? 0; held -= call.quote; spent += call.cost; sequence++;
      return { status: input.dispatch === "attempted" ? "settled" as const : "released" as const };
    },
    report,
    close() {
      closed = true;
      returned = grant.amountNanoUsd - spent - held;
      sequence++;
      return report();
    },
  });
}
