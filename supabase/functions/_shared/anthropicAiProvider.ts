// The Anthropic (Claude Messages API) provider adapter — AI-MULTI-PROVIDER-001B.
//
// ## REGISTERED SINCE AI-MULTI-PROVIDER-001C
//
// 001B implemented this protocol and deliberately left it out of the registry,
// because Claude Sonnet 5 runs ADAPTIVE THINKING BY DEFAULT at effort `high`
// and `max_tokens` is a hard ceiling on thinking plus response text together:
// registering it before PaperLume had decided its own reasoning and output
// policy would have adopted Anthropic's defaults as PaperLume's product policy
// by omission. 001C decides that policy (C41), so `anthropic` is now a
// registered provider in `_shared/aiProviderRegistry.ts`, every request this
// module builds carries an EXPLICIT PaperLume reasoning configuration, and the
// output ceiling arrives from the calling operation instead of being invented
// here.
//
// Registration is not the same as reachability. Registering this adapter makes
// the `anthropic` PROTOCOL speakable; whether any given deployment actually
// routes here depends on conditions this module neither owns nor can observe:
// an `ai_model_catalog` row naming `anthropic` that the resolver accepts, and
// an `ANTHROPIC_API_KEY` present in that environment. Both are live deployment
// state rather than source facts, so this file asserts neither — see
// `_shared/aiProviderRegistry.ts` for the full set of conditions.
//
// What this module guarantees regardless of that state: it is reached only
// after `_shared/aiModelSelection.ts` has resolved an entitled caller's
// effective model to this provider, and it is called only with a credential
// resolved for THIS provider by `_shared/aiProviderCredentials.ts` — a missing
// or blank key fails the call closed there, before any request is built.
//
// ## What this module owns, and only this module
//
// The endpoint, the POST, the `x-api-key` credential header, the
// `anthropic-version` header, the top-level `model` / `system` / `messages` /
// `max_tokens` envelope, Anthropic's structured-output vocabulary, its response
// envelope, its terminal-state field, and its own transport policy. C39's line
// holds: nothing here knows what a Project, a Tag, a TLDR or a study type is,
// nothing here touches quota, and nothing here picks a PaperLume HTTP status.
//
// ## Privacy boundary
//
// Nothing provider-shaped escapes. The URL, the headers, the request body, the
// raw `Response`, Anthropic's error envelope and any `request-id` all stay
// inside this module; callers get generated text or a bounded failure kind.
// That is what keeps a diagnostic log line incapable of carrying an API key, an
// Anthropic error body or a user's paper.
//
// ## No SDK
//
// Native `fetch`, exactly like the Google adapter — no `@anthropic-ai/sdk`.
// Four reasons, all repository-level: the Edge bundle stays small, the bytes on
// the wire stay reviewable in one file, the tests stay deterministic with an
// injected fetch, and no dependency or lockfile churn enters a task whose
// output ships nothing to Production. An SDK would also bring its own retry and
// timeout policy, which is precisely the thing C39 says must not be assumed
// shared between providers.
//
// Pure module (no Deno APIs, no remote imports): Vitest exercises the shipped
// code with an injected `fetch`.
//
// ## Official documentation this was written from
//
//   * Model `claude-sonnet-5` — active; thinking mode "adaptive only", ON by
//     default; `thinking: {type: "enabled", budget_tokens: N}` returns 400;
//     `thinking: {type: "disabled"}` IS accepted (the per-model configuration
//     table lists only `"enabled"` as rejected, and states that models marked
//     `On` "default to thinking but accept `thinking: {type: "disabled"}`");
//     sampling parameters (`temperature`, `top_p`, `top_k`) set to non-default
//     values return 400; assistant prefill returns 400; effort defaults to
//     `high`.
//   * Effort — `output_config.effort` is `low | medium | high | xhigh | max`,
//     all five supported on `claude-sonnet-5`, default `high`, and "effort
//     applies to every output token … it works whether or not thinking is
//     enabled". `adaptive` is explicitly NOT an effort value.
//   * `output_config` carries BOTH `effort` and `format` as sibling fields; the
//     Messages API request reference lists exactly those two.
//   * `max_tokens` — a hard ceiling on the whole turn, thinking included; a
//     long thinking pass that exhausts it returns `stop_reason: "max_tokens"`
//     with truncated or missing text.
//   * Messages API — `POST https://api.anthropic.com/v1/messages`, headers
//     `x-api-key`, `anthropic-version: 2023-06-01`, `content-type`.
//   * Structured outputs — `output_config.format` with `type: "json_schema"`
//     and `schema`; supported on `claude-sonnet-5`; NO beta header required
//     (the legacy `structured-outputs-2025-11-13` header is accepted only for
//     transition, so this module does not send it); the schema must set
//     `additionalProperties: false` and list `required`; numeric and string
//     length constraints are not supported.
//   * Response — `content` is an ARRAY of blocks; the answer is in `text`
//     blocks; `thinking` blocks can precede the first `text` block, so reading
//     by position is explicitly called out as wrong.
//
// ## Claude Sonnet 5.6 and Claude Opus 5.6 — ANTHROPIC-MODEL-UPGRADE-001B
//
// Read 2026-12-23 from Anthropic's migration guides for both models, "Handling
// stop reasons", "Refusal categories" and the Messages API reference:
//
//   * The request this module builds needs no change: thinking is adaptive only,
//     effort is `low | medium | high | xhigh | max`, structured outputs are
//     `output_config.format`, and `anthropic-version: 2023-06-01` is accepted.
//   * New on both, relative to the 5.5 models: a response that does not match
//     the schema can end with `stop_reason: "schema_enforcement_failed"`
//     (billed; content may be empty or cut short), and Anthropic says to "Read
//     JSON from the last `text` block: An earlier block can hold unfinished
//     JSON." See `extractAnthropicFinalText` for how that rule is scoped.
//   * A refusal names a category in `stop_details.category`; Sonnet 5.6 adds
//     `cryptanalysis`, and "More values can be added".
//   * `usage.inference_geo` reports where inference ran. A `us` geography costs
//     1.1x every price; see `readAnthropicUsage`.

