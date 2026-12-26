import { createHash } from "node:crypto";
import type {
  createOpenAIResponsesClient,
  OpenAITextMessage,
  OpenAIResponsesTextResult,
} from "@plasius/ai/openai-text";
import {
  selectActorModelRoute,
  type AiActorModelMetadata,
  type AiActorModelRoutingInput,
  type AiActorModelRoutingPolicy,
} from "../actor-model-routing.js";
import type { createSqliteActorBudgetStore } from "./actor-budget-sqlite.js";

export interface ActorTextDispatchRequest {
  readonly requestId: string;
  readonly occurrenceId: string;
  readonly occurredAtUtcMs: number;
  readonly actorKey: string;
  readonly importance: AiActorModelRoutingInput["actor"]["importance"];
  readonly kind: "dialogue" | "action" | "ambient";
  readonly complexity: AiActorModelRoutingInput["interaction"]["complexity"];
  readonly messages: readonly OpenAITextMessage[];
  readonly maximumOutputTokens: number;
  readonly deadlineAtMs: number;
  readonly signal: AbortSignal;
}
export interface ActorTextDispatcherOptions {
  readonly store: ReturnType<typeof createSqliteActorBudgetStore>;
  readonly client: ReturnType<typeof createOpenAIResponsesClient>;
  readonly models: () => readonly AiActorModelMetadata[];
  /** Synchronous trusted host admission, rechecked before I/O and delivery. */
  readonly admit: () => boolean;
  readonly nowUtcMs?: () => number;
  readonly now?: () => number;
  readonly availabilityTtlMs?: number;
  readonly policy?: Partial<AiActorModelRoutingPolicy>;
}
export type ActorTextDispatchResult =
  | {
      readonly status: "completed";
      readonly model: string;
      readonly text: string;
      readonly usage: Extract<
        OpenAIResponsesTextResult,
        { status: "completed" }
      >["usage"];
      readonly accountedCostNanoUsd: number;
    }
  | { readonly status: "local"; readonly reason: string };
class Stopped extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

/** Public host-side orchestration. The host supplies authenticated actor views,
 * reviewed prices and rollout authority; no private game needs a generic copy.
 * Selection, exact counting, requote, reservation and generation share ONE
 * original deadline. Late accounting may settle accepted work, never redispatch.
 */
