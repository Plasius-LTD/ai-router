export type AiActorModelCapability = "dialogue" | "speech";
/** Positive integer ordinal defined by the host, never calibrated confidence. */
export type AiActorModelQuality = number;
/** Reviewed host configuration. Availability and model-generated assertions do
 * not establish capability, price, fidelity or calibrated semantic confidence.
 */
export interface AiActorModelMetadata {
  readonly modelId: string;
  /** Host preference used only when qualified maximum costs are identical. */
  readonly priority?: number;
  readonly capabilities: readonly AiActorModelCapability[];
  readonly quality: AiActorModelQuality;
  readonly contextTokens: number;
  readonly maximumOutputTokens: number;
  readonly inputNanoUsdPerToken: number;
  readonly outputNanoUsdPerToken: number;
  readonly pricingRevision: string;
  readonly pricingExpiresAtUtcMs: number;
}
export interface AiActorModelRoutingInput {
  readonly enabled: boolean;
  readonly interaction: {
    readonly kind: AiActorModelCapability;
    readonly requiredQuality: AiActorModelQuality;
    readonly inputTokens: number;
    readonly maximumOutputTokens: number;
  };
  readonly models: readonly AiActorModelMetadata[];
  readonly availableModelIds: readonly string[];
  readonly nowUtcMs: number;
  /** Snapshot for selection only; a final atomic reservation must precede I/O. */
  readonly remainingBudgetNanoUsd: number;
}
export type AiActorModelRoute =
  | {
      readonly status: "selected";
      readonly modelId: string;
      readonly capability: AiActorModelCapability;
      readonly requiredQuality: AiActorModelQuality;
      readonly quality: AiActorModelQuality;
      readonly maximumCostNanoUsd: number;
      readonly pricingRevision: string;
    }
  | {
      readonly status: "local";
      readonly reason:
        | "disabled"
        | "no-qualified-model"
        | "budget"
        | "invalid-input";
    };
const nonnegative = (n: unknown): n is number =>
  Number.isSafeInteger(n) && (n as number) >= 0;
const positive = (n: unknown): n is number => nonnegative(n) && n > 0;
const quality = (n: unknown): n is AiActorModelQuality => positive(n);
const id = (s: unknown): s is string =>
  typeof s === "string" && s.length > 0 && s.length <= 256 && s.trim() === s;

/** Optional lowest-quote utility over explicit host requirements. This neither reserves budget nor
 * grants authority, executes gameplay or changes identity, memory or knowledge.
 */
export function selectActorModelRoute(
  input: AiActorModelRoutingInput,
): AiActorModelRoute {
  const local = (
    reason: Extract<AiActorModelRoute, { status: "local" }>["reason"],
  ): AiActorModelRoute => Object.freeze({ status: "local", reason });
  try {
    if (input.enabled !== true) return local("disabled");
    const interaction = input.interaction;
    if (
      !quality(interaction.requiredQuality) ||
      !["dialogue", "speech"].includes(interaction.kind) ||
      !nonnegative(interaction.inputTokens) ||
      !positive(interaction.maximumOutputTokens) ||
      interaction.maximumOutputTokens > 4096 ||
      !Number.isSafeInteger(
        interaction.inputTokens + interaction.maximumOutputTokens,
      ) ||
      !nonnegative(input.nowUtcMs) ||
      !nonnegative(input.remainingBudgetNanoUsd) ||
      !Array.isArray(input.models) ||
      input.models.length > 4096 ||
      !Array.isArray(input.availableModelIds) ||
      input.availableModelIds.length > 4096 ||
      !input.availableModelIds.every(id)
    )
      return local("invalid-input");
    const requiredQuality = interaction.requiredQuality;
    const available = new Set(input.availableModelIds);
    const occurrences = new Map<string, number>();
    for (const model of input.models)
      if (model && id(model.modelId))
        occurrences.set(
          model.modelId,
          (occurrences.get(model.modelId) ?? 0) + 1,
        );
    const candidates = input.models.flatMap((model) => {
      if (
        !model ||
        !id(model.modelId) ||
        (model.priority !== undefined && !nonnegative(model.priority)) ||
        occurrences.get(model.modelId) !== 1 ||
        !available.has(model.modelId) ||
        !Array.isArray(model.capabilities) ||
        !model.capabilities.includes(
          interaction.kind as AiActorModelCapability,
        ) ||
        !quality(model.quality) ||
        model.quality < requiredQuality ||
        !positive(model.contextTokens) ||
        model.contextTokens <
          interaction.inputTokens + interaction.maximumOutputTokens ||
        !positive(model.maximumOutputTokens) ||
        model.maximumOutputTokens < interaction.maximumOutputTokens ||
        !nonnegative(model.inputNanoUsdPerToken) ||
        !nonnegative(model.outputNanoUsdPerToken) ||
        !id(model.pricingRevision) ||
        !nonnegative(model.pricingExpiresAtUtcMs) ||
        model.pricingExpiresAtUtcMs <= input.nowUtcMs
      )
        return [];
      const maximumCostNanoUsd =
        interaction.inputTokens * model.inputNanoUsdPerToken +
        interaction.maximumOutputTokens * model.outputNanoUsdPerToken;
      if (!nonnegative(maximumCostNanoUsd)) return [];
      return [{ model, maximumCostNanoUsd }];
    });
    if (!candidates.length) return local("no-qualified-model");
    candidates.sort(
      (a, b) =>
        a.maximumCostNanoUsd - b.maximumCostNanoUsd ||
        (a.model.priority ?? Number.MAX_SAFE_INTEGER) -
          (b.model.priority ?? Number.MAX_SAFE_INTEGER) ||
        (a.model.modelId < b.model.modelId
          ? -1
          : a.model.modelId > b.model.modelId
            ? 1
            : 0),
    );
    const selected = candidates[0]!;
    if (selected.maximumCostNanoUsd > input.remainingBudgetNanoUsd)
      return local("budget");
    return Object.freeze({
      status: "selected",
      modelId: selected.model.modelId,
      capability: interaction.kind,
      requiredQuality,
      quality: selected.model.quality,
      maximumCostNanoUsd: selected.maximumCostNanoUsd,
      pricingRevision: selected.model.pricingRevision,
    });
  } catch {
    return local("invalid-input");
  }
}