import type {
  AiCallPolicy,
  AiGenerationRequest,
  AiProviderAdapter,
  AiProviderCallDeps,
  AiProviderModel,
  AiProviderResult,
  AiReasoningLevel,
} from "./aiProvider.ts";
import {
  AI_USAGE_INVALID,
  AI_USAGE_NOT_APPLICABLE,
  AI_USAGE_NOT_RETURNED,
  AI_USAGE_UNREPORTED,
  finalizeReportedUsage,
  readCountOrUnreported,
  readProviderTokenCount,
  reportedTokens,
  type AiProviderUsage,
} from "./aiUsage.ts";

/** The provider id `ai_model_catalog.provider` would use for Anthropic. */
export const ANTHROPIC_AI_PROVIDER = "anthropic";

/**
 * A model this adapter can serve: provider `anthropic`, nothing wider.
 *
 * Deliberately NOT narrowed to `claude-sonnet-5`. Which Anthropic model strings
 * PaperLume authorizes is the DATABASE's decision (`ai_model_catalog`), exactly
 * as it is for Gemini — a TypeScript allowlist here would be a second
 * authorization surface that could disagree with the first (C33/C35/C39). The
 * adapter sends whatever trusted `providerModel` it is handed.
 */
export type AnthropicAiProviderModel = AiProviderModel<typeof ANTHROPIC_AI_PROVIDER>;

/** The one Anthropic endpoint this repository would call. */
export const ANTHROPIC_MESSAGES_URL = "https://api.anthropic.com/v1/messages";

/** The API version header value Anthropic's current documentation requires. */
export const ANTHROPIC_VERSION = "2023-06-01";

/**
 * The reasoning levels this adapter can express — AI-MULTI-PROVIDER-001C.
 *
 * Six, and they are two different Anthropic controls wearing one PaperLume
 * vocabulary:
 *
 *   * `off` is the THINKING control — `thinking: {type: "disabled"}`;
 *   * `low` … `max` are the EFFORT control — `output_config.effort`, whose five
 *     values Anthropic documents as exactly `low | medium | high | xhigh | max`
 *     on `claude-sonnet-5`.
 *
 * Google's `minimal` and OpenAI's `none` are absent because Anthropic has no
 * such values; an `AiCallPolicy<AnthropicReasoningLevel>` carrying either does
 * not compile, so the mistake cannot reach a request builder.
 */
export type AnthropicReasoningLevel = "off" | "low" | "medium" | "high" | "xhigh" | "max";

