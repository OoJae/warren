// The language-model brain, through the Anthropic SDK. One Messages request
// per decision: the cached system prompt (the character and its rules), the
// observation fenced as data, and a JSON schema for the answer
// (output_config.format). It does not see its own earlier conversation,
// only its recent commands, replies and travelogue, so every request is
// small and the prompt cannot grow without bound.
//
// Whatever it returns is only a proposal: the loop validates it against
// the allowlist (and the echo guard) before anything is signed.
//
// It speaks only as the model its declaration names. When the model cannot
// answer (an API error, a refusal, a cut-off or off-schema answer, or an
// answer another model wrote through a server-side fallback) the decision is
// a failure with no command: the resident says nothing that turn and the
// loop logs why. There is no scripted stand-in: a resident declared as a
// model never speaks lines the model did not write.

import Anthropic from "@anthropic-ai/sdk";

import type { BrainConfig } from "../config.ts";
import { declarationFor } from "../config.ts";
import type { Observation } from "../observe.ts";
import { DECISION_SCHEMA, systemPrompt, userPrompt, type PromptOptions } from "./prompt.ts";
import type { Brain, Decision, Failure, FailureKind, Persona } from "./types.ts";

export type CreateParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
export type Message = Anthropic.Beta.Messages.BetaMessage;
export type CreateFn = (params: CreateParams, signal?: AbortSignal) => Promise<Message>;
/** Looks a model up by its id (the Models API): what the start-up check calls. */
export type ModelLookupFn = (model: string, signal?: AbortSignal) => Promise<{ readonly id: string }>;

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
  /** For the start-up check; without it the brain is not checked before its first decision. */
  readonly lookup?: ModelLookupFn;
  readonly config: BrainConfig;
  readonly persona: Persona;
  readonly prompt?: PromptOptions;
  readonly onUsage?: (u: Usage) => void;
}

