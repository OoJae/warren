// The language-model brain, through the Anthropic SDK. One Messages request
// per decision: the cached system prompt (the character and its rules), the
// observation fenced as data, and a JSON schema for the answer
// (output_config.format). It does not see its own earlier conversation,
// only its recent commands, replies and travelogue, so every request is
// small and the prompt cannot grow without bound.
//
// Whatever it returns is only a proposal: the loop validates it against
// the allowlist before anything is signed. When the model declines
// (stop_reason "refusal"), runs out of tokens, answers something that is
// not the schema, or the API fails, the scripted brain decides this turn
// instead. An authentication or permission failure turns the model off for
// the rest of the run.

import Anthropic from "@anthropic-ai/sdk";

import type { BrainConfig } from "../config.ts";
import type { Observation } from "../observe.ts";
import { DECISION_SCHEMA, systemPrompt, userPrompt } from "./prompt.ts";
import type { Brain, Decision, Persona } from "./types.ts";

export type CreateParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
export type Message = Anthropic.Beta.Messages.BetaMessage;
export type CreateFn = (params: CreateParams) => Promise<Message>;

/** Models that take server-side refusal fallbacks ("default" routes by refusal category). */
const FALLBACK_MODELS = /^claude-(opus-5-5|opus-5|sonnet-5-5|fable-5(-[12])?|mythos-5(-[12])?)$/u;

export interface Usage {
  readonly model: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly stopReason: string;
}

export interface ClaudeBrainOptions {
  readonly create: CreateFn;
  readonly config: BrainConfig;
  readonly persona: Persona;
  /** Decides when the model cannot. */
  readonly fallback: Brain;
  readonly onUsage?: (u: Usage) => void;
  readonly onError?: (reason: string) => void;
}

/** The request for one decision (exported so tests can check its shape). */
export function requestFor(obs: Observation, config: BrainConfig, persona: Persona): CreateParams {
  const withFallbacks = config.fallbacks && FALLBACK_MODELS.test(config.model);
  return {
    model: config.model,
    max_tokens: config.maxTokens,
    system: [{ type: "text", text: systemPrompt(persona), cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: userPrompt(obs) }],
    output_config: { effort: config.effort, format: { type: "json_schema", schema: DECISION_SCHEMA } },
    ...(withFallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
  };
}

/** The decision in a response, or why there is none. */
export function decisionOf(msg: Message): { decision: { command: string; note: string } } | { reason: string } {
  if (msg.stop_reason === "refusal") return { reason: `the model declined (${msg.stop_details?.category ?? "no category"})` };
  if (msg.stop_reason === "max_tokens") return { reason: "the model ran out of tokens" };
  const block = msg.content.find((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === "text");
  if (!block) return { reason: "no text in the response" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(block.text);
  } catch {
    return { reason: "the response is not JSON" };
  }
  const o = parsed as { command?: unknown; travelogue?: unknown } | null;
  if (typeof o?.command !== "string" || typeof o.travelogue !== "string") return { reason: "the response does not match the schema" };
  return { decision: { command: o.command, note: o.travelogue.slice(0, 280) } };
}

function errorReason(e: unknown): { reason: string; fatal: boolean } {
  if (e instanceof Anthropic.AuthenticationError) return { reason: "authentication failed (check ANTHROPIC_API_KEY)", fatal: true };
  if (e instanceof Anthropic.PermissionDeniedError) return { reason: "permission denied for this model", fatal: true };
  if (e instanceof Anthropic.NotFoundError) return { reason: "model not found (check RESIDENT_MODEL)", fatal: true };
  if (e instanceof Anthropic.RateLimitError) return { reason: "rate limited", fatal: false };
  if (e instanceof Anthropic.BadRequestError) return { reason: `bad request: ${e.message.slice(0, 200)}`, fatal: false };
  if (e instanceof Anthropic.APIError) return { reason: `API error ${String(e.status ?? "")}`.trim(), fatal: false };
  return { reason: e instanceof Error ? e.message.slice(0, 200) : String(e), fatal: false };
}

export function claudeBrain(o: ClaudeBrainOptions): Brain {
  let disabled: string | null = null;

  async function fallback(obs: Observation, reason: string): Promise<Decision> {
    o.onError?.(reason);
    const d = await o.fallback.decide(obs);
    return { ...d, source: `${o.fallback.name} (fallback: ${reason})` };
  }

  return {
    name: o.config.model,
    async decide(obs) {
      if (disabled !== null) return fallback(obs, disabled);
      let msg: Message;
      try {
        msg = await o.create(requestFor(obs, o.config, o.persona));
      } catch (e) {
        const { reason, fatal } = errorReason(e);
        if (fatal) disabled = reason;
        return fallback(obs, reason);
      }
      o.onUsage?.({
        model: msg.model,
        inputTokens: msg.usage.input_tokens,
        outputTokens: msg.usage.output_tokens,
        cacheReadTokens: msg.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: msg.usage.cache_creation_input_tokens ?? 0,
        stopReason: msg.stop_reason ?? "",
      });
      const got = decisionOf(msg);
      if ("reason" in got) return fallback(obs, got.reason);
      return { command: got.decision.command, note: got.decision.note, source: msg.model, why: obs.triggers.join(", ") };
    },
  };
}

/** The real thing: the SDK client reads ANTHROPIC_API_KEY (or another configured credential) itself. */
export function sdkCreate(client: Anthropic = new Anthropic()): CreateFn {
  return (params) => client.beta.messages.create(params);
}