/** In Anthropic's own order of increasing reasoning. */
export const ANTHROPIC_REASONING_LEVELS: readonly AnthropicReasoningLevel[] = Object.freeze([
  "off",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const);

export function isAnthropicReasoningLevel(
  level: AiReasoningLevel,
): level is AnthropicReasoningLevel {
  return (ANTHROPIC_REASONING_LEVELS as readonly string[]).includes(level);
}

/**
 * The effort PaperLume pairs with DISABLED thinking.
 *
 * `off` means "do not think", and Anthropic's effort parameter is a separate
 * control that "applies to every output token … whether or not thinking is
 * enabled". Sending `thinking: {type: "disabled"}` and nothing else would
 * therefore leave effort at its `high` default: PaperLume would have turned
 * thinking off while silently keeping the most expensive output policy the API
 * has, which is the opposite of what a user choosing "Off" asked for.
 *
 * `low` is the documented floor and the semantically right partner for it.
 *
 * It is also the safe one. Anthropic documents that disabling thinking at
 * effort `xhigh` or `max` is a 400 on Claude Opus 5 "and later models"; pairing
 * `off` with the LOWEST effort keeps this mapping valid under that rule however
 * it is extended, rather than depending on Sonnet 5 being outside it.
 */
const ANTHROPIC_DISABLED_THINKING_EFFORT = "low";

/**
 * Per-attempt ceiling — this adapter's own, not the Gemini transport's.
 *
 * Chosen rather than copied. `_shared/geminiTransport.ts` runs a 90 s
 * single-attempt policy that is permanent but explicitly Gemini-specific (C46),
 * and C39's whole point is that one provider's transport constants are not
 * evidence about another's.
 *
 * 60 s, because the generation here is hard-bounded: `max_tokens` in the
 * request body below caps thinking and answer together at the operation's
 * ceiling — 4,096 for Analyze, 8,192 for Suggest and, since
 * ANTHROPIC-MODEL-UPGRADE-001D (D6), 8,192 for Analyze on Claude Sonnet 5.6
 * and Claude Opus 5.6 at `max` — so a call cannot run long the way an unbounded
 * one could. Supabase documents a 150 s request idle timeout for hosted Edge
 * Functions, and with a single attempt (below) the worst case is one 60 s wait
 * plus a few seconds either side, well inside it.
 *
 * Kept at 60 s when D6 doubled that one ceiling, on the 001C Production
 * canaries: the slowest Claude 5.6 call took 12.0 s for 2,134 output tokens,
 * and a least-squares fit per model puts a full 8,192 tokens at about 44 s on
 * Sonnet 5.6 and 60 s on Opus 5.6. An Opus 5.6 Analyze at `max` that writes
 * close to the whole ceiling can therefore end as a timeout — refunded, like
 * every failed Analyze — rather than an answer. No measured call came near
 * that; the planned 001E rollout canary on Opus 5.6 at `max` flags any call
 * over 45 s, and a larger timeout is what that evidence would have to justify.
 */
export const ANTHROPIC_PROVIDER_TIMEOUT_MS = 60_000;

/**
 * Attempts per user action. ONE — no automatic retry.
 *
 * The conservative baseline for a protocol that has never run against the real
 * provider: a retry cannot duplicate a paid request if there is no retry.
 * Gemini reached the same single-attempt answer by a different route — its
 * bounded 429/5xx retry budget was shaped by Production evidence and then
 * removed by it (C46) — but that history is Gemini's, and deriving a retry
 * policy from another provider's incidents is exactly the assumption C39
 * rejects. `Retry-After` is deliberately not read, and no backoff is slept.
 */
export const ANTHROPIC_PROVIDER_ATTEMPTS = 1;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * PaperLume's `responseFormat` expressed in Anthropic's vocabulary.
 *
 * A lookup rather than a literal, mirroring the Google adapter: a future format
 * has to be given an Anthropic spelling here instead of silently inheriting
 * `json_schema`.
 */
const ANTHROPIC_OUTPUT_FORMAT_TYPE: Record<AiGenerationRequest["responseFormat"], string> = {
  json: "json_schema",
};

/**
 * The Anthropic request body.
 *
 * What is present is the documented minimum for one stateless generation, plus
 * PaperLume's explicit reasoning and output policy. What is ABSENT is still the
 * reviewed part:
 *
 *   * no `temperature`, `top_p` or `top_k` — Sonnet 5 returns 400 for a
 *     non-default value, and PaperLume sets no sampling parameters anywhere;
 *   * no assistant prefill — Sonnet 5 returns 400, and the schema below is the
 *     documented replacement for prefill-as-JSON-coercion;
 *   * no `budget_tokens` and no `thinking: {type: "enabled"}` — Sonnet 5
 *     rejects manual extended thinking with a 400, and a token budget would be
 *     a second, drifting expression of a policy the catalog states in words;
 *   * no `tools`, no `tool_choice` — this is a text generation, not an agent;
 *   * no `cache_control` — prompt caching is deliberately out of scope;
 *   * no `metadata`, no `user_id` — no user-identifying field is sent at all;
 *   * no `stream`, no `service_tier`, no beta header.
 *
 * `system` is the top-level string field rather than a message, which is where
 * Anthropic puts a system instruction, and the user content is the single
 * message of the conversation.
 *
 * ## The reasoning mapping — AI-MULTI-PROVIDER-001C (C41)
 *
 *     off    ->  thinking: {type: "disabled"}, output_config.effort: "low"
 *     low    ->  thinking: {type: "adaptive"},  output_config.effort: "low"
 *     medium ->  thinking: {type: "adaptive"},  output_config.effort: "medium"
 *     high   ->  thinking: {type: "adaptive"},  output_config.effort: "high"
 *     xhigh  ->  thinking: {type: "adaptive"},  output_config.effort: "xhigh"
 *     max    ->  thinking: {type: "adaptive"},  output_config.effort: "max"
 *
 * `thinking` is stated EXPLICITLY on every level, including the adaptive ones
 * where it happens to match Sonnet 5's current default. That is the entire
 * point of C41: a provider default is a fact about the provider on a given day,
 * not PaperLume's product policy, and the day Anthropic changes it this request
 * must not change with it.
 *
 * `output_config` carries `format` AND `effort` as siblings — the two fields
 * the Messages API reference lists for that object. The format object is built
 * once and the effort key is added beside it, never over it: overwriting
 * `output_config` to set effort would silently drop structured output, and the
 * operations' parsers would then be the only thing standing between a prose
 * answer and the user.
 *
 * A `provider_default` directive sends NEITHER `thinking` NOR `effort` — the
 * fail-open path for unusable policy metadata. `format` and `max_tokens` still
 * go, because they are not reasoning policy: the operation's output contract
 * and PaperLume's safety ceiling hold regardless of what the catalog could tell
 * us about reasoning.
 */
export function buildAnthropicRequestBody(
  model: AnthropicAiProviderModel,
  request: AiGenerationRequest,
  policy: AiCallPolicy<AnthropicReasoningLevel>,
): Record<string, unknown> {
  const outputConfig: Record<string, unknown> = {
    format: {
      type: ANTHROPIC_OUTPUT_FORMAT_TYPE[request.responseFormat],
      // The operation's schema, passed through verbatim. This module does not
      // inspect, extend or repair it: what the fields MEAN is PaperLume
      // product semantics and stays on the operation's side of C39's line.
      schema: request.jsonSchema.schema,
    },
  };

  const body: Record<string, unknown> = {
    model: model.providerModel,
    // PaperLume's hard ceiling for THIS request, bounding thinking and answer
    // together: the operation's, or the reviewed exception for this model at
    // this level (`resolveAiOutputCeiling`, D6). It arrives from the caller
    // rather than being a constant here, because how much room an answer needs
    // is the operation's knowledge and an adapter that guessed would be
    // guessing about Projects and Tags.
    max_tokens: policy.maxOutputTokens,
    system: request.systemInstruction,
    messages: [{ role: "user", content: request.userContent }],
    output_config: outputConfig,
  };

  if (policy.reasoning.kind === "level") {
    const level = policy.reasoning.level;
    body.thinking = { type: level === "off" ? "disabled" : "adaptive" };
    outputConfig.effort = level === "off" ? ANTHROPIC_DISABLED_THINKING_EFFORT : level;
  }

  return body;
}

/**
 * The exact `RequestInit`. The credential appears in `x-api-key` and nowhere
 * else — not in the URL, not in a query parameter, not in the body. The
 * caller's own Supabase bearer token is never anywhere near this.
 */
export function buildAnthropicRequestInit(
  model: AnthropicAiProviderModel,
  request: AiGenerationRequest,
  policy: AiCallPolicy<AnthropicReasoningLevel>,
  apiKey: string,
): RequestInit {
  return {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
    },
    body: JSON.stringify(buildAnthropicRequestBody(model, request, policy)),
  };
}

