import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { createSqliteActorBudgetStore } from "../src/node.js";

const DEC = Date.UTC(2026, 11, 31, 23, 59, 59),
  JAN = Date.UTC(2027, 0, 1);
const directories: string[] = [],
  stores: ReturnType<typeof createSqliteActorBudgetStore>[] = [],
  children: ChildProcess[] = [];
function fixture(limit = 100, extra: Record<string, number> = {}) {
  const directory = mkdtempSync(join(tmpdir(), "actor-budget-"));
  directories.push(directory);
  const filePath = join(directory, "budget.sqlite");
  const options = {
    filePath,
    projectScope: "synthetic-project",
    monthlyLimitNanoUsd: limit,
    interactionWindowMs: 1000,
    maximumInteractionRows: 3,
    ...extra,
  };
  const open = () => {
    const store = createSqliteActorBudgetStore(options);
    stores.push(store);
    return store;
  };
  return { filePath, options, open };
}
const reservation = (
  requestId = "one",
  maximumCostNanoUsd = 60,
  nowUtcMs = DEC,
) => ({
  requestId,
  fingerprint: "fingerprint-" + requestId,
  maximumCostNanoUsd,
  nowUtcMs,
});
afterEach(async () => {
  for (const child of children.splice(0))
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const exit = once(child, "exit");
      child.kill();
      await exit;
    }
  for (const store of stores.splice(0)) store.close();
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

describe("durable project/month actor budget", () => {
  it("waits only during bounded initialization when another process holds the initial database", async () => {
    const f = fixture();
    const code = `import{DatabaseSync}from'node:sqlite';const db=new DatabaseSync(${JSON.stringify(f.filePath)});db.exec('CREATE TABLE bootstrap_fixture(id INTEGER); BEGIN IMMEDIATE; INSERT INTO bootstrap_fixture VALUES(1)');process.send({ready:true});process.once('message',()=>setTimeout(()=>{db.exec('COMMIT');db.close();process.disconnect()},150));`;
    const child = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["ignore", "pipe", "pipe", "ipc"] });
    children.push(child);
    await Promise.race([once(child, "message"), once(child, "exit").then(() => { throw Error("Bootstrap fixture exited"); })]);
    child.send({ release: true });
    const store = f.open();
    expect(store.snapshot(DEC)).toMatchObject({ status: "ready", remainingNanoUsd: 100 });
    const independent = new DatabaseSync(f.filePath);
    try {
      independent.exec("BEGIN IMMEDIATE");
      const started = performance.now();
      expect(store.reserve(reservation())).toMatchObject({ status: "unavailable" });
      expect(performance.now() - started).toBeLessThan(100);
    } finally { independent.exec("ROLLBACK"); independent.close(); }
  });
  it("does not re-age an expired occurrence after cleanup or accept a changed original time", () => {
    const store = fixture().open();
    store.observeInteraction({
      actorKey: "actor",
      occurrenceId: "A",
      occurredAtUtcMs: DEC,
      nowUtcMs: DEC,
    });
    store.observeInteraction({
      actorKey: "actor",
      occurrenceId: "B",
      occurredAtUtcMs: DEC + 1001,
      nowUtcMs: DEC + 1001,
    });
    expect(
      store.observeInteraction({
        actorKey: "actor",
        occurrenceId: "A",
        occurredAtUtcMs: DEC,
        nowUtcMs: DEC + 1002,
      }),
    ).toMatchObject({ status: "expired", recentInteractions: 1 });
    expect(
      store.observeInteraction({
        actorKey: "actor",
        occurrenceId: "B",
        occurredAtUtcMs: DEC + 1002,
        nowUtcMs: DEC + 1002,
      }),
    ).toMatchObject({ status: "conflict" });
    expect(
      store.observeInteraction({
        actorKey: "actor",
        occurrenceId: "future",
        occurredAtUtcMs: DEC + 2000,
        nowUtcMs: DEC + 1002,
      }),
    ).toMatchObject({ status: "unavailable", reason: "invalid-input" });
    expect(
      store.recentInteractions({ actorKey: "actor", nowUtcMs: DEC + 1002 }),
    ).toMatchObject({ recentInteractions: 1 });
  });
  it("persists an overrun fence independently of a competing SQLite writer", () => {
    const f = fixture(1000), store = f.open();
    const held = reservation("overrun", 138);
    expect(store.reserve(held)).toMatchObject({status:"reserved"});
    const writer = new DatabaseSync(f.filePath);
    writer.exec("BEGIN IMMEDIATE");
    try {
      expect(store.settle({...held,dispatch:"attempted",accountedCostNanoUsd:139})).toMatchObject({status:"blocked"});
      expect(store.settle({...held,dispatch:"attempted",accountedCostNanoUsd:139})).toMatchObject({status:"blocked"});
      expect(statSync(f.filePath+".overrun").mode & 0o777).toBe(0o600);
    } finally { writer.exec("ROLLBACK"); writer.close(); }
    store.close();
    const reopened = f.open();
    expect(reopened.reserve(reservation("later",862))).toMatchObject({status:"unavailable",reason:"blocked"});
  });
  it("opens an existing consistent ledger without a startup write while a writer is busy", () => {
    const f = fixture(),
      first = f.open();
    first.close();
    const writer = new DatabaseSync(f.filePath);
    writer.exec("BEGIN IMMEDIATE");
    try {
      const observer = f.open();
      expect(observer.snapshot(DEC)).toMatchObject({
        status: "unavailable",
        reason: "store",
      });
    } finally {
      writer.exec("ROLLBACK");
      writer.close();
    }
    expect(f.open().snapshot(DEC)).toMatchObject({
      status: "ready",
      remainingNanoUsd: 100,
    });
  });
  it("reserves maximum cost atomically and never refreshes the allowance on redelivery", () => {
    const store = fixture().open();
    expect(store.reserve(reservation())).toMatchObject({ status: "reserved" });
    expect(store.reserve(reservation())).toMatchObject({ status: "duplicate" });
    expect(
      store.reserve({ ...reservation(), fingerprint: "changed" }),
    ).toMatchObject({ status: "conflict" });
    expect(store.reserve(reservation("distinct", 41))).toMatchObject({
      status: "unavailable",
      reason: "budget",
    });
    expect(store.reserve(reservation("distinct", 40))).toMatchObject({
      status: "reserved",
    });
    expect(store.snapshot(DEC)).toMatchObject({
      status: "ready",
      remainingNanoUsd: 0,
      outstandingNanoUsd: 100,
    });
  });
  it("settles exact usage or releases only a known not-started attempt", () => {
    const store = fixture().open();
    store.reserve(reservation());
    expect(
      store.settle({
        requestId: "one",
        fingerprint: "fingerprint-one",
        dispatch: "attempted",
        accountedCostNanoUsd: 25,
        nowUtcMs: DEC,
      }),
    ).toMatchObject({ status: "settled" });
    expect(store.snapshot(DEC)).toMatchObject({
      accountedNanoUsd: 25,
      outstandingNanoUsd: 0,
      remainingNanoUsd: 75,
    });
    expect(
      store.settle({
        requestId: "one",
        fingerprint: "fingerprint-one",
        dispatch: "attempted",
        accountedCostNanoUsd: 25,
        nowUtcMs: DEC,
      }),
    ).toMatchObject({ status: "duplicate" });
    expect(
      store.settle({
        requestId: "one",
        fingerprint: "fingerprint-one",
        dispatch: "attempted",
        accountedCostNanoUsd: 20,
        nowUtcMs: DEC,
      }),
    ).toMatchObject({ status: "conflict" });
    store.reserve(reservation("two", 75));
    expect(
      store.settle({
        requestId: "two",
        fingerprint: "fingerprint-two",
        dispatch: "not-started",
        nowUtcMs: DEC,
      }),
    ).toMatchObject({ status: "released" });
    expect(store.snapshot(DEC)).toMatchObject({ remainingNanoUsd: 75 });
  });
  it("keeps an uncertain dispatched call fully reserved across restart and month rollover", () => {
    const f = fixture(),
      store = f.open();
    store.reserve(reservation());
    expect(
      store.settle({
        requestId: "one",
        fingerprint: "fingerprint-one",
        dispatch: "attempted",
        nowUtcMs: DEC,
      }),
    ).toMatchObject({ status: "retained" });
    expect(
      store.settle({
        requestId: "one",
        fingerprint: "fingerprint-one",
        dispatch: "not-started",
        nowUtcMs: DEC,
      }),
    ).toMatchObject({ status: "conflict" });
    store.close();
    const restarted = f.open();
    expect(restarted.snapshot(JAN)).toMatchObject({
      month: "2027-01",
      outstandingNanoUsd: 60,
      remainingNanoUsd: 40,
    });
    expect(restarted.reserve(reservation("new-month", 41, JAN))).toMatchObject({
      status: "unavailable",
      reason: "budget",
    });
    expect(
      restarted.reserve({ ...reservation(), nowUtcMs: JAN }),
    ).toMatchObject({ status: "duplicate" });
  });
  it("preserves a committed reservation after its writer is forcibly terminated", async () => {
    const f = fixture(),
      bootstrap = f.open();
    bootstrap.close();
    const sourceUrl = new URL(
      "../src/node/actor-budget-sqlite.ts",
      import.meta.url,
    ).href;
    const code = `const {createSqliteActorBudgetStore}=await import(${JSON.stringify(sourceUrl)});const store=createSqliteActorBudgetStore(${JSON.stringify(f.options)});process.send({ready:true});process.on('message',()=>process.send(store.reserve(${JSON.stringify(reservation())})));`;
    const child = spawn(process.execPath, ["--input-type=module", "-e", code], {
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    children.push(child);
    const message = () =>
      new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(Error("Crash fixture did not respond")),
          10000,
        );
        child.once("message", (value) => {
          clearTimeout(timer);
          resolve(value);
        });
        child.once("error", (error) => {
          clearTimeout(timer);
          reject(error);
        });
        child.once("exit", () => {
          clearTimeout(timer);
          reject(Error("Crash fixture exited before response"));
        });
      });
    expect(await message()).toMatchObject({ ready: true });
    const committed = message();
    child.send("reserve");
    expect(await committed).toMatchObject({ status: "reserved" });
    const exit = once(child, "exit");
    child.kill("SIGKILL");
    await exit;
    expect(child.signalCode).toBe("SIGKILL");
    expect(f.open().snapshot(DEC)).toMatchObject({
      outstandingNanoUsd: 60,
      remainingNanoUsd: 40,
    });
  }, 15000);
  it("conservatively charges a late result in both its admission and completion months", () => {
    const store = fixture().open();
    store.reserve(reservation());
    expect(
      store.settle({
        requestId: "one",
        fingerprint: "fingerprint-one",
        dispatch: "attempted",
        accountedCostNanoUsd: 25,
        nowUtcMs: JAN,
      }),
    ).toMatchObject({ status: "settled" });
    expect(store.snapshot(JAN)).toMatchObject({
      accountedNanoUsd: 25,
      outstandingNanoUsd: 0,
      remainingNanoUsd: 75,
    });
    expect(store.reserve(reservation("january", 76, JAN))).toMatchObject({
      status: "unavailable",
      reason: "budget",
    });
    expect(store.snapshot(JAN + 32 * 86400000)).toMatchObject({
      month: "2027-02",
      accountedNanoUsd: 0,
      remainingNanoUsd: 100,
    });
  });
  it("does not grant a new monthly allowance for a reversed UTC clock or altered stored ceiling", () => {
    const f = fixture(),
      store = f.open();
    store.reserve(reservation());
    expect(store.reserve(reservation("backwards", 1, DEC - 1))).toMatchObject({
      status: "unavailable",
      reason: "clock",
    });
    expect(() =>
      createSqliteActorBudgetStore({ ...f.options, monthlyLimitNanoUsd: 1000 }),
    ).toThrow();
    expect(store.snapshot(DEC)).toMatchObject({ remainingNanoUsd: 40 });
  });
  it("fences future dispatch if actual accounting contradicts its reserved maximum", () => {
    const store = fixture().open();
    store.reserve(reservation());
    expect(
      store.settle({
        requestId: "one",
        fingerprint: "fingerprint-one",
        dispatch: "attempted",
        accountedCostNanoUsd: 61,
        nowUtcMs: DEC,
      }),
    ).toMatchObject({ status: "blocked" });
    expect(store.reserve(reservation("later", 1))).toMatchObject({
      status: "unavailable",
    });
    expect(store.snapshot(DEC)).toMatchObject({ status: "unavailable" });
  });
  it("records bounded qualifying occurrences without counting redelivery or trusting changed actors", () => {
    const store = fixture().open();
    store.reserve(reservation("durable-fence", 20));
    expect(
      store.observeInteraction({
        actorKey: "actor",
        occurrenceId: "first",
        occurredAtUtcMs: DEC,
        nowUtcMs: DEC,
      }),
    ).toMatchObject({ status: "recorded", recentInteractions: 1 });
    expect(
      store.observeInteraction({
        actorKey: "actor",
        occurrenceId: "first",
        occurredAtUtcMs: DEC,
        nowUtcMs: DEC,
      }),
    ).toMatchObject({ status: "duplicate", recentInteractions: 1 });
    expect(
      store.observeInteraction({
        actorKey: "other",
        occurrenceId: "first",
        occurredAtUtcMs: DEC,
        nowUtcMs: DEC,
      }),
    ).toMatchObject({ status: "conflict" });
    store.observeInteraction({
      actorKey: "actor",
      occurrenceId: "second",
      occurredAtUtcMs: DEC,
      nowUtcMs: DEC,
    });
    store.observeInteraction({
      actorKey: "actor",
      occurrenceId: "third",
      occurredAtUtcMs: DEC,
      nowUtcMs: DEC,
    });
    expect(
      store.recentInteractions({ actorKey: "actor", nowUtcMs: DEC }),
    ).toMatchObject({ status: "ready", recentInteractions: 3 });
    expect(
      store.observeInteraction({
        actorKey: "actor",
        occurrenceId: "fourth",
        occurredAtUtcMs: DEC,
        nowUtcMs: DEC,
      }),
    ).toMatchObject({ status: "unavailable", reason: "capacity" });
    expect(
      store.observeInteraction({
        actorKey: "actor",
        occurrenceId: "later",
        occurredAtUtcMs: DEC + 1001,
        nowUtcMs: DEC + 1001,
      }),
    ).toMatchObject({ status: "recorded", recentInteractions: 1 });
    expect(store.snapshot(DEC + 1001)).toMatchObject({
      outstandingNanoUsd: 20,
      remainingNanoUsd: 80,
    });
    expect(
      store.reserve(reservation("after-observation-prune", 80, DEC + 1001)),
    ).toMatchObject({ status: "reserved" });
  });
  it("keeps the actual SQLite file private and isolates project scopes", () => {
    const f = fixture(),
      first = f.open();
    first.reserve(reservation());
    expect(statSync(f.filePath).mode & 0o777).toBe(0o600);
    const second = createSqliteActorBudgetStore({
      ...f.options,
      projectScope: "another-project",
    });
    stores.push(second);
    expect(second.snapshot(DEC)).toMatchObject({ remainingNanoUsd: 100 });
    expect(second.reserve(reservation())).toMatchObject({ status: "reserved" });
    expect(first.snapshot(DEC)).toMatchObject({ remainingNanoUsd: 40 });
  });
  it("fails closed for bad money, unknown settlements, mismatched bindings and closed stores", () => {
    const store = fixture().open();
    for (const amount of [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])
      expect(store.reserve(reservation("invalid", amount))).toMatchObject({
        status: "unavailable",
      });
    expect(
      store.settle({
        requestId: "unknown",
        fingerprint: "unknown",
        dispatch: "not-started",
        nowUtcMs: DEC,
      }),
    ).toMatchObject({ status: "conflict" });
    store.reserve(reservation());
    expect(
      store.settle({
        requestId: "one",
        fingerprint: "wrong",
        dispatch: "not-started",
        nowUtcMs: DEC,
      }),
    ).toMatchObject({ status: "conflict" });
    store.close();
    expect(store.reserve(reservation("closed"))).toMatchObject({
      status: "unavailable",
    });
  });
  it("admits only one competing independent process and persists the original reservation", async () => {
    const f = fixture(),
      parent = f.open();
    parent.close();
    const sourceUrl = new URL(
      "../src/node/actor-budget-sqlite.ts",
      import.meta.url,
    ).href;
    const workers = ["writer-a", "writer-b"].map((requestId) => {
      const code = `const {createSqliteActorBudgetStore}=await import(${JSON.stringify(sourceUrl)});const store=createSqliteActorBudgetStore(${JSON.stringify(f.options)});process.send({ready:true});process.once('message',()=>{process.send(store.reserve(${JSON.stringify(reservation(requestId))}));store.close();process.disconnect();});`;
      const child = spawn(
        process.execPath,
        ["--input-type=module", "-e", code],
        { stdio: ["ignore", "pipe", "pipe", "ipc"] },
      );
      children.push(child);
      let diagnostics = "";
      child.stderr?.on("data", (chunk) => {
        if (diagnostics.length < 4096) diagnostics += String(chunk);
      });
      const messages: unknown[] = [];
      const ready = new Promise<void>((resolve, reject) => {
        child.once("error", reject);
        child.once("message", () => resolve());
        child.once("exit", () =>
          reject(
            Error("Independent writer exited before readiness: " + diagnostics),
          ),
        );
      });
      const result = new Promise<Record<string, unknown>>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(Error("Independent writer did not finish")),
          10000,
        );
        child.on("message", (message) => {
          messages.push(message);
          if (messages.length === 2) {
            clearTimeout(timer);
            resolve(message as Record<string, unknown>);
          }
        });
        child.once("error", reject);
        child.once("exit", (code) => {
          if (code !== 0) {
            clearTimeout(timer);
            reject(Error("Independent writer failed"));
          }
        });
      });
      const exit = new Promise<void>((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", (code) =>
          code === 0
            ? resolve()
            : reject(Error("Independent writer exited unsuccessfully")),
        );
      });
      return { child, ready, result, exit };
    });
    const done = Promise.all(
      workers.map(async (w) => {
        const [result] = await Promise.all([w.result, w.exit]);
        return result;
      }),
    );
    const [, results] = await Promise.all([
      Promise.all(workers.map((w) => w.ready)).then(() =>
        workers.forEach((w) => w.child.send("start")),
      ),
      done,
    ]);
    expect(results.filter((r) => r.status === "reserved")).toHaveLength(1);
    expect(results.filter((r) => r.status === "unavailable")).toHaveLength(1);
    const restarted = f.open();
    expect(restarted.snapshot(DEC)).toMatchObject({
      outstandingNanoUsd: 60,
      remainingNanoUsd: 40,
    });
  }, 15000);
});
