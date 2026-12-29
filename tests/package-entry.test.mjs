import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire, Module } from "node:module";
import { fileURLToPath } from "node:url";
import config from "../tsup.config.ts";

test("the evaluated build config produces portable root and interoperable Node ESM/CJS entries", async () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  assert.ok(config.entry.includes("src/index.ts"));
  assert.ok(config.entry.includes("src/node.ts"));
  assert.ok(config.entry.includes("src/budget-allowances.ts"));
  execFileSync("npm", ["run", "build"], {
    cwd: root,
    stdio: "pipe",
    timeout: 45000,
  });
  const packed = JSON.parse(execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {cwd:root,encoding:"utf8",stdio:["ignore","pipe","pipe"]}));
  const privatePaths = packed[0].files.map(file=>file.path).filter(file=>
    /(?:^|\/)(?:\.env(?:\.|$)|\.local(?:\/|$))|\.(?:sqlite(?:-wal|-shm)?|overrun)$|(?:^|\/)server\//i.test(file));
  assert.deepEqual(privatePaths,[],"Public archives must exclude environment, application and ledger files");
  const pkg = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  const require = createRequire(import.meta.url);
  const originalLoad = Module._load;
  try {
    Module._load = function (name, ...rest) {
      if (name === "node:sqlite") throw Error("Portable root imported SQLite");
      return originalLoad.call(this, name, ...rest);
    };
    assert.equal(
      typeof require("../" + pkg.exports["."].require).selectActorModelRoute,
      "function",
    );
    const portable = require("../" + pkg.exports["./allowances"].require);
    assert.equal(typeof portable.createMonthlyAllowanceLedger, "function");
    assert.equal(typeof portable.createFundedAllowance, "function");
  } finally {
    Module._load = originalLoad;
  }
  const esm = await import(
    new URL("../" + pkg.exports["./node"].import, import.meta.url).href
  );
  const cjs = require("../" + pkg.exports["./node"].require);
  const directory = mkdtempSync(join(tmpdir(), "actor-budget-exports-"));
  const stores = [];
  try {
    const options = {
      filePath: join(directory, "ledger.sqlite"),
      projectScope: "synthetic-project",
      monthlyLimitNanoUsd: 100,
    };
    const first = esm.createSqliteActorBudgetStore(options);
    stores.push(first);
    const second = cjs.createSqliteActorBudgetStore(options);
    stores.push(second);
    const nowUtcMs = Date.UTC(2026, 11, 25);
    assert.equal(
      first.reserve({
        requestId: "one",
        fingerprint: "opaque-fingerprint",
        maximumCostNanoUsd: 60,
        nowUtcMs,
      }).status,
      "reserved",
    );
    assert.equal(second.snapshot(nowUtcMs).remainingNanoUsd, 40);
    assert.equal(
      second.settle({
        requestId: "one",
        fingerprint: "opaque-fingerprint",
        dispatch: "attempted",
        accountedCostNanoUsd: 20,
        nowUtcMs,
      }).status,
      "settled",
    );
    assert.equal(first.snapshot(nowUtcMs).remainingNanoUsd, 80);
  } finally {
    for (const store of stores) store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