/**
 * The `stop_reason` that means "Claude finished the answer it was asked for".
 *
 * Every other documented value is a real outcome this request shape should not
 * treat as a completed answer: `max_tokens` means the ceiling truncated it,
 * `refusal` means a safeguard declined it, `schema_enforcement_failed` (Claude
 * 5.6 and later) means the output did not match the schema and is to be
 * discarded, and `stop_sequence` / `tool_use` cannot arise from a request that
 * sends neither. Gating on the one expected
 * value fails closed on anything new, which is the right default for a protocol
 * that has never run against the real provider.
 */
const ANTHROPIC_COMPLETE_STOP_REASON = "end_turn";

/**
 * Every `stop_reason` the incomplete-response log line may name, as itself —
 * ANTHROPIC-MODEL-UPGRADE-001B (D4).
 *
 * The documented values other than `end_turn`, which never reaches the log, and
 * other than `server_timeout`, which only a Resumable Messages request (beta,
 * never sent here) can receive. Anything else is logged as `other`, so a value
 * Anthropic adds later still produces a bounded line rather than its own text.
 */
const ANTHROPIC_LOGGED_STOP_REASONS: ReadonlySet<string> = new Set([
  "max_tokens",
  "refusal",
  "schema_enforcement_failed",
  "pause_turn",
  "stop_sequence",
  "tool_use",
  "model_context_window_exceeded",
]);