export function createActorTextDispatcher(options: ActorTextDispatcherOptions) {
  options = Object.freeze({
    ...options,
    models: options.models.bind(options),
    admit: options.admit.bind(options),
    policy: options.policy ? Object.freeze({ ...options.policy }) : undefined,
    store: Object.freeze({
      snapshot: options.store.snapshot.bind(options.store),
      reserve: options.store.reserve.bind(options.store),
      settle: options.store.settle.bind(options.store),
      observeInteraction: options.store.observeInteraction.bind(options.store),
      recentInteractions: options.store.recentInteractions.bind(options.store),
      close: options.store.close.bind(options.store),
    }),
    client: Object.freeze({
      listModels: options.client.listModels.bind(options.client),
      countInputTokens: options.client.countInputTokens.bind(options.client),
      completeText: options.client.completeText.bind(options.client),
    }),
  });
  const now = options.now ?? (() => performance.now()),
    utc = options.nowUtcMs ?? (() => Date.now());
  const ttl = options.availabilityTtlMs ?? 300000;
  if (!Number.isSafeInteger(ttl) || ttl < 1 || ttl > 86400000)
    throw Error("Invalid actor availability cache lifetime");
  let availability: readonly string[] | undefined,
    availableAt = 0;
  const local = (reason: string): ActorTextDispatchResult =>
    Object.freeze({ status: "local", reason });
  return Object.freeze({
    async execute(
      input: ActorTextDispatchRequest,
    ): Promise<ActorTextDispatchResult> {
      let timer: ReturnType<typeof setTimeout> | undefined,
        detach = () => {};
      const controller = new AbortController();
      let reservation: { requestId: string; fingerprint: string } | undefined,
        invoked = false;
      try {
        const request = Object.freeze({
          ...input,
          messages: Object.freeze(
            structuredClone(input.messages).map((message) =>
              Object.freeze(message),
            ),
          ),
        });
        const start = now(),
          deadline = request.deadlineAtMs,
          original = request.signal;
        const check = () => {
          if (original.aborted || controller.signal.aborted)
            throw new Stopped(original.aborted ? "cancelled" : "deadline");
          const current = now();
          if (
            !Number.isFinite(current) ||
            current < start ||
            current >= deadline
          )
            throw new Stopped("deadline");
        };
        if (
          !original ||
          typeof original.addEventListener !== "function" ||
          typeof original.removeEventListener !== "function" ||
          !Number.isFinite(start) ||
          !Number.isFinite(deadline) ||
          deadline - start > 120000
        )
          return local("invalid-input");
        check();
        if (request.kind !== "dialogue")
          return local("unsupported-interaction");
        if (!options.admit()) return local("disabled");
        const stopped = new Promise<ActorTextDispatchResult>((resolve) => {
          const stop = (reason: string) => {
            controller.abort();
            resolve(local(reason));
          };
          const abort = () => stop("cancelled");
          original.addEventListener("abort", abort, { once: true });
          detach = () => original.removeEventListener("abort", abort);
          timer = setTimeout(
            () => stop("deadline"),
            Math.max(1, deadline - now()),
          );
        });
        const context = Object.freeze({
          signal: controller.signal,
          deadlineAtMs: deadline,
        });
        const work = async (): Promise<ActorTextDispatchResult> => {
          try {
            check();
            const observation = options.store.observeInteraction({
              actorKey: request.actorKey,
              occurrenceId: request.occurrenceId,
              occurredAtUtcMs: request.occurredAtUtcMs,
              nowUtcMs: utc(),
            });
            if (
              observation.status !== "recorded" &&
              observation.status !== "duplicate"
            )
              return local("observation");
            if (
              !availability ||
              now() < availableAt ||
              now() - availableAt >= ttl
            ) {
              const found = await options.client.listModels(context);
              check();
              if (found.status !== "completed" || found.modelIds.length > 4096)
                return local("availability");
              availability = Object.freeze([...found.modelIds]);
              availableAt = now();
            }
            const models = structuredClone(options.models());
            const snapshot = options.store.snapshot(utc());
            if (snapshot.status !== "ready") return local("budget-store");
            const routeInput: AiActorModelRoutingInput = {
              enabled: true,
              actor: {
                importance: request.importance,
                recentInteractions: observation.recentInteractions,
              },
              interaction: {
                kind: "dialogue",
                complexity: request.complexity,
                inputTokens:
                  new TextEncoder().encode(JSON.stringify(request.messages))
                    .byteLength + 512,
                maximumOutputTokens: request.maximumOutputTokens,
              },
              models,
              availableModelIds: availability,
              remainingBudgetNanoUsd: snapshot.remainingNanoUsd,
              nowUtcMs: utc(),
              policy: options.policy,
            };
            const initial = selectActorModelRoute(routeInput);
            if (initial.status !== "selected") return local(initial.reason);
            const modelRequest = Object.freeze({
              ...context,
              model: initial.modelId,
              messages: request.messages,
              maximumOutputTokens: request.maximumOutputTokens,
            });
            check();
            if (!options.admit()) return local("disabled");
            const counted = await options.client.countInputTokens(modelRequest);
            check();
            if (
              counted.status !== "completed" ||
              counted.model !== initial.modelId
            )
              return local("token-count");
            if (!options.admit()) return local("disabled");
            const latest = options.store.snapshot(utc());
            if (latest.status !== "ready") return local("budget-store");
            const selected = models.find(
              (model) => model.modelId === initial.modelId,
            )!;
            const quote = selectActorModelRoute({
              ...routeInput,
              models: [selected],
              availableModelIds: [selected.modelId],
              interaction: {
                ...routeInput.interaction,
                inputTokens: counted.inputTokens,
              },
              nowUtcMs: utc(),
              remainingBudgetNanoUsd: latest.remainingNanoUsd,
            });
            if (quote.status !== "selected") return local(quote.reason);
            const fingerprint = createHash("sha256")
              .update(
                JSON.stringify({
                  actor: request.actorKey,
                  model: modelRequest.model,
                  messages: request.messages,
                  output: request.maximumOutputTokens,
                  count: counted.inputTokens,
                  pricingRevision: quote.pricingRevision,
                }),
              )
              .digest("hex");
            check();
            const reserved = options.store.reserve({
              requestId: request.requestId,
              fingerprint,
              maximumCostNanoUsd: quote.maximumCostNanoUsd,
              nowUtcMs: utc(),
            });
            if (reserved.status !== "reserved")
              return local(
                reserved.status === "duplicate" ? "duplicate" : "budget",
              );
            reservation = { requestId: request.requestId, fingerprint };
            check();
            if (!options.admit()) {
              options.store.settle({
                ...reservation,
                dispatch: "not-started",
                nowUtcMs: utc(),
              });
              reservation = undefined;
              return local("disabled");
            }
            invoked = true;
            const result = await options.client.completeText(modelRequest);
            if (result.status !== "completed") {
              options.store.settle({
                ...reservation,
                dispatch: result.dispatch,
                nowUtcMs: utc(),
              });
              reservation = undefined;
              return local("provider");
            }
            const cost =
              result.usage.inputTokens * selected.inputNanoUsdPerToken +
              result.usage.outputTokens * selected.outputNanoUsdPerToken;
            const validUsage =
              [
                result.usage.inputTokens,
                result.usage.outputTokens,
                result.usage.totalTokens,
              ].every((n) => Number.isSafeInteger(n) && n >= 0) &&
              result.usage.totalTokens ===
                result.usage.inputTokens + result.usage.outputTokens;
            if (
              validUsage &&
              Number.isSafeInteger(cost) &&
              cost > quote.maximumCostNanoUsd
            ) {
              options.store.settle({
                ...reservation,
                dispatch: "attempted",
                accountedCostNanoUsd: cost,
                nowUtcMs: utc(),
              });
              reservation = undefined;
              return local("accounting");
            }
            if (
              result.model !== modelRequest.model ||
              typeof result.text !== "string" ||
              !result.text.trim() ||
              result.text.length > 12000 ||
              !validUsage ||
              result.usage.inputTokens !== counted.inputTokens ||
              !Number.isSafeInteger(cost) ||
              cost < 0 ||
              result.usage.outputTokens > request.maximumOutputTokens
            ) {
              options.store.settle({
                ...reservation,
                dispatch: "attempted",
                nowUtcMs: utc(),
              });
              reservation = undefined;
              return local("usage");
            }
            const settlement = options.store.settle({
              ...reservation,
              dispatch: "attempted",
              accountedCostNanoUsd: cost,
              nowUtcMs: utc(),
            });
            reservation = undefined;
            if (
              settlement.status === "blocked" ||
              settlement.status === "conflict"
            )
              return local("accounting");
            check();
            if (!options.admit()) return local("disabled");
            return Object.freeze({
              status: "completed",
              text: result.text,
              model: result.model,
              usage: Object.freeze({ ...result.usage }),
              accountedCostNanoUsd: cost,
            });
          } catch (error) {
            if (reservation) {
              options.store.settle({
                ...reservation,
                dispatch: invoked ? "attempted" : "not-started",
                nowUtcMs: utc(),
              });
              reservation = undefined;
            }
            return local(error instanceof Stopped ? error.reason : "provider");
          }
        };
        return await Promise.race([work(), stopped]);
      } catch (error) {
        return local(error instanceof Stopped ? error.reason : "invalid-input");
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        detach();
        controller.abort();
      }
    },
  });
}
