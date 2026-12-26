import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { createSqliteActorBudgetStore } from "../src/node/actor-budget-sqlite.js";
import { createActorTextDispatcher } from "../src/node/actor-text-dispatcher.js";
import {selectActorModelRoute, type AiActorModelRoutingInput} from "../src/actor-model-routing.js";
import type {
  OpenAIResponsesTextRequest,
  OpenAIResponsesTextResult,
} from "@plasius/ai/openai-text";
const owned: Array<() => void> = [];
afterEach(() => {
  for (const close of owned.splice(0)) close();
  vi.useRealTimers();
});
function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "actor-dispatch-"));
  const store = createSqliteActorBudgetStore({
    filePath: join(directory, "budget.sqlite"),
    projectScope: "test-project",
    monthlyLimitNanoUsd: 100000,
  });
  owned.push(() => {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  let enabled = true;
  const client = {
    listModels: vi.fn(async () => ({
      status: "completed" as const,
      dispatch: "attempted" as const,
      modelIds: ["fixture-model"],
    })),
    countInputTokens: vi.fn(async () => ({
      status: "completed" as const,
      dispatch: "attempted" as const,
      model: "fixture-model",
      inputTokens: 10,
    })),
    completeText: vi.fn(
      async (
        _q: OpenAIResponsesTextRequest,
      ): Promise<OpenAIResponsesTextResult> => ({
        status: "completed",
        dispatch: "attempted",
        model: "fixture-model",
        text: "The lantern is lit.",
        usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      }),
    ),
  };
  const options = {
    store,
    client,
    chooseModel: (input: AiActorModelRoutingInput) => {
      const route=selectActorModelRoute(input);
      return route.status === "selected" ? route.modelId : undefined;
    },
    admit: () => enabled,
    nowUtcMs: () => 1000,
    models: () => [
      {
        modelId: "fixture-model",
        quality: 4 as const,
        capabilities: ["dialogue" as const],
        contextTokens: 10000,
        maximumOutputTokens: 4096,
        inputNanoUsdPerToken: 1,
        outputNanoUsdPerToken: 2,
        pricingRevision: "reviewed-1",
        pricingExpiresAtUtcMs: 100000,
      },
    ],
  };
  const request = () => ({
    requestId: "generation-one",
    actorKey: "character",
    requiredQuality: 1,
    maximumOutputTokens: 64,
    messages: [{ role: "user" as const, content: "Is the lantern lit?" }],
    deadlineAtMs: performance.now() + 250,
    signal: new AbortController().signal,
  });
  return {
    directory,
    store,
    client,
    options,
    request,
    dispatcher: createActorTextDispatcher(options),
    disable() {
      enabled = false;
    },
  };
}
describe("bounded actor text dispatch", () => {
  it("counts, requotes and reserves the exact request before generation then accounts verified usage", async () => {
    const s = fixture();
    s.client.completeText.mockImplementation(async (q) => {
      expect(s.store.snapshot(1000)).toMatchObject({ outstandingNanoUsd: 138 });
      expect(q.model).toBe("fixture-model");
      return {
        status: "completed",
        dispatch: "attempted",
        model: q.model,
        text: "The lantern is lit.",
        usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      };
    });
    expect(await s.dispatcher.execute(s.request())).toMatchObject({
      status: "completed",
      model: "fixture-model",
      text: "The lantern is lit.",
      accountedCostNanoUsd: 20,
    });
    expect(s.store.snapshot(1000)).toMatchObject({
      accountedNanoUsd: 20,
      outstandingNanoUsd: 0,
    });
    expect(s.client.completeText).toHaveBeenCalledTimes(1);
  });
  it("does not infer qualifying observations or redispatch the same model request", async () => {
    const s = fixture();
    await s.dispatcher.execute(s.request());
    expect(await s.dispatcher.execute(s.request())).toMatchObject({
      status: "local",
      reason: "duplicate",
    });
    await s.dispatcher.execute({ ...s.request(), requestId: "generation-two" });
    expect(s.client.completeText).toHaveBeenCalledTimes(2);
    expect(
      s.store.recentInteractions({ actorKey: "character", nowUtcMs: 1000 }),
    ).toMatchObject({ recentInteractions: 0 });
    expect(s.client.listModels).toHaveBeenCalledTimes(1);
  });
  it("cannot dispatch without explicit host admission or a model-choice callback", async () => {
    const s=fixture();s.disable();
    expect(await s.dispatcher.execute(s.request())).toMatchObject({status:"local",reason:"disabled"});
    expect(s.client.listModels).not.toHaveBeenCalled();
    expect(s.client.completeText).not.toHaveBeenCalled();
    expect(()=>createActorTextDispatcher({...s.options,chooseModel:undefined as never})).toThrow(/host model choice/i);
  });
  it("honours a qualified non-cheapest host choice without substituting its own policy", async () => {
    const s=fixture();
    const dispatcher=createActorTextDispatcher({...s.options,models:()=>[{...s.options.models()[0]!,modelId:"cheaper",inputNanoUsdPerToken:0,outputNanoUsdPerToken:0},...s.options.models()],chooseModel:()=>"fixture-model"});
    s.client.listModels.mockResolvedValue({status:"completed",dispatch:"attempted",modelIds:["cheaper","fixture-model"]});
    expect(await dispatcher.execute(s.request())).toMatchObject({status:"completed",model:"fixture-model"});
    expect(s.client.completeText.mock.calls[0]?.[0].model).toBe("fixture-model");
  });
  it("isolates the engine metadata and requirements from mutations inside host selection", async () => {
    const s=fixture();
    const dispatcher=createActorTextDispatcher({...s.options,chooseModel:input=>{
      (input.models[0] as {inputNanoUsdPerToken:number}).inputNanoUsdPerToken=0;
      (input.interaction as {requiredQuality:number}).requiredQuality=999;
      return "fixture-model";
    }});
    expect(await dispatcher.execute(s.request())).toMatchObject({status:"completed",accountedCostNanoUsd:20});
    expect(s.store.snapshot(1000)).toMatchObject({accountedNanoUsd:20});
  });
  it("rejects an unavailable chosen model and missing quality before inference", async () => {
    const s=fixture();
    const dispatcher=createActorTextDispatcher({...s.options,chooseModel:()=>"unavailable"});
    expect(await dispatcher.execute(s.request())).toMatchObject({status:"local"});
    expect(await s.dispatcher.execute({...s.request(),requiredQuality:undefined as never})).toMatchObject({status:"local",reason:"invalid-input"});
    expect(s.client.completeText).not.toHaveBeenCalled();
  });
  it("rechecks admission and preserves immutable counted messages", async () => {
    const s = fixture(),
      input = s.request();
    s.client.countInputTokens.mockImplementation(async () => {
      input.messages[0]!.content = "substituted";
      return {
        status: "completed",
        dispatch: "attempted",
        model: "fixture-model",
        inputTokens: 10,
      };
    });
    await s.dispatcher.execute(input);
    expect(s.client.completeText.mock.calls[0]?.[0].messages[0]?.content).toBe(
      "Is the lantern lit?",
    );
    const next = fixture();
    next.client.countInputTokens.mockImplementation(async () => {
      next.disable();
      return {
        status: "completed",
        dispatch: "attempted",
        model: "fixture-model",
        inputTokens: 10,
      };
    });
    expect(await next.dispatcher.execute(next.request())).toMatchObject({
      status: "local",
      reason: "disabled",
    });
    expect(next.client.completeText).not.toHaveBeenCalled();
    expect(next.store.snapshot(1000)).toMatchObject({ outstandingNanoUsd: 0 });
  });
  it("rechecks current admission before sending the prompt to token counting", async () => {
    const s = fixture();
    s.client.listModels.mockImplementation(async () => {
      s.disable();
      return { status: "completed", dispatch: "attempted", modelIds: ["fixture-model"] };
    });
    expect(await s.dispatcher.execute(s.request())).toMatchObject({status:"local",reason:"disabled"});
    expect(s.client.countInputTokens).not.toHaveBeenCalled();
    expect(s.client.completeText).not.toHaveBeenCalled();
  });
  it("retains attempted failures but releases a known not-started invocation", async () => {
    for (const dispatch of ["attempted", "not-started"] as const) {
      const s = fixture();
      s.client.completeText.mockResolvedValue({
        status: "unavailable",
        dispatch,
        reason: "transport",
      });
      expect(await s.dispatcher.execute(s.request())).toMatchObject({
        status: "local",
      });
      expect(s.store.snapshot(1000)).toMatchObject({
        outstandingNanoUsd: dispatch === "attempted" ? 138 : 0,
      });
    }
  });
  it("durably fences further admission when valid usage exceeds the reservation", async () => {
    for (const usage of [{ inputTokens: 11, outputTokens: 64, totalTokens: 75 }, { inputTokens: 10, outputTokens: 65, totalTokens: 75 }]) {
      const s = fixture();
      s.client.completeText.mockResolvedValue({status:"completed",dispatch:"attempted",model:"fixture-model",text:"fixture",usage});
      expect(await s.dispatcher.execute(s.request())).toMatchObject({status:"local"});
      expect(s.store.snapshot(1000)).toMatchObject({status:"unavailable",reason:"blocked"});
      expect(s.store.reserve({requestId:"later",fingerprint:"later",maximumCostNanoUsd:1,nowUtcMs:1000})).toMatchObject({status:"unavailable",reason:"blocked"});
      expect(await s.dispatcher.execute({...s.request(),requestId:"later-generation"})).toMatchObject({status:"local"});
      expect(s.client.completeText).toHaveBeenCalledTimes(1);
      s.store.close();
      const reopened = createSqliteActorBudgetStore({filePath:join(s.directory,"budget.sqlite"),projectScope:"test-project",monthlyLimitNanoUsd:100000});
      try { expect(reopened.snapshot(1000)).toMatchObject({status:"unavailable",reason:"blocked"}); }
      finally { reopened.close(); }
    }
  });
  it("keeps a reported overrun fenced when another SQLite writer prevents settlement", async () => {
    const s = fixture(), writer = new DatabaseSync(join(s.directory,"budget.sqlite"));
    s.client.completeText.mockImplementation(async () => {
      writer.exec("BEGIN IMMEDIATE");
      return {status:"completed",dispatch:"attempted",model:"fixture-model",text:"fixture",usage:{inputTokens:11,outputTokens:64,totalTokens:75}};
    });
    try {
      expect(await s.dispatcher.execute(s.request())).toMatchObject({status:"local",reason:"accounting"});
      expect(s.store.snapshot(1000)).toMatchObject({status:"unavailable",reason:"blocked"});
    } finally { writer.exec("ROLLBACK"); writer.close(); }
    s.store.close();
    const reopened=createSqliteActorBudgetStore({filePath:join(s.directory,"budget.sqlite"),projectScope:"test-project",monthlyLimitNanoUsd:100000});
    try { expect(reopened.reserve({requestId:"later",fingerprint:"later",maximumCostNanoUsd:99862,nowUtcMs:1000})).toMatchObject({status:"unavailable",reason:"blocked"}); }
    finally { reopened.close(); }
  });
  it("rejects invalid usage without releasing its attempted reservation", async () => {
    const s = fixture();
    s.client.completeText.mockResolvedValue({
      status: "completed",
      dispatch: "attempted",
      model: "fixture-model",
      text: "fixture",
      usage: { inputTokens: 10, outputTokens: -1, totalTokens: 9 },
    });
    expect(await s.dispatcher.execute(s.request())).toMatchObject({
      status: "local",
      reason: "usage",
    });
    expect(s.store.snapshot(1000)).toMatchObject({
      outstandingNanoUsd: 138,
      accountedNanoUsd: 0,
    });
  });
  it("stops on expired prices, exhausted budget and already cancelled inputs", async () => {
    const s = fixture(),
      aborted = new AbortController();
    aborted.abort();
    expect(
      await s.dispatcher.execute({ ...s.request(), signal: aborted.signal }),
    ).toMatchObject({ status: "local", reason: "cancelled" });
    expect(s.client.listModels).not.toHaveBeenCalled();
    const stale = createActorTextDispatcher({
      ...s.options,
      models: () =>
        s.options.models().map((m) => ({ ...m, pricingExpiresAtUtcMs: 1000 })),
    });
    expect(await stale.execute(s.request())).toMatchObject({
      status: "local",
      reason: "no-qualified-model",
    });
    s.store.reserve({
      requestId: "other-work",
      fingerprint: "other-fingerprint",
      maximumCostNanoUsd: 100000,
      nowUtcMs: 1000,
    });
    expect(await s.dispatcher.execute(s.request())).toMatchObject({
      status: "local",
      reason: "budget",
    });
    expect(s.client.completeText).not.toHaveBeenCalled();
  });
  it("bounds a stalled count and cannot dispatch later after its original deadline", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const s = fixture();
    let resolve!: (
      value: Awaited<ReturnType<typeof s.client.countInputTokens>>,
    ) => void;
    s.client.countInputTokens.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const pending = s.dispatcher.execute({
      ...s.request(),
      deadlineAtMs: performance.now() + 25,
    });
    await vi.advanceTimersByTimeAsync(25);
    expect(await pending).toMatchObject({
      status: "local",
      reason: "deadline",
    });
    resolve({
      status: "completed",
      dispatch: "attempted",
      model: "fixture-model",
      inputTokens: 10,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(s.client.completeText).not.toHaveBeenCalled();
    expect(s.store.snapshot(1000)).toMatchObject({ outstandingNanoUsd: 0 });
    expect(vi.getTimerCount()).toBe(0);
  });
});