/**
 * Every refusal category the log line may name, as itself. These are the six
 * Anthropic documents; "More values can be added", and any other value is
 * logged as `other`. A refusal without a category is logged as `null`, the
 * documented spelling of "no category".
 */
const ANTHROPIC_LOGGED_REFUSAL_CATEGORIES: ReadonlySet<string> = new Set([
  "cyber",
  "cryptanalysis",
  "bio",
  "frontier_llm",
  "reasoning_extraction",
  "general_harms",
]);

/** A stop reason as the bounded log may print it: an allow-listed literal or `other`. */
export function boundedAnthropicStopReason(stopReason: string): string {
  return ANTHROPIC_LOGGED_STOP_REASONS.has(stopReason) ? stopReason : "other";
}

/**
 * A refusal's category as the bounded log may print it. Reads
 * `stop_details.category` and nothing else: `stop_details` can also carry an
 * explanation in prose, which is never read here.
 */
export function boundedAnthropicRefusalCategory(payload: Record<string, unknown>): string {
  const details = payload.stop_details;
  if (details === undefined || details === null) return "null";
  if (!isPlainObject(details)) return "other";
  const category = details.category;
  if (category === undefined || category === null) return "null";
  return typeof category === "string" && ANTHROPIC_LOGGED_REFUSAL_CATEGORIES.has(category)
    ? category
    : "other";
}

/**
 * The Anthropic models whose answer is still read by joining every `text`
 * block — ANTHROPIC-MODEL-UPGRADE-001B.
 *
 * Anthropic's guidance for Claude Sonnet 5.6 and Claude Opus 5.6 is to read
 * JSON from the LAST `text` block, because "An earlier block can hold
 * unfinished JSON". Both migration guides list that as a change from the 5.5
 * models. This adapter has always joined every `text` block instead, and its
 * test suite pins that reading for the models users can select today.
 *
 * Staging must not change how the live models are read, so the new rule is
 * scoped: the three models this adapter served before the rule was published
 * keep the joined reading exactly, and every other model — both 5.6 models and
 * any model staged later — gets the last `text` block. For a response with a
 * single `text` block the two readings return the same string; they differ only
 * when a response holds more than one.
 *
 * This is not an allowlist. Which models PaperLume may call is still decided by
 * `ai_model_catalog` alone; this set only chooses how a response is read. It
 * can lose its 5.5 entries once those rows can no longer be re-enabled.
 */
const ANTHROPIC_JOINED_TEXT_MODELS: ReadonlySet<string> = new Set([
  "claude-sonnet-5",
  "claude-sonnet-5-5",
  "claude-opus-5-5",
]);

/**
 * Pull the model's generated text out of an Anthropic Messages payload, the
 * joined way: the reading `ANTHROPIC_JOINED_TEXT_MODELS` keeps.
 *
 * `content` is an ARRAY of blocks and this walks all of it, because reading
 * `content[0]` is wrong on Sonnet 5 today and will be wronger later:
 *
 *   * `thinking` blocks can precede the first `text` block whenever thinking is
 *     on — which is Sonnet 5's DEFAULT — so position means nothing;
 *   * only `type: "text"` blocks are collected, in the order Anthropic returned
 *     them, and concatenated;
 *   * every other block kind is ignored. A `thinking` block is never returned
 *     as the generated answer, so a future 001C decision to enable thinking for
 *     Suggest cannot start leaking reasoning into a user-visible suggestion.
 *
 * Returns `null` when there is no generated text, which the caller reports as
 * `empty`; returns `undefined` when the payload is not an Anthropic response
 * envelope at all, which the caller reports as `unreadable_response`. Each step
 * is checked structurally rather than with optional chaining, so an envelope
 * that merely resembles Anthropic's cannot be read as one.
 *
 * A whitespace-only string is deliberately RETURNED rather than treated as
 * absent, exactly as in the Google adapter: "the provider generated nothing
 * usable" is the operation's judgement, and this module answers only "did the
 * provider return generated text".
 */
export function extractAnthropicText(payload: unknown): string | null | undefined {
  if (!isPlainObject(payload)) return undefined;
  const content = payload.content;
  if (!Array.isArray(content)) return undefined;

  let text = "";
  for (const block of content) {
    if (!isPlainObject(block)) continue;
    if (block.type !== "text") continue;
    if (typeof block.text !== "string") continue;
    text += block.text;
  }

  return text === "" ? null : text;
}

