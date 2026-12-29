import { DatabaseSync } from "node:sqlite";
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";

export interface SqliteActorBudgetOptions {
  readonly filePath: string;
  readonly projectScope: string;
  readonly monthlyLimitNanoUsd: number;
  readonly interactionWindowMs?: number;
  readonly maximumInteractionRows?: number;
  readonly maximumDatabaseBytes?: number;
}
export interface ActorBudgetReservation {
  readonly requestId: string;
  readonly fingerprint: string;
  readonly maximumCostNanoUsd: number;
  readonly nowUtcMs: number;
}
export interface ActorBudgetSettlement {
  readonly requestId: string;
  readonly fingerprint: string;
  readonly dispatch: "not-started" | "attempted";
  readonly accountedCostNanoUsd?: number;
  readonly nowUtcMs: number;
}
type Failure = { readonly status: "unavailable"; readonly reason: string };
class BudgetFailure extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(reason);
    this.reason = reason;
  }
}
const integer = (n: unknown): n is number =>
  Number.isSafeInteger(n) && (n as number) >= 0;
const key = (s: unknown): s is string =>
  typeof s === "string" && s.length > 0 && s.length <= 256 && s.trim() === s;
const fail = (reason: string): never => {
  throw new BudgetFailure(reason);
};
function month(utc: number): string {
  if (!integer(utc)) return fail("invalid-input");
  const date = new Date(utc),
    year = date.getUTCFullYear();
  if (!integer(year) || year < 1 || year > 9999) return fail("invalid-input");
  return (
    year.toString().padStart(4, "0") +
    "-" +
    (date.getUTCMonth() + 1).toString().padStart(2, "0")
  );
}

/** Private local domain ledger, not a provider invoice or cross-host authority.
 * Caller authenticates scope/occurrences, reserves before I/O and supplies real
 * UTC. Ambiguous reservations survive restart AND calendar-month rollover.
 */