/** The request for one decision (exported so tests can check its shape). */
export function requestFor(obs: Observation, config: BrainConfig, persona: Persona, prompt: PromptOptions = {}): CreateParams {
  const withFallbacks = config.fallbacks && FALLBACK_MODELS.test(config.model);
  return {
    model: config.model,
    max_tokens: config.maxTokens,
    system: [{ type: "text", text: systemPrompt(persona, prompt), cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: userPrompt(obs) }],
    output_config: { effort: config.effort, format: { type: "json_schema", schema: DECISION_SCHEMA } },
    ...(withFallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
  };
}

/**
 * The model that wrote a response's answer, if it is not `declared`: a
 * server-side fallback served it (a fallback_message entry in
 * usage.iterations, or a fallback block in content), or the response names
 * another model.
 */
export function servedByOther(msg: Message, declared: string): string | null {
  return fallbackModel(msg) ?? (msg.model !== declared ? msg.model : null);
}

/** The model a server-side fallback handed the answer to, if one did. */
function fallbackModel(msg: Message): string | null {
  const iterations = msg.usage.iterations ?? [];
  const fb = iterations.find((i) => i.type === "fallback_message");
  if (fb) return fb.model;
  const block = msg.content.find((b) => b.type === "fallback");
  if (block?.type === "fallback") return block.to.model;
  return null;
}

/** The decision in a response, or why there is none. */
export function decisionOf(msg: Message, declared?: string): { decision: { command: string; note: string } } | { reason: string } {
  if (declared !== undefined) {
    const other = servedByOther(msg, declared);
    if (other !== null) return { reason: `the answer was written by ${other}, not the declared ${declared}` };
  }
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

/** What kind of failure an API error is (most specific first). */
export function errorFailure(e: unknown): Failure {
  const f = (kind: FailureKind, reason: string): Failure => ({ kind, reason });
  // The SDK refused before sending anything: no credentials it can find, a profile it
  // cannot read, a request it will not send as configured. Every call would end the same way.
  if (e instanceof Anthropic.CredentialsError || (e instanceof Error && e.name === "CredentialsError")) {
    return f("fatal", "no Anthropic credentials found (set ANTHROPIC_API_KEY, or sign in with `ant auth login`, in the environment the resident runs in)");
  }
  if (e instanceof Anthropic.AnthropicError && !(e instanceof Anthropic.APIError)) return f("fatal", `the SDK did not send the request: ${e.message.slice(0, 200)}`);
  if (e instanceof Anthropic.AuthenticationError) return f("fatal", "authentication failed (check ANTHROPIC_API_KEY)");
  if (e instanceof Anthropic.PermissionDeniedError) return f("fatal", "permission denied for this model");
  if (e instanceof Anthropic.NotFoundError) return f("fatal", "model not found (check RESIDENT_MODEL)");
  if (e instanceof Anthropic.RateLimitError) return f("transient", "rate limited");
  if (e instanceof Anthropic.BadRequestError) return f("bad-request", `bad request: ${e.message.slice(0, 200)}`);
  if (e instanceof Anthropic.APIUserAbortError) return f("transient", "stopped while waiting for the model");
  if (e instanceof Anthropic.APIConnectionError) return f("transient", `cannot reach the API: ${e.message.slice(0, 160)}`);
  if (e instanceof Anthropic.APIError) return f(e.status !== undefined && e.status < 500 && e.status !== 408 && e.status !== 409 ? "bad-request" : "transient", `API error ${String(e.status ?? "")}`.trim());
  return f("transient", e instanceof Error ? e.message.slice(0, 200) : String(e));
}

export function claudeBrain(o: ClaudeBrainOptions): Brain {
  const declaration = declarationFor("claude", o.config.model);
  const silent = (failure: Failure, why: string): Decision => ({ command: "", note: "", source: o.config.model, why, failure });

  return {
    name: o.config.model,
    kind: "claude",
    declaration,
    ...(o.lookup ? {
      async check(signal?: AbortSignal): Promise<Failure | null> {
        const lookup = o.lookup;
        if (!lookup) return null;
        let found: { readonly id: string };
        try {
          found = await lookup(o.config.model, signal);
        } catch (e) {
          // Every failure of the API itself is an SDK error. Anything else (a base URL that is
          // not a URL, say) means no request could be made at all: every call would fail the same way.
          if (!(e instanceof Anthropic.AnthropicError)) {
            return { kind: "fatal", reason: `the SDK could not make a request: ${e instanceof Error ? e.message.slice(0, 200) : String(e)}` };
          }
          return errorFailure(e);
        }
        // The Models API resolves an alias to the model's id, and answers name that id: under
        // a declaration of the alias every answer would be dropped. Say so now, not at the first answer.
        if (found.id !== o.config.model) {
          return {
            kind: "fatal",
            reason: `the API serves ${o.config.model} as ${found.id}, and its answers would name ${found.id}, not the model declared on chain: ` +
              `declare ${found.id} (commands --brain claude --model ${found.id}) and run with --model ${found.id}`,
          };
        }
        return null;
      },
    } : {}),
    async decide(obs, signal) {
      let msg: Message;
      try {
        msg = await o.create(requestFor(obs, o.config, o.persona, o.prompt), signal);
      } catch (e) {
        const failure = errorFailure(e);
        return silent(failure, obs.triggers.join(", "));
      }
      o.onUsage?.({
        model: msg.model,
        inputTokens: msg.usage.input_tokens,
        outputTokens: msg.usage.output_tokens,
        cacheReadTokens: msg.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: msg.usage.cache_creation_input_tokens ?? 0,
        stopReason: msg.stop_reason ?? "",
      });
      // A response that names another model, with no fallback in it, means the API serves
      // the declared name as that model: every answer would be spoken under a label that
      // is not true, and every one would be dropped. Stop rather than stay silent for good.
      if (fallbackModel(msg) === null && msg.model !== o.config.model) {
        return silent({
          kind: "fatal",
          reason: `the API answered as ${msg.model}, not ${o.config.model}, the model declared on chain: declare ${msg.model} (commands --brain claude --model ${msg.model}) or run the model declared`,
        }, obs.triggers.join(", "));
      }
      const got = decisionOf(msg, o.config.model);
      if ("reason" in got) return silent({ kind: "content", reason: got.reason }, obs.triggers.join(", "));
      return { command: got.decision.command, note: got.decision.note, source: o.config.model, why: obs.triggers.join(", ") };
    },
  };
}

/** The real thing: the SDK client reads ANTHROPIC_API_KEY (or another configured credential) itself. */
export function sdkCreate(client: Anthropic = new Anthropic()): CreateFn {
  return (params, signal) => client.beta.messages.create(params, signal ? { signal } : {});
}

/** The Models API lookup (GET /v1/models/{id}): no tokens, but it needs working credentials and a model that exists. */
export function sdkLookup(client: Anthropic = new Anthropic()): ModelLookupFn {
  return (model, signal) => client.models.retrieve(model, {}, signal ? { signal } : {});
}