/**
 * Pull the model's generated text out of an Anthropic Messages payload, the way
 * Anthropic says to read JSON on Claude Sonnet 5.6 and Claude Opus 5.6: from
 * the LAST `text` block, and nowhere else — ANTHROPIC-MODEL-UPGRADE-001B.
 *
 * The last `text` block decides, whatever it holds. If its `text` is empty or
 * not a string, the answer is `null` (reported as `empty`), and no earlier
 * block is used instead: an earlier block can hold unfinished JSON, so falling
 * back to one would hand the operation a fragment as if it were the answer.
 * Every non-`text` block is skipped exactly as in `extractAnthropicText`, so no
 * thinking is ever returned, and the same `undefined` means "not an Anthropic
 * response envelope at all".
 *
 * Like the joined reading, it does not judge the text: a whitespace-only string
 * or JSON that does not parse is returned as sent, for the operation to reject.
 */
export function extractAnthropicFinalText(payload: unknown): string | null | undefined {
  if (!isPlainObject(payload)) return undefined;
  const content = payload.content;
  if (!Array.isArray(content)) return undefined;

  for (let i = content.length - 1; i >= 0; i -= 1) {
    const block = content[i];
    if (!isPlainObject(block) || block.type !== "text") continue;
    return typeof block.text === "string" && block.text !== "" ? block.text : null;
  }
  return null;
}

/**
 * The one cache-write retention bucket a single cache-write rate can price:
 * Anthropic's default 5-minute write (1.25x base input). A 1-hour write costs
 * 2x, so any tokens in another bucket are unmodeled usage.
 */
const ANTHROPIC_DEFAULT_CACHE_WRITE_BUCKET = "ephemeral_5m_input_tokens";

/** The one inference geography the price book's Anthropic rates describe. */
const ANTHROPIC_STANDARD_INFERENCE_GEO = "global";

/**
 * Report whether `usage` carries billable work outside the canonical
 * dimensions, or `null` if a count in it is malformed.
 *
 * Only numeric members are counts; a member of some other shape is a field this
 * reader does not know and is left alone rather than guessed at.
 */
function readAnthropicUnmodeledUsage(usage: Record<string, unknown>): boolean | null {
  let unmodeled = false;
  const scan = (value: unknown, modeledKey: string | null): boolean => {
    if (value === undefined || value === null) return true;
    if (!isPlainObject(value)) return false;
    for (const [key, raw] of Object.entries(value)) {
      if (typeof raw !== "number") continue;
      const read = readProviderTokenCount(raw);
      if (read.kind === "invalid") return false;
      if (read.kind === "value" && read.tokens > 0 && key !== modeledKey) unmodeled = true;
    }
    return true;
  };
  if (!scan(usage.cache_creation, ANTHROPIC_DEFAULT_CACHE_WRITE_BUCKET)) return null;
  if (!scan(usage.server_tool_use, null)) return null;
  return unmodeled;
}

/**
 * Read Anthropic's `usage` into PaperLume's usage vocabulary —
 * AI-MULTI-PROVIDER-001D.
 *
 * Absent or `null` is UNREPORTED here, never zero: this is a JSON API, not
 * proto3, so absence has no wire meaning of its own.
 *
 * ## Mapping (Anthropic prompt-caching and thinking documentation)
 *
 *     input_tokens + cache_creation_input_tokens + cache_read_input_tokens
 *                                  -> inputTokens. Anthropic's `input_tokens` is
 *                                     only the input AFTER the last cache
 *                                     breakpoint, and its documented total is
 *                                     the sum of the three — so they are summed,
 *                                     and only when all three are reported.
 *     cache_read_input_tokens      -> cachedInputTokens
 *     cache_creation_input_tokens  -> cacheWriteInputTokens
 *     output_tokens                -> outputTokens — "the inclusive,
 *                                     authoritative total used for billing",
 *                                     thinking included
 *     output_tokens_details.thinking_tokens
 *                                  -> reasoningOutputTokens (≤ output_tokens)
 *     (no total field)             -> providerTotalTokens: not applicable
 *
 * Unmodeled usage is a cache write outside the default 5-minute bucket, or any
 * positive server-tool count. PaperLume sends no `cache_control` and no tools,
 * and Anthropic caching is opt-in, so both should read zero; if they do not,
 * the estimate says it is a lower bound.
 *
 * ## Inference geography — ANTHROPIC-MODEL-UPGRADE-001B (D11)
 *
 * `usage.inference_geo` is "The geographic region where inference was performed
 * for this request". The price book holds the standard (`global`) rates, and
 * Anthropic prices `us` inference at 1.1x for Claude 4.6 and later. PaperLume
 * sends no `inference_geo`, so the workspace default applies, and nothing here
 * knows what that default is. A report that names any geography other than
 * `global` is therefore unmodeled usage too, which makes the estimate a lower
 * bound instead of an exact figure that may be 10% low. A missing or `null`
 * value changes nothing: it reports no geography, so none is assumed.
 */
