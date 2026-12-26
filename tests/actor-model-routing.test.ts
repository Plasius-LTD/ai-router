import { describe, expect, it } from "vitest";
import {
  selectActorModelRoute,
  type AiActorModelMetadata,
} from "../src/actor-model-routing.js";

const models: AiActorModelMetadata[] = [1, 2, 3, 4].map((quality) => ({
  modelId: "model-" + quality,
  capabilities: ["dialogue"],
  quality: quality as 1 | 2 | 3 | 4,
  contextTokens: 8192,
  maximumOutputTokens: 1024,
  inputNanoUsdPerToken: quality * 100,
  outputNanoUsdPerToken: quality * 500,
  pricingRevision: "reviewed-prices-1",
  pricingExpiresAtUtcMs: 2000,
}));
const input = () => ({
  enabled: true,
  interaction: {
    kind: "dialogue" as const,
    requiredQuality: 1,
    inputTokens: 100,
    maximumOutputTokens: 128,
  },
  models,
  availableModelIds: models.map((m) => m.modelId),
  nowUtcMs: 1000,
  remainingBudgetNanoUsd: 1_000_000,
});

describe("automatic actor model selection", () => {
  it("uses explicit host requirements, including bands beyond any fixed site scale", () => {
    const request = input();
    expect(selectActorModelRoute(request)).toMatchObject({status:"selected",modelId:"model-1",requiredQuality:1,maximumCostNanoUsd:74000});
    expect(selectActorModelRoute({...request,interaction:{...request.interaction,requiredQuality:3}})).toMatchObject({status:"selected",modelId:"model-3"});
    expect(selectActorModelRoute({...request,interaction:{...request.interaction,requiredQuality:7},models:[{...models[0]!,quality:7}]})).toMatchObject({status:"selected",modelId:"model-1",requiredQuality:7});
  });
  it("never supplies a default quality requirement", () => {
    const request=input();
    expect(selectActorModelRoute({...request,interaction:{...request.interaction,requiredQuality:undefined as unknown as number}})).toMatchObject({status:"local",reason:"invalid-input"});
  });
  it("allows all suitable available models rather than a fixed preferred provider model", () => {
    const request = input();
    const extra: AiActorModelMetadata = {
      ...models[0]!,
      modelId: "new-reviewed-model",
      inputNanoUsdPerToken: 1,
      outputNanoUsdPerToken: 1,
    };
    expect(
      selectActorModelRoute({
        ...request,
        models: [...models, extra],
        availableModelIds: [...request.availableModelIds, extra.modelId],
      }),
    ).toMatchObject({ status: "selected", modelId: extra.modelId });
    expect(
      selectActorModelRoute({
        ...request,
        availableModelIds: ["unpriced-account-model"],
      }),
    ).toMatchObject({ status: "local" });
  });
  it("uses stable lexical tie-breaking and rejects ambiguous catalogue identities", () => {
    const request = input();
    const same = { ...models[0]! };
    const tied = [
      { ...same, modelId: "a-model" },
      { ...same, modelId: "A-model" },
    ];
    for (const order of [tied, [...tied].reverse()])
      expect(
        selectActorModelRoute({
          ...request,
          models: order,
          availableModelIds: tied.map((m) => m.modelId),
        }),
      ).toMatchObject({ status: "selected", modelId: "A-model" });
    expect(
      selectActorModelRoute({
        ...request,
        models: [same, { ...same, outputNanoUsdPerToken: 1 }],
      }),
    ).toMatchObject({ status: "local", reason: "no-qualified-model" });
  });
  it("prefers the configured newer model when qualified costs are identical", () => {
    const request = input();
    const tied = [{ ...models[0]!, modelId: "a-older", priority: 2 }, { ...models[0]!, modelId: "z-newer", priority: 1 }];
    expect(selectActorModelRoute({ ...request, models: tied, availableModelIds: tied.map((m) => m.modelId) })).toMatchObject({ status: "selected", modelId: "z-newer" });
  });
  it("validates capability without adding application authority or mutating inputs", () => {
    const request=input(), before=structuredClone(request);
    expect(selectActorModelRoute({...request,interaction:{...request.interaction,kind:"unsupported" as never}})).toMatchObject({status:"local",reason:"invalid-input"});
    expect(JSON.stringify(selectActorModelRoute(request))).not.toMatch(/confidence|memory|knowledge|authority/);
    expect(request).toEqual(before);
  });
  it("retains exact budget ceilings with no paid escalation or downgrade to an unsuitable model", () => {
    const request = input();
    expect(
      selectActorModelRoute({ ...request, remainingBudgetNanoUsd: 74000 }),
    ).toMatchObject({ status: "selected", maximumCostNanoUsd: 74000 });
    expect(
      selectActorModelRoute({ ...request, remainingBudgetNanoUsd: 73999 }),
    ).toMatchObject({ status: "local", reason: "budget" });
    expect(
      selectActorModelRoute({
        ...request,
        interaction: { ...request.interaction, requiredQuality: 3 },
        remainingBudgetNanoUsd: 74000,
      }),
    ).toMatchObject({ status: "local", reason: "budget" });
  });
  it("requires qualified fresh metadata, availability, context and output support", () => {
    const request = input();
    for (const model of [
      { ...models[0]!, pricingExpiresAtUtcMs: 1000 },
      { ...models[0]!, inputNanoUsdPerToken: -1 },
      { ...models[0]!, outputNanoUsdPerToken: Number.NaN },
      { ...models[0]!, contextTokens: 200 },
      { ...models[0]!, maximumOutputTokens: 127 },
      { ...models[0]!, capabilities: ["speech" as const] },
      { ...models[0]!, pricingRevision: "" },
      { ...models[0]!, priority: -1 },
      { ...models[0]!, priority: Number.NaN },
    ])
      expect(
        selectActorModelRoute({ ...request, models: [model] }),
      ).toMatchObject({ status: "local" });
  });
  it("keeps disabled admission local", () => {
    expect(selectActorModelRoute({...input(),enabled:false})).toMatchObject({status:"local",reason:"disabled"});
  });
  it("keeps capability-specific speech selection separate from dialogue", () => {
    const request = input(),
      speech = {
        ...models[1]!,
        modelId: "speech-model",
        capabilities: ["speech" as const],
      };
    expect(
      selectActorModelRoute({
        ...request,
        interaction: { ...request.interaction, kind: "speech" },
        models: [...models, speech],
        availableModelIds: [...request.availableModelIds, speech.modelId],
      }),
    ).toMatchObject({
      status: "selected",
      modelId: speech.modelId,
      capability: "speech",
    });
  });
  it("fails closed for malformed requirements, count, money and overflow inputs", () => {
    const request = input();
    for (const change of [
      { remainingBudgetNanoUsd: -1 },
      { remainingBudgetNanoUsd: Number.MAX_SAFE_INTEGER + 1 },
      { nowUtcMs: Number.NaN },
      { interaction: { ...request.interaction, requiredQuality: 0 } },
      { interaction: { ...request.interaction, requiredQuality: Number.NaN } },
      { interaction: { ...request.interaction, inputTokens: 1.5 } },
      { interaction: { ...request.interaction, maximumOutputTokens: 0 } },
    ])
      expect(selectActorModelRoute({ ...request, ...change })).toMatchObject({
        status: "local",
        reason: "invalid-input",
      });
    expect(
      selectActorModelRoute({
        ...request,
        models: [
          { ...models[0]!, inputNanoUsdPerToken: Number.MAX_SAFE_INTEGER },
        ],
      }),
    ).toMatchObject({ status: "local" });
  });
});