export function createSqliteActorBudgetStore(input: SqliteActorBudgetOptions) {
  const options = Object.freeze({
    interactionWindowMs: 86400000,
    maximumInteractionRows: 30000,
    maximumDatabaseBytes: 128 * 1024 * 1024,
    ...input,
  });
  if (
    !key(options.projectScope) ||
    !key(options.filePath) ||
    options.filePath === ":memory:" ||
    !integer(options.monthlyLimitNanoUsd) ||
    !integer(options.interactionWindowMs) ||
    options.interactionWindowMs < 1 ||
    options.interactionWindowMs > 365 * 86400000 ||
    !integer(options.maximumInteractionRows) ||
    options.maximumInteractionRows < 1 ||
    options.maximumInteractionRows > 1_000_000 ||
    !integer(options.maximumDatabaseBytes) ||
    options.maximumDatabaseBytes < 1024 * 1024
  )
    throw Error("Invalid actor budget configuration");
  const filePath = resolve(options.filePath),
    scope = options.projectScope,
    fencePath = filePath + ".overrun";
  mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
  closeSync(
    openSync(
      filePath,
      constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW,
      0o600,
    ),
  );
  chmodSync(filePath, 0o600);
  const db = new DatabaseSync(filePath);
  let closed = false, safetyFenced = false;
  // A committed reservation can report an overrun while SQLite's writer is
  // busy. Persist that safety evidence independently; never wait for its lock.
  function fenceOverrun(): { readonly status: "blocked" } | Failure {
    safetyFenced = true;
    let descriptor: number | undefined, directory: number | undefined;
    try {
      try {
        descriptor = openSync(fencePath,
          constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
          0o600);
        writeFileSync(descriptor, "actor-budget-overrun-v1\n");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        descriptor = openSync(fencePath, constants.O_RDONLY | constants.O_NOFOLLOW);
      }
      fsyncSync(descriptor);
      directory = openSync(dirname(filePath), constants.O_RDONLY | constants.O_DIRECTORY);
      fsyncSync(directory);
      return Object.freeze({ status: "blocked" });
    } catch {
      return Object.freeze({ status: "unavailable", reason: "fence" });
    } finally {
      if (descriptor !== undefined) closeSync(descriptor);
      if (directory !== undefined) closeSync(directory);
    }
  }
  const initialize = () => {
    db.exec(`PRAGMA busy_timeout=0; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA wal_autocheckpoint=32;
      CREATE TABLE IF NOT EXISTS actor_budget_projects(scope TEXT PRIMARY KEY, ceiling INTEGER NOT NULL, last_utc INTEGER NOT NULL, blocked INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS actor_budget_reservations(scope TEXT NOT NULL, request_id TEXT NOT NULL, fingerprint TEXT NOT NULL, original_month TEXT NOT NULL, completed_month TEXT, maximum INTEGER NOT NULL, actual INTEGER, state TEXT NOT NULL, attempted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(scope,request_id));
      CREATE INDEX IF NOT EXISTS actor_budget_months ON actor_budget_reservations(scope,state,original_month,completed_month);
      CREATE TABLE IF NOT EXISTS actor_budget_interactions(scope TEXT NOT NULL, occurrence_id TEXT NOT NULL, actor_key TEXT NOT NULL, occurred_utc INTEGER NOT NULL, PRIMARY KEY(scope,occurrence_id));
      CREATE INDEX IF NOT EXISTS actor_budget_observations ON actor_budget_interactions(scope,actor_key,occurred_utc);`);
    const projectQuery = db.prepare(
      "SELECT ceiling FROM actor_budget_projects WHERE scope=?",
    );
    let project = projectQuery.get(scope);
    if (!project) {
      db.prepare(
        "INSERT INTO actor_budget_projects(scope,ceiling,last_utc) VALUES(?,?,0) ON CONFLICT(scope) DO NOTHING",
      ).run(scope, options.monthlyLimitNanoUsd);
      project = projectQuery.get(scope);
    }
    if (project?.ceiling !== options.monthlyLimitNanoUsd)
      throw Error("Actor budget ceiling differs from durable configuration");
  };
  try {
    // WAL-mode transitions may return SQLITE_BUSY without invoking SQLite's
    // busy handler. Retry only idempotent bootstrap, never ready-store work.
    const deadline = performance.now() + 1000;
    const sleeper = new Int32Array(new SharedArrayBuffer(4));
    for (;;) {
      try { initialize(); break; }
      catch (error) {
        // SQLite extended codes (for example BUSY_RECOVERY=261) retain the
        // primary result in the low byte.
        const code = error && typeof error === "object" && "errcode" in error ? error.errcode : undefined;
        const primary = typeof code === "number" ? code & 255 : 0;
        const busy = primary === 5 || primary === 6;
        const remaining = deadline - performance.now();
        if (!busy || remaining <= 0) throw error;
        Atomics.wait(sleeper, 0, 0, Math.min(10, remaining));
      }
    }
  } catch {
    db.close();
    throw Error("Could not open consistent actor budget ledger");
  }
  const count = (n: unknown): number => {
    if (!integer(n)) return fail("accounting");
    return n;
  };
  const capacity = (reservedBytes: number) => {
    let bytes = 0;
    for (const path of [filePath, filePath + "-wal", filePath + "-shm"]) {
      try {
        bytes += statSync(path).size;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    if (bytes + reservedBytes > options.maximumDatabaseBytes) fail("capacity");
  };
  function transaction<T>(
    utc: number,
    work: (period: string) => T,
    reservedBytes = 65536,
  ): T | Failure {
    let begun = false;
    try {
      if (closed) return fail("closed");
      if (safetyFenced || existsSync(fencePath)) return fail("blocked");
      const period = month(utc);
      capacity(reservedBytes);
      db.exec("BEGIN IMMEDIATE");
      begun = true;
      const project = db
        .prepare(
          "SELECT last_utc,blocked FROM actor_budget_projects WHERE scope=?",
        )
        .get(scope);
      if (!project || project.blocked !== 0) return fail("blocked");
      if (utc < count(project.last_utc)) return fail("clock");
      const result = work(period);
      db.prepare(
        "UPDATE actor_budget_projects SET last_utc=? WHERE scope=?",
      ).run(utc, scope);
      db.exec("COMMIT");
      begun = false;
      return Object.freeze(result);
    } catch (error) {
      if (begun) {
        try {
          db.exec("ROLLBACK");
        } catch {
          /* Preserve the original safe failure. */
        }
      }
      return Object.freeze({
        status: "unavailable",
        reason: error instanceof BudgetFailure ? error.reason : "store",
      });
    }
  }
  const balance = (period: string) => {
    const row = db
      .prepare(
        "SELECT COALESCE(SUM(CASE WHEN state='settled' AND (original_month=? OR completed_month=?) THEN actual ELSE 0 END),0) AS spent, COALESCE(SUM(CASE WHEN state='reserved' THEN maximum ELSE 0 END),0) AS outstanding FROM actor_budget_reservations WHERE scope=?",
      )
      .get(period, period, scope)!;
    const spent = count(row.spent),
      outstanding = count(row.outstanding);
    if (!integer(spent + outstanding)) return fail("accounting");
    return {
      spent,
      outstanding,
      remaining: Math.max(0, options.monthlyLimitNanoUsd - spent - outstanding),
    };
  };
  const recentCount = (actorKey: string, nowUtcMs: number) =>
    count(
      db
        .prepare(
          "SELECT COUNT(*) AS total FROM actor_budget_interactions WHERE scope=? AND actor_key=? AND occurred_utc>?",
        )
        .get(
          scope,
          actorKey,
          Math.max(0, nowUtcMs - options.interactionWindowMs),
        )?.total,
    );
  return Object.freeze({
    recentInteractions(request: {
      readonly actorKey: string;
      readonly nowUtcMs: number;
    }) {
      return transaction(request.nowUtcMs, () => {
        if (!key(request.actorKey)) return fail("invalid-input");
        return {
          status: "ready" as const,
          recentInteractions: recentCount(request.actorKey, request.nowUtcMs),
        };
      });
    },
    snapshot(nowUtcMs: number) {
      return transaction(nowUtcMs, (period) => {
        const current = balance(period);
        return {
          status: "ready" as const,
          month: period,
          limitNanoUsd: options.monthlyLimitNanoUsd,
          accountedNanoUsd: current.spent,
          outstandingNanoUsd: current.outstanding,
          remainingNanoUsd: current.remaining,
        };
      });
    },
    reserve(request: ActorBudgetReservation) {
      return transaction(request.nowUtcMs, (period) => {
        if (
          !key(request.requestId) ||
          !key(request.fingerprint) ||
          !integer(request.maximumCostNanoUsd)
        )
          return fail("invalid-input");
        const prior = db
          .prepare(
            "SELECT fingerprint,maximum FROM actor_budget_reservations WHERE scope=? AND request_id=?",
          )
          .get(scope, request.requestId);
        if (prior)
          return {
            status:
              prior.fingerprint === request.fingerprint &&
              prior.maximum === request.maximumCostNanoUsd
                ? ("duplicate" as const)
                : ("conflict" as const),
          };
        if (request.maximumCostNanoUsd > balance(period).remaining)
          return fail("budget");
        db.prepare(
          "INSERT INTO actor_budget_reservations(scope,request_id,fingerprint,original_month,maximum,state) VALUES(?,?,?,?,?,'reserved')",
        ).run(
          scope,
          request.requestId,
          request.fingerprint,
          period,
          request.maximumCostNanoUsd,
        );
        return { status: "reserved" as const };
      });
    },
    settle(request: ActorBudgetSettlement) {
      // The maximum/fingerprint binding is immutable after reservation. WAL
      // permits reading it while another connection holds BEGIN IMMEDIATE.
      // Publish the fail-closed marker BEFORE trying a contended SQL mutation.
      if (!closed && request.dispatch === "attempted" &&
          key(request.requestId) && key(request.fingerprint) &&
          integer(request.accountedCostNanoUsd)) {
        try {
          const prior = db.prepare(
            "SELECT fingerprint,maximum FROM actor_budget_reservations WHERE scope=? AND request_id=?",
          ).get(scope, request.requestId);
          if (prior && prior.fingerprint === request.fingerprint &&
              integer(prior.maximum) && request.accountedCostNanoUsd > prior.maximum)
            return fenceOverrun();
        } catch {
          return Object.freeze({ status: "unavailable" as const, reason: "store" });
        }
      }
      return transaction(request.nowUtcMs, (period) => {
        if (
          !key(request.requestId) ||
          !key(request.fingerprint) ||
          !["not-started", "attempted"].includes(request.dispatch) ||
          (request.accountedCostNanoUsd !== undefined &&
            !integer(request.accountedCostNanoUsd)) ||
          (request.dispatch === "not-started" &&
            request.accountedCostNanoUsd !== undefined)
        )
          return fail("invalid-input");
        const prior = db
          .prepare(
            "SELECT fingerprint,maximum,actual,state,attempted FROM actor_budget_reservations WHERE scope=? AND request_id=?",
          )
          .get(scope, request.requestId);
        if (!prior || prior.fingerprint !== request.fingerprint)
          return { status: "conflict" as const };
        const actual = request.accountedCostNanoUsd;
        if (actual !== undefined && actual > count(prior.maximum)) {
          db.prepare(
            "UPDATE actor_budget_projects SET blocked=1 WHERE scope=?",
          ).run(scope);
          return { status: "blocked" as const };
        }
        const state =
          request.dispatch === "not-started"
            ? "released"
            : actual === undefined
              ? "reserved"
              : "settled";
        if (prior.state !== "reserved")
          return {
            status:
              prior.state === state &&
              (actual === undefined || prior.actual === actual)
                ? ("duplicate" as const)
                : ("conflict" as const),
          };
        if (request.dispatch === "not-started" && prior.attempted !== 0)
          return { status: "conflict" as const };
        db.prepare(
          "UPDATE actor_budget_reservations SET state=?,actual=?,completed_month=?,attempted=? WHERE scope=? AND request_id=?",
        ).run(
          state,
          actual ?? null,
          state === "settled" ? period : null,
          request.dispatch === "attempted" ? 1 : 0,
          scope,
          request.requestId,
        );
        return {
          status:
            state === "released"
              ? ("released" as const)
              : state === "settled"
                ? ("settled" as const)
                : ("retained" as const),
        };
      });
    },
    observeInteraction(request: {
      readonly actorKey: string;
      readonly occurrenceId: string;
      /** Original immutable host occurrence time, never refreshed on delivery. */
      readonly occurredAtUtcMs: number;
      readonly nowUtcMs: number;
    }) {
      return transaction(
        request.nowUtcMs,
        () => {
          if (
            !key(request.actorKey) ||
            !key(request.occurrenceId) ||
            !integer(request.occurredAtUtcMs) ||
            request.occurredAtUtcMs > request.nowUtcMs
          )
            return fail("invalid-input");
          const cutoff = Math.max(
            0,
            request.nowUtcMs - options.interactionWindowMs,
          );
          if (request.occurredAtUtcMs <= cutoff)
            return {
              status: "expired" as const,
              recentInteractions: recentCount(
                request.actorKey,
                request.nowUtcMs,
              ),
            };
          const prior = db
            .prepare(
              "SELECT actor_key,occurred_utc FROM actor_budget_interactions WHERE scope=? AND occurrence_id=?",
            )
            .get(scope, request.occurrenceId);
          if (
            prior &&
            (prior.actor_key !== request.actorKey ||
              prior.occurred_utc !== request.occurredAtUtcMs)
          )
            return { status: "conflict" as const };
          if (!prior) {
            db.prepare(
              "DELETE FROM actor_budget_interactions WHERE rowid IN (SELECT rowid FROM actor_budget_interactions WHERE scope=? AND occurred_utc<=? LIMIT 16)",
            ).run(scope, cutoff);
            if (
              count(
                db
                  .prepare(
                    "SELECT COUNT(*) AS total FROM actor_budget_interactions WHERE scope=?",
                  )
                  .get(scope)?.total,
              ) >= options.maximumInteractionRows
            )
              return fail("capacity");
            db.prepare(
              "INSERT INTO actor_budget_interactions(scope,occurrence_id,actor_key,occurred_utc) VALUES(?,?,?,?)",
            ).run(
              scope,
              request.occurrenceId,
              request.actorKey,
              request.occurredAtUtcMs,
            );
          }
          const recentInteractions = recentCount(
            request.actorKey,
            request.nowUtcMs,
          );
          return {
            status: prior ? ("duplicate" as const) : ("recorded" as const),
            recentInteractions,
          };
        },
        256 * 1024,
      );
    },
    close() {
      if (!closed) {
        closed = true;
        db.close();
      }
    },
  });
}