export function readAnthropicUsage(payload: unknown): AiProviderUsage {
  if (!isPlainObject(payload)) return AI_USAGE_NOT_RETURNED;
  const usage = payload.usage;
  if (usage === undefined || usage === null) return AI_USAGE_NOT_RETURNED;
  if (!isPlainObject(usage)) return AI_USAGE_INVALID;

  const afterBreakpoint = readCountOrUnreported(usage.input_tokens);
  const cacheWrite = readCountOrUnreported(usage.cache_creation_input_tokens);
  const cacheRead = readCountOrUnreported(usage.cache_read_input_tokens);
  const output = readCountOrUnreported(usage.output_tokens);
  if (afterBreakpoint === null || cacheWrite === null || cacheRead === null || output === null) {
    return AI_USAGE_INVALID;
  }

  let thinking = AI_USAGE_UNREPORTED;
  const details = usage.output_tokens_details;
  if (details !== undefined && details !== null) {
    if (!isPlainObject(details)) return AI_USAGE_INVALID;
    const read = readCountOrUnreported(details.thinking_tokens);
    if (read === null) return AI_USAGE_INVALID;
    thinking = read;
  }

  const unmodeled = readAnthropicUnmodeledUsage(usage);
  if (unmodeled === null) return AI_USAGE_INVALID;
  const geography = usage.inference_geo;
  const nonGlobalGeography =
    geography !== undefined && geography !== null && geography !== ANTHROPIC_STANDARD_INFERENCE_GEO;

  const input =
    afterBreakpoint.state === "reported" &&
    cacheWrite.state === "reported" &&
    cacheRead.state === "reported"
      ? reportedTokens(afterBreakpoint.tokens + cacheWrite.tokens + cacheRead.tokens)
      : AI_USAGE_UNREPORTED;

  return finalizeReportedUsage(
    {
      inputTokens: input,
      cachedInputTokens: cacheRead,
      cacheWriteInputTokens: cacheWrite,
      outputTokens: output,
      reasoningOutputTokens: thinking,
      providerTotalTokens: AI_USAGE_NOT_APPLICABLE,
    },
    unmodeled || nonGlobalGeography,
  );
}

/**
 * Send one generation request to Anthropic and normalize the outcome.
 *
 * Never throws: every provider-side outcome — transport, HTTP, unreadable body,
 * unfinished generation, no text — is a value, so an operation that has already
 * consumed a quota unit always reaches its own refund path.
 *
 * The transport is deliberately written here rather than shared. C39 rejected
 * the assumption that two providers have the same timeout, retry and
 * idempotency semantics, so this is a single attempt under this adapter's own
 * ceiling with no backoff — not a call into `geminiTransport.ts`, and not a new
 * "universal AI transport" that would quietly assert the equivalence C39 denies.
 */
async function generate(
  model: AnthropicAiProviderModel,
  request: AiGenerationRequest,
  policy: AiCallPolicy<AnthropicReasoningLevel>,
  deps: AiProviderCallDeps,
): Promise<AiProviderResult> {
  const attempts = ANTHROPIC_PROVIDER_ATTEMPTS;
  const createTimeoutSignal =
    deps.createTimeoutSignal ?? ((ms: number) => AbortSignal.timeout(ms));
  const signal = createTimeoutSignal(ANTHROPIC_PROVIDER_TIMEOUT_MS);

  let response: Response;
  try {
    response = await deps.fetchImpl(ANTHROPIC_MESSAGES_URL, {
      ...buildAnthropicRequestInit(model, request, policy, deps.apiKey),
      signal,
    });
  } catch (error) {
    // Our own ceiling ending the attempt is reported as `timeout`, which means
    // "we stopped waiting while the provider may still have been generating".
    // Anything else is an ordinary transport failure. The thrown value itself
    // is discarded: a fetch error's message can quote the URL.
    const kind = isTimeout(error, signal) ? "timeout" : "network";
    deps.logger?.warn(`${deps.label} provider_${kind} attempt=${attempts} retry=0`);
    return { ok: false, kind, attempts, usage: AI_USAGE_NOT_RETURNED };
  }

  if (!response.ok) {
    // Status and attempt count only. The body is never read, so an Anthropic
    // error envelope — which can echo request content — cannot be logged, and
    // `request-id` and rate-limit headers are never touched.
    deps.logger?.warn(
      `${deps.label} provider_status=${response.status} attempt=${attempts} retry=0`,
    );
    return {
      ok: false,
      kind: "http",
      status: response.status,
      attempts,
      usage: AI_USAGE_NOT_RETURNED,
    };
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    // A 2xx whose body is not JSON at all. The parse error's message can quote
    // the body, so it is discarded rather than returned or logged.
    return { ok: false, kind: "unreadable_response", attempts, usage: AI_USAGE_NOT_RETURNED };
  }

  if (!isPlainObject(payload) || !Array.isArray(payload.content)) {
    return { ok: false, kind: "unreadable_response", attempts, usage: AI_USAGE_NOT_RETURNED };
  }

  const stopReason = payload.stop_reason;
  if (typeof stopReason !== "string") {
    // A 200 that does not carry Anthropic's terminal-state field is not an
    // Anthropic response envelope this module knows how to trust.
    return { ok: false, kind: "unreadable_response", attempts, usage: AI_USAGE_NOT_RETURNED };
  }
  if (stopReason !== ANTHROPIC_COMPLETE_STOP_REASON) {
    // Checked BEFORE the text is read, on purpose: a `max_tokens` response
    // still carries text, and that text is a truncated answer. Returning it
    // would hand the operation's parser a half-written JSON object and call it
    // a successful generation. The reason itself does not cross the boundary —
    // only the bounded kind does.
    // Its usage IS returned: a truncated or declined generation was still
    // billed, and a truthful cost record needs the numbers.
    //
    // The log line names the reason, and a refusal's category, as allow-listed
    // literals only (ANTHROPIC-MODEL-UPGRADE-001B, D4): a schema mismatch, a
    // truncation and a refusal are different diagnoses, and the user-facing
    // result for all three stays the same bounded kind.
    const reason = boundedAnthropicStopReason(stopReason);
    const category =
      reason === "refusal" ? ` refusal_category=${boundedAnthropicRefusalCategory(payload)}` : "";
    deps.logger?.warn(
      `${deps.label} provider_incomplete_response stop_reason=${reason}${category} attempt=${attempts} retry=0`,
    );
    return { ok: false, kind: "incomplete_response", attempts, usage: readAnthropicUsage(payload) };
  }

  const usage = readAnthropicUsage(payload);
  const text = ANTHROPIC_JOINED_TEXT_MODELS.has(model.providerModel)
    ? extractAnthropicText(payload)
    : extractAnthropicFinalText(payload);
  if (text === undefined) {
    return { ok: false, kind: "unreadable_response", attempts, usage: AI_USAGE_NOT_RETURNED };
  }
  if (text === null) return { ok: false, kind: "empty", attempts, usage };

  return { ok: true, text, attempts, usage };
}

/**
 * Read a throwable's `name` without assuming it is an `Error`.
 *
 * `AbortSignal.timeout` rejects with a `DOMException`, whose relationship to
 * `Error` has varied across runtimes and spec revisions, so the check is
 * structural — the same reasoning as `_shared/geminiTransport.ts`.
 */
function throwableName(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const name = (error as { name?: unknown }).name;
    if (typeof name === "string") return name;
  }
  return "";
}

/**
 * Did this attempt end at our own ceiling? The signal passed to `fetchImpl` is
 * the only abort source in this module, so an `AbortError` raised while that
 * signal is aborted is our timeout wearing another runtime's name.
 */
function isTimeout(error: unknown, signal: AbortSignal): boolean {
  const name = throwableName(error);
  if (name === "TimeoutError") return true;
  return name === "AbortError" && signal.aborted;
}

/**
 * The Anthropic adapter — implemented, reviewed, and registered since
 * AI-MULTI-PROVIDER-001C.
 *
 * `_shared/aiProviderRegistry.ts` imports this constant, so a catalog row
 * naming `anthropic` that the resolver accepts is honoured rather than falling
 * back with `unsupported_provider`.
 *
 * What the adapter requires when invoked, rather than what any particular
 * deployment currently holds: a resolved `anthropic` provider model, and this
 * provider's own credential. A missing or blank `ANTHROPIC_API_KEY` fails the
 * call closed in `_shared/aiProviderCredentials.ts` before this adapter is
 * reached, so `generate` never runs without one.
 */
export const ANTHROPIC_AI_PROVIDER_ADAPTER: AiProviderAdapter<
  typeof ANTHROPIC_AI_PROVIDER,
  AnthropicReasoningLevel
> = {
  provider: ANTHROPIC_AI_PROVIDER,
  reasoningLevels: ANTHROPIC_REASONING_LEVELS,
  supportsReasoningLevel: isAnthropicReasoningLevel,
  generate,
};
