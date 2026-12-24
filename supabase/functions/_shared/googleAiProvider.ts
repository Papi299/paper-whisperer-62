// The Google (Gemini) provider adapter — AI-MULTI-PROVIDER-001A (C39).
//
// The ONE place in this repository that knows how to talk to Google: the
// `generateContent` endpoint, the model path, the `x-goog-api-key` credential
// header, the `system_instruction` / `contents` / `generationConfig` request
// envelope, and the reading of the `candidates` response envelope.
// Everything it does was already being done — 001A moved it out of
// `analyze-paper/index.ts`, `suggest-paper-organization/handler.ts`,
// `suggest-paper-organization/prompt.ts` and `_shared/aiModelSelection.ts` and
// behind the provider-neutral contract in `aiProvider.ts`, without changing a byte of what went on the wire.
// AI-MULTI-PROVIDER-001C (C41) then made exactly one deliberate addition —
// `generationConfig.thinkingConfig.thinkingLevel`, PaperLume's explicit reasoning
// level — and the provider-default fallback still emits the pre-001C bytes.
//
// GEMINI-MODEL-UPGRADE-001A added a second wire protocol beside that one, for
// the models in `GEMINI_4_PROTOCOL_MODELS` (`geminiModel.ts`): Gemini Helium and
// Gemini Hydrogen. Those requests also carry PaperLume's output ceiling and
// `cacheControl: { mode: "OFF" }`, and their answer is read only from a
// candidate that finished with `STOP`. Every other Gemini model — the four
// Flash models among them — is still written and read exactly as before, byte
// for byte; see `buildGeminiRequestBody` and `generate`.
//
// ## What this module deliberately does NOT own
//
//   * The transport policy. It calls `_shared/geminiTransport.ts` and inherits
//     whatever that module's timeout/retry rules are; 001A neither changed nor
//     generalised them. The durable Gemini policy is 90 seconds per attempt
//     with ZERO automatic retries (C46), so one Analyze or Suggest operation
//     makes at most one Gemini generation request. That policy is
//     Gemini-specific and is NOT inherited by the other adapters:
//     `anthropicAiProvider.ts` and `openAiProvider.ts` each own an independent
//     timeout constant. Provider transports stay independent on purpose —
//     different providers need different status semantics, `Retry-After`
//     handling and idempotency rules — so a shared ADAPTER contract is asserted
//     here and a shared TRANSPORT policy deliberately is not.
//   * The prompts. Both come in already built, as two strings.
//   * The parsing. The generated text goes back to the operation's own strict
//     parser untouched — this module never learns what a TLDR, a study type, a
//     Project or a Tag is.
//   * The credential's NAME. The Edge Function shell reads `GEMINI_API_KEY`
//     from the environment and hands the value in, so this module performs no
//     I/O of its own and stays testable in Node.
//
// ## Privacy boundary
//
// Nothing provider-shaped escapes: the URL, the headers, the request body, the
// raw `Response` and the provider's error body all stay inside this module.
// Callers receive the generated text or a bounded failure kind, which is what
// keeps a routing/diagnostic log line incapable of carrying a Google error
// envelope, an API key or a user's paper.
//
// Pure module (no Deno APIs, no remote imports): the Edge Functions pass the
// real `fetch` and Vitest passes a fake one, so the shipped code is the tested
// code.

import { callGeminiWithRetry } from "./geminiTransport.ts";
import { geminiModelAcceptsLevel, usesGemini4Protocol } from "./geminiModel.ts";
import {
  AI_USAGE_INVALID,
  AI_USAGE_NOT_APPLICABLE,
  AI_USAGE_NOT_RETURNED,
  finalizeReportedUsage,
  readProviderTokenCount,
  reportedTokens,
  type AiProviderUsage,
} from "./aiUsage.ts";
import type {
  AiCallPolicy,
  AiGenerationRequest,
  AiProviderAdapter,
  AiProviderCallDeps,
  AiProviderModel,
  AiProviderResult,
  AiReasoningLevel,
} from "./aiProvider.ts";

/** The provider id used by `ai_model_catalog.provider` and by the registry. */
export const GOOGLE_AI_PROVIDER = "google";

/**
 * A model this adapter can serve: provider `google`, nothing wider. The
 * Google-only helpers below take this rather than a bare `AiProviderModel`, so
 * a model resolved for any other provider cannot reach a Gemini URL.
 */
export type GoogleAiProviderModel = AiProviderModel<typeof GOOGLE_AI_PROVIDER>;

/**
 * The reasoning levels Gemini's `thinkingLevel` accepts — AI-MULTI-PROVIDER-001C,
 * widened by GEMINI-MODEL-UPGRADE-001A.
 *
 * Exactly the five values Google publishes for the `generateContent` API's
 * `ThinkingLevel`: `minimal`, `low`, `medium`, `high` and `xhigh`. `xhigh`
 * joined in 001A: Gemini Helium and Gemini Hydrogen both list it, and the REST
 * enum carries it as `XHIGH`. The canonical vocabulary's other members are other
 * providers' words — `off` and `none` are Anthropic's and OpenAI's ways of
 * saying "do not reason", and `max` exists only on the paid providers — and
 * none of them is a value this endpoint would accept.
 *
 * Declared as a type as well as a list so the compiler enforces it: an
 * `AiCallPolicy<GoogleReasoningLevel>` carrying `off` does not type-check, so a
 * mapping mistake is caught before a request is ever built.
 *
 * Note that this is the PROTOCOL's vocabulary, not any model's capability.
 * Which levels a user is offered, and which one a request resolves to, is
 * decided per MODEL by `ai_model_catalog.reasoning_levels` (C33/C35/C39):
 * `gemini-3.7-flash` and `gemini-3.8-flash` list no `minimal`, and no Flash row
 * lists `xhigh`. What this adapter adds is a last check before sending,
 * `supportsGoogleReasoningLevelForModel`: Gemini Helium and Gemini Hydrogen are
 * sent only the levels Google lists for each of them (Hydrogen rejects
 * `minimal` with an error), and every other model only the four levels this
 * adapter sent before 001A. The registry narrows a refused level to
 * `provider_default` and logs it, so a catalog row that disagrees with Google
 * degrades to the provider default rather than to a 400.
 */
export type GoogleReasoningLevel = "minimal" | "low" | "medium" | "high" | "xhigh";

/** In Google's own order of increasing thinking. */
export const GOOGLE_REASONING_LEVELS: readonly GoogleReasoningLevel[] = Object.freeze([
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
] as const);

export function isGoogleReasoningLevel(level: AiReasoningLevel): level is GoogleReasoningLevel {
  return (GOOGLE_REASONING_LEVELS as readonly string[]).includes(level);
}

/**
 * May this level be sent to this Gemini model? — GEMINI-MODEL-UPGRADE-001A.
 *
 * The per-model lists live in `geminiModel.ts`, beside the protocol choice
 * they belong to: for Gemini Helium and Gemini Hydrogen, exactly the levels
 * Google lists for that model; for every other model string, the four levels
 * this adapter has always sent.
 */
export function supportsGoogleReasoningLevelForModel(
  providerModel: string,
  level: GoogleReasoningLevel,
): boolean {
  return geminiModelAcceptsLevel(providerModel, level);
}

/** The one Gemini endpoint this repository calls. */
const GEMINI_GENERATE_CONTENT_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

/**
 * PaperLume's `responseFormat` expressed in Gemini's vocabulary.
 *
 * A lookup rather than a literal so a future format has to be given a Gemini
 * spelling here, instead of silently inheriting `application/json`.
 */
const GEMINI_RESPONSE_MIME_TYPE: Record<AiGenerationRequest["responseFormat"], string> = {
  json: "application/json",
};

/**
 * Build the Gemini `generateContent` URL for a resolved model.
 *
 * Takes the resolved Google model object rather than a bare string: the only
 * way to obtain one is `resolveEffectiveAiModel` (or the trusted system default
 * it falls back to), and neither reads request input at all — so "send this
 * user's request to an arbitrary model" stays unexpressible, and a model
 * resolved for another provider does not type-check here. The model component
 * is the ONLY part of the provider call that per-user selection changes.
 */
export function buildGeminiGenerateContentUrl(model: GoogleAiProviderModel): string {
  return `${GEMINI_GENERATE_CONTENT_BASE}/${model.providerModel}:generateContent`;
}

/**
 * The Gemini request body.
 *
 * PaperLume sets no sampling parameters: temperature, top-p and top-k are left
 * at the provider/model defaults and only the JSON response mode and the
 * reasoning level are pinned. Keeping the request free of sampling overrides is
 * what makes it portable across Gemini model versions
 * (`AI-PROVIDER-REQUEST-CONTRACT-001A`).
 *
 * Key order is load-bearing for nothing except reviewability, but it is the
 * historical order — `system_instruction`, `contents`, `generationConfig` — and
 * `responseMimeType` still comes first inside `generationConfig`, so the only
 * difference from the pre-001C body is the added `thinkingConfig`.
 *
 * ## `thinkingConfig.thinkingLevel` — AI-MULTI-PROVIDER-001C (C41)
 *
 * The one field 001C adds, and the whole of what it adds. Google's current
 * `generateContent` documentation puts the reasoning control at
 * `generationConfig.thinkingConfig.thinkingLevel` with lowercase string values,
 * so PaperLume's canonical spelling passes through verbatim rather than through
 * a translation table — there is nothing to translate.
 *
 * The LEGACY `thinkingBudget` is deliberately not used and must not be added:
 * it is the Gemini 2.5-era numeric control, Google documents `thinkingLevel` as
 * the control for these models, and sending both in one request is a documented
 * 400. A numeric budget would also be a second, drifting expression of a policy
 * the catalog already states in words.
 *
 * A `provider_default` directive omits `thinkingConfig` ENTIRELY — no key, not
 * a null, not an empty object. That is the fail-open path for unusable policy
 * metadata, and it must produce exactly the request PaperLume sent before 001C
 * so that a metadata outage degrades to the previously shipped behaviour rather
 * than to some third thing. Google's own REST example for `gemini-4-hydrogen`
 * sends no `thinkingConfig` either; the model then thinks at its documented
 * default, `high`, which is why the Gemini 4 ceiling for this path is the `high`
 * one (`aiReasoningPolicy.ts`).
 *
 * ## The two protocols — GEMINI-MODEL-UPGRADE-001A
 *
 * For every model OUTSIDE `GEMINI_4_PROTOCOL_MODELS` the body is exactly what
 * it was: `maxOutputTokens` is not sent although the policy carries a ceiling,
 * and the operation's JSON schema is not sent although the request carries one.
 * The four Flash models have always run against Google's own output limit and
 * JSON mode alone, and staging their replacements must not change that.
 *
 * For Gemini Helium and Gemini Hydrogen the body adds two things and nothing
 * else:
 *
 *   * `generationConfig.maxOutputTokens` — PaperLume's per-operation, per-level
 *     ceiling, as `aiReasoningPolicy.ts` resolved it. Google documents that it
 *     caps thinking and answer together and that a request reaching it ends with
 *     `MAX_TOKENS`, which `generate` reports as `incomplete_response`.
 *   * `cacheControl: { mode: "OFF" }` — a top-level request field. From January
 *     12, 2027 Google bills cache WRITES on every Gemini 4 model at 1.25x the
 *     input rate unless a request turns them off, and says single-turn,
 *     unique-prompt workloads pay that surcharge on cacheable input. PaperLume's
 *     requests are of that kind: each prompt is a short fixed instruction
 *     followed by the paper itself, so two requests share a prefix as long as
 *     Google's 4,096-token caching floor only when they repeat the same paper.
 *     Google accepts the field ahead of time; cached reads stay allowed.
 *
 * The JSON schema is still NOT sent to them, although Google's migration notes
 * for both models recommend constraining JSON with structured outputs. Google's
 * own pages name three different fields for it: `responseFormat.text.schema`
 * in the structured-output guide's REST samples, `responseJsonSchema` in the
 * `GenerationConfig` reference, and `response_schema`, with OpenAPI-style
 * types, in the reference's own JSON example for `gemini-4-hydrogen`. No live
 * call was authorized to learn which one this endpoint accepts, and Google
 * lists a typo in the request body as a 400 `INVALID_ARGUMENT` — a wrong guess
 * would fail every request. JSON mode is what the Flash models were measured
 * on. The shape is checked where it was for them, by each operation's own
 * parser: Suggest's validates the whole answer and refunds one it cannot
 * accept, but Analyze's requires only one parseable JSON object and passes its
 * three fields through, so an Analyze answer of the wrong shape is returned,
 * not refunded. The canary (docs/deployment.md §19.7) checks that shape before
 * any user can reach either model. Sending the schema is a follow-up for once
 * a canary can show which field Google accepts.
 */
export function buildGeminiRequestBody(
  model: GoogleAiProviderModel,
  request: AiGenerationRequest,
  policy: AiCallPolicy<GoogleReasoningLevel>,
): Record<string, unknown> {
  const gemini4 = usesGemini4Protocol(model.providerModel);
  const generationConfig: Record<string, unknown> = {
    responseMimeType: GEMINI_RESPONSE_MIME_TYPE[request.responseFormat],
  };
  if (gemini4) {
    generationConfig.maxOutputTokens = policy.maxOutputTokens;
  }
  if (policy.reasoning.kind === "level") {
    generationConfig.thinkingConfig = { thinkingLevel: policy.reasoning.level };
  }
  const body: Record<string, unknown> = {
    system_instruction: { parts: [{ text: request.systemInstruction }] },
    contents: [{ parts: [{ text: request.userContent }] }],
    generationConfig,
  };
  if (gemini4) {
    body.cacheControl = { mode: "OFF" };
  }
  return body;
}

/**
 * The exact `RequestInit` both functions have always sent: POST, JSON content
 * type, and the one shared server-side key in `x-goog-api-key`. The caller's
 * own bearer token is never anywhere near this.
 */
export function buildGeminiRequestInit(
  model: GoogleAiProviderModel,
  request: AiGenerationRequest,
  policy: AiCallPolicy<GoogleReasoningLevel>,
  apiKey: string,
): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify(buildGeminiRequestBody(model, request, policy)),
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Pull the model's text out of a Gemini `generateContent` payload, the
 * historical way: the first text part of the first candidate.
 *
 * This is the reading for every model OUTSIDE `GEMINI_4_PROTOCOL_MODELS`, kept
 * exactly as it was; Gemini Helium and Gemini Hydrogen are read by
 * `readGemini4Answer` below.
 *
 * Returns `null` for every shape that carries no text — a blocked candidate, an
 * empty candidate list, a malformed envelope, a non-string `text` — which the
 * caller reports as `empty`. Each step is checked structurally rather than with
 * optional chaining, so an envelope that merely resembles Gemini's cannot be
 * read as one.
 *
 * A whitespace-only string is deliberately RETURNED rather than treated as
 * absent: "the provider generated nothing usable" is the operation's judgement
 * (and `suggest-paper-organization` still makes exactly that call), while this
 * module answers only "did the provider return generated text".
 */
export function extractGeminiText(payload: unknown): string | null {
  if (!isPlainObject(payload)) return null;
  const candidates = payload.candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  const first = candidates[0];
  if (!isPlainObject(first)) return null;
  const content = first.content;
  if (!isPlainObject(content)) return null;
  const parts = content.parts;
  if (!Array.isArray(parts) || parts.length === 0) return null;
  const text = isPlainObject(parts[0]) ? parts[0].text : null;
  if (typeof text !== "string" || text === "") return null;
  return text;
}

/**
 * The `finishReason` that means "the model finished the answer it was asked
 * for" — GEMINI-MODEL-UPGRADE-001A.
 *
 * Google documents `STOP` as the natural stop point. Every other documented
 * value is an outcome a PaperLume request must not treat as a completed answer:
 * `MAX_TOKENS` means PaperLume's own ceiling cut it short (with whatever text
 * was produced still attached), `SAFETY`, `RECITATION`, `BLOCKLIST`,
 * `PROHIBITED_CONTENT` and `SPII` mean Google stopped it,
 * `MALFORMED_FUNCTION_CALL` is the failure Google's Gemini 4 migration
 * checklist warns about for JSON prompts, and `CONTINUATION` means the
 * generation is not finished. An ABSENT value is not completion either: Google
 * documents an empty `finishReason` as "the model has not stopped generating".
 * Gating on the one expected value fails closed on anything new.
 */
const GEMINI_COMPLETE_FINISH_REASON = "STOP";

/**
 * Every `finishReason` the incomplete-response log line may name, as itself:
 * the values Google's `generateContent` reference documents, `STOP` aside.
 * Anything else is logged as `unlisted`, and a missing value as `absent`, so a
 * value Google adds later still produces a bounded line rather than its own
 * text.
 */
const GEMINI_LOGGED_FINISH_REASONS: ReadonlySet<string> = new Set([
  "FINISH_REASON_UNSPECIFIED",
  "MAX_TOKENS",
  "SAFETY",
  "RECITATION",
  "LANGUAGE",
  "OTHER",
  "BLOCKLIST",
  "PROHIBITED_CONTENT",
  "SPII",
  "MALFORMED_FUNCTION_CALL",
  "IMAGE_SAFETY",
  "IMAGE_PROHIBITED_CONTENT",
  "IMAGE_OTHER",
  "NO_IMAGE",
  "IMAGE_RECITATION",
  "UNEXPECTED_TOOL_CALL",
  "TOO_MANY_TOOL_CALLS",
  "MISSING_THOUGHT_SIGNATURE",
  "MALFORMED_RESPONSE",
  "ESCALATION",
  "PUP_LIMITED_DISABLED",
  "CONTINUATION",
]);

/**
 * Every `promptFeedback.blockReason` the log line may name, as itself: the six
 * values Google documents. Anything else is `unlisted`.
 */
const GEMINI_LOGGED_BLOCK_REASONS: ReadonlySet<string> = new Set([
  "BLOCK_REASON_UNSPECIFIED",
  "SAFETY",
  "OTHER",
  "BLOCKLIST",
  "PROHIBITED_CONTENT",
  "IMAGE_SAFETY",
]);

/** A finish reason as the bounded log may print it: an allow-listed literal, `absent` or `unlisted`. */
export function boundedGeminiFinishReason(value: unknown): string {
  if (value === undefined || value === null) return "absent";
  return typeof value === "string" && GEMINI_LOGGED_FINISH_REASONS.has(value) ? value : "unlisted";
}

/** A prompt block reason as the bounded log may print it: an allow-listed literal or `unlisted`. */
export function boundedGeminiBlockReason(value: unknown): string {
  return typeof value === "string" && GEMINI_LOGGED_BLOCK_REASONS.has(value) ? value : "unlisted";
}

/** What a Gemini 4 response holds for the operation: an answer, nothing, or an unfinished generation. */
export type Gemini4Answer =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "empty" }
  /** `detail` is a bounded `finish_reason=…` or `block_reason=…` token for the log line. */
  | { readonly kind: "incomplete"; readonly detail: string };

/**
 * Read the answer out of a Gemini Helium or Gemini Hydrogen `generateContent`
 * payload — GEMINI-MODEL-UPGRADE-001A.
 *
 * In this order, each step checked structurally rather than with optional
 * chaining:
 *
 *   1. `promptFeedback.blockReason` set: Google blocked the PROMPT. That is the
 *      provider declining, the same family of outcome as a refusal, so it is
 *      `incomplete`, not `empty`. Google documents that a blocked prompt
 *      returns no candidates; if one ever came with it, it is not read, because
 *      an answer to a prompt Google says it blocked is not an answer. No
 *      candidates and no block reason is `empty`, as it always was.
 *   2. The first candidate's `finishReason` must be `STOP`. Checked BEFORE the
 *      text is read: a `MAX_TOKENS` candidate still carries text, and that text
 *      is a truncated answer — returning it would hand the operation's parser
 *      half a JSON object and call it a success.
 *   3. The answer is every text part of that candidate that is not a thought,
 *      joined in the order Google returned them. Not the first part and not the
 *      last: Gemini 4 can attach a thought signature to any part — the last
 *      one, or an empty-text part of its own — and Google's own examples walk
 *      every part and set aside the ones marked `thought`. A part counts as an
 *      answer only when `thought` is absent or `false`, so nothing Google marks
 *      as thinking can reach a user-visible field. PaperLume never asks for
 *      thought summaries, so there should be none to set aside.
 *   4. Nothing left is `empty`.
 *
 * The text is returned exactly as sent — no trimming or repair — for the
 * operation's own parser to judge, as the historical reading does.
 */
export function readGemini4Answer(payload: unknown): Gemini4Answer {
  if (!isPlainObject(payload)) return { kind: "empty" };
  const blockReason = gemini4PromptBlockReason(payload);
  if (blockReason !== null) {
    return { kind: "incomplete", detail: `block_reason=${boundedGeminiBlockReason(blockReason)}` };
  }
  const candidates = payload.candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return { kind: "empty" };
  const first = candidates[0];
  if (!isPlainObject(first)) return { kind: "empty" };
  if (first.finishReason !== GEMINI_COMPLETE_FINISH_REASON) {
    return {
      kind: "incomplete",
      detail: `finish_reason=${boundedGeminiFinishReason(first.finishReason)}`,
    };
  }
  const content = first.content;
  if (!isPlainObject(content)) return { kind: "empty" };
  const parts = content.parts;
  if (!Array.isArray(parts)) return { kind: "empty" };

  let text = "";
  for (const part of parts) {
    if (!isPlainObject(part)) continue;
    if (part.thought !== undefined && part.thought !== false) continue;
    if (typeof part.text !== "string") continue;
    text += part.text;
  }
  return text === "" ? { kind: "empty" } : { kind: "text", text };
}

/** `promptFeedback.blockReason` when set (any value but absent or null), else `null`. */
function gemini4PromptBlockReason(payload: Record<string, unknown>): unknown {
  const feedback = payload.promptFeedback;
  if (!isPlainObject(feedback)) return null;
  const reason = feedback.blockReason;
  return reason === undefined ? null : reason;
}

/**
 * The finish reasons Google bills as reported: every input and output token
 * at its rate — GEMINI-MODEL-UPGRADE-001A.
 */
const GEMINI_BILLED_AS_REPORTED_FINISH_REASONS: ReadonlySet<string> = new Set([
  "STOP",
  "MAX_TOKENS",
  "CONTINUATION",
]);

/**
 * Does Google bill this Gemini Helium or Gemini Hydrogen response as the usage
 * it reports? — GEMINI-MODEL-UPGRADE-001A.
 *
 * Google's billing FAQ ("Am I charged for failed, blocked, or canceled
 * requests?", read 2026-12-24) for a unary request such as PaperLume's:
 *
 *   * a blocked prompt (`promptFeedback.blockReason`): nothing is billed;
 *   * `finishReason` `STOP`, `MAX_TOKENS` or `CONTINUATION`: billed as usual;
 *   * `finishReason` `SAFETY`: input billed, output and thinking not;
 *   * any other `finishReason`: nothing is billed.
 *
 * The page also says the usage block can still carry `promptTokenCount` on an
 * unbilled response. An absent finish reason, or no candidate and no block
 * reason, is an outcome the page does not describe, so it is not claimed to be
 * billed as reported either. `false` makes the cost estimate `unpriced`; the
 * tokens are still recorded exactly as reported.
 */
export function gemini4BilledAsReported(payload: unknown): boolean {
  if (!isPlainObject(payload)) return false;
  if (gemini4PromptBlockReason(payload) !== null) return false;
  const candidates = payload.candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return false;
  const first = candidates[0];
  if (!isPlainObject(first)) return false;
  return typeof first.finishReason === "string" &&
    GEMINI_BILLED_AS_REPORTED_FINISH_REASONS.has(first.finishReason);
}

/** The six `UsageMetadata` counts, in the order `readGeminiUsage` destructures them. */
const GEMINI_USAGE_COUNT_FIELDS = [
  "promptTokenCount",
  "cachedContentTokenCount",
  "candidatesTokenCount",
  "toolUsePromptTokenCount",
  "thoughtsTokenCount",
  "totalTokenCount",
] as const;

/**
 * Read Gemini's `usageMetadata` into PaperLume's usage vocabulary —
 * AI-MULTI-PROVIDER-001D.
 *
 * ## Absent means zero HERE, and only here
 *
 * Every count in Google's `UsageMetadata` is a plain proto3 `int32` with no
 * explicit presence (googleapis `generative_service.proto`), and ProtoJSON
 * omits such a field when it holds its default. So inside a PRESENT
 * `usageMetadata`, a missing `cachedContentTokenCount` or `thoughtsTokenCount`
 * is the wire spelling of 0 — no cache hit, no thinking — not an unknown. The
 * other adapters must not borrow this rule: their protocols are not proto3.
 * A missing `usageMetadata` object is different: that is no report at all.
 *
 * ## The guards that make the zero rule safe
 *
 * Reading absence as zero is only honest if a genuinely missing number cannot
 * masquerade as one, so two checks stand behind it:
 *
 *   * `promptTokenCount` and `totalTokenCount` must be positive. PaperLume never
 *     sends an empty prompt, so a zero there is not a usage report.
 *   * `totalTokenCount` must equal one of its documented sums. Google's two
 *     first-party sources disagreed on whether it includes thoughts — the REST
 *     reference said "prompt + thoughts + response candidates", the proto
 *     comment says "prompt + response candidates" — so either sum is accepted
 *     and anything else is rejected. This is what stops a renamed or missing
 *     `candidatesTokenCount` from being read as a false zero. (Read again on
 *     2026-12-24, the REST reference says "prompt + tool-use prompt + thoughts
 *     + response candidates"; with no tools that is the second sum.)
 *
 * ## Tool-use prompt tokens are observed, not modeled
 *
 * `toolUsePromptTokenCount` is "Number of tokens present in tool-use
 * prompt(s)". PaperLume declares no tools, so a positive count is itself an
 * anomaly, and no source says whether it is part of `promptTokenCount`. So it is
 * added to no dimension and to neither accepted total. A report whose total
 * balances only once it is added is rejected, never reconciled. A positive
 * count only marks the report as carrying unmodeled usage, which makes any
 * estimate a lower bound.
 *
 * ## Counts this reader does not know — Gemini 4 models only
 *
 * With `flagUnlistedCounts` (the adapter passes it for the models in
 * `GEMINI_4_PROTOCOL_MODELS`), any OTHER top-level `usageMetadata` member that
 * is a nonzero number — or a nonzero integer in a string, ProtoJSON's int64
 * spelling — also marks the report as carrying unmodeled usage. Google is
 * changing how Gemini 4 caching is billed on 2027-01-12, and a count added for
 * that (or for anything else) would otherwise be dropped in silence while the
 * estimate still claimed to be exact. The arrays and enums Google documents
 * there (`*TokensDetails`, `serviceTier`) are not numbers and never trip it.
 * The historical models are read exactly as before.
 *
 * The total is stored exactly as sent and is never treated as a parent.
 *
 * ## Mapping
 *
 *     promptTokenCount          -> inputTokens (includes cached content, per Google)
 *     cachedContentTokenCount   -> cachedInputTokens (a subset of the prompt)
 *     (no such dimension)       -> cacheWriteInputTokens: not applicable
 *     candidatesTokenCount
 *       + thoughtsTokenCount    -> outputTokens (disjoint counts; Google's price
 *                                  row is "Output price (including thinking
 *                                  tokens)")
 *     thoughtsTokenCount        -> reasoningOutputTokens (a subset of output)
 *     totalTokenCount           -> providerTotalTokens (as reported)
 *     toolUsePromptTokenCount>0 -> unmodeled usage (PaperLume sends no tools)
 *
 * Nothing else is read — not `promptTokensDetails`, not `serviceTier` — and the
 * raw object never leaves this module.
 */
export function readGeminiUsage(
  payload: unknown,
  options: { readonly flagUnlistedCounts?: boolean } = {},
): AiProviderUsage {
  if (!isPlainObject(payload)) return AI_USAGE_NOT_RETURNED;
  const metadata = payload.usageMetadata;
  if (metadata === undefined || metadata === null) return AI_USAGE_NOT_RETURNED;
  if (!isPlainObject(metadata)) return AI_USAGE_INVALID;

  const counts: number[] = [];
  for (const field of GEMINI_USAGE_COUNT_FIELDS) {
    const read = readProviderTokenCount(metadata[field]);
    if (read.kind === "invalid") return AI_USAGE_INVALID;
    // proto3 implicit presence: absent inside a present message is the default.
    counts.push(read.kind === "value" ? read.tokens : 0);
  }
  const [prompt, cached, candidates, toolUse, thoughts, total] = counts;

  if (prompt === 0 || total === 0) return AI_USAGE_INVALID;
  // The two documented totals. `toolUse` is in neither: no first-party source
  // puts it there, so a total that balances only with it added is refused.
  if (total !== prompt + candidates && total !== prompt + candidates + thoughts) {
    return AI_USAGE_INVALID;
  }

  return finalizeReportedUsage(
    {
      inputTokens: reportedTokens(prompt),
      cachedInputTokens: reportedTokens(cached),
      cacheWriteInputTokens: AI_USAGE_NOT_APPLICABLE,
      outputTokens: reportedTokens(candidates + thoughts),
      reasoningOutputTokens: reportedTokens(thoughts),
      providerTotalTokens: reportedTokens(total),
    },
    toolUse > 0 || (options.flagUnlistedCounts === true && hasUnlistedNonzeroCount(metadata)),
  );
}

/** Does `usageMetadata` carry a nonzero count outside the six this reader models? */
function hasUnlistedNonzeroCount(metadata: Record<string, unknown>): boolean {
  for (const [key, value] of Object.entries(metadata)) {
    if ((GEMINI_USAGE_COUNT_FIELDS as readonly string[]).includes(key)) continue;
    if (typeof value === "number" && value !== 0) return true;
    if (typeof value === "string" && /^-?\d+$/.test(value) && Number(value) !== 0) return true;
  }
  return false;
}

/**
 * Send one generation request to Gemini and normalize the outcome.
 *
 * Never throws: a transport failure is already a value from
 * `callGeminiWithRetry`, and the body read — the one remaining throwing step —
 * is caught here. An operation that has consumed a quota unit therefore always
 * reaches its own refund path.
 */
async function generate(
  model: GoogleAiProviderModel,
  request: AiGenerationRequest,
  policy: AiCallPolicy<GoogleReasoningLevel>,
  deps: AiProviderCallDeps,
): Promise<AiProviderResult> {
  const gemini4 = usesGemini4Protocol(model.providerModel);
  // The retry/timeout policy is the transport's, not this adapter's, and not
  // this adapter's to generalise to other providers.
  const call = await callGeminiWithRetry(
    buildGeminiGenerateContentUrl(model),
    buildGeminiRequestInit(model, request, policy, deps.apiKey),
    {
      label: deps.label,
      fetchImpl: deps.fetchImpl,
      sleep: deps.sleep,
      createTimeoutSignal: deps.createTimeoutSignal,
      logger: deps.logger,
    },
  );

  if (!call.ok) {
    // Only the coarse kind and the status cross the boundary — never the
    // provider's body, headers or URL. No body was read, so there is no usage:
    // a timeout in particular is UNKNOWN work, never zero work.
    return call.kind === "http"
      ? {
          ok: false,
          kind: "http",
          status: call.status,
          attempts: call.attempts,
          usage: AI_USAGE_NOT_RETURNED,
        }
      : { ok: false, kind: call.kind, attempts: call.attempts, usage: AI_USAGE_NOT_RETURNED };
  }

  let payload: unknown;
  try {
    payload = await call.response.json();
  } catch {
    // A 2xx whose body is not Gemini JSON at all. The parse error's message can
    // quote the body, so it is discarded here rather than returned or logged.
    return {
      ok: false,
      kind: "unreadable_response",
      attempts: call.attempts,
      usage: AI_USAGE_NOT_RETURNED,
    };
  }

  // Read once, from the same payload the text comes from, and returned on the
  // `empty` and `incomplete_response` paths too: the counts are what Google
  // reported about this request, whatever its outcome. Whether Google BILLS
  // them is a separate fact: on a Gemini 4 model, an outcome it does not bill
  // as reported (a blocked prompt, a non-standard stop) is marked so that no
  // list-price amount is computed from them. The historical models are read
  // exactly as before.
  const reported = readGeminiUsage(payload, { flagUnlistedCounts: gemini4 });
  const usage: AiProviderUsage =
    gemini4 && reported.kind === "reported" && !gemini4BilledAsReported(payload)
      ? Object.freeze({ ...reported, notBilledAsReported: true as const })
      : reported;

  if (!gemini4) {
    // The historical reading, unchanged: first candidate, first part, no
    // finish-reason check.
    const text = extractGeminiText(payload);
    if (text === null) return { ok: false, kind: "empty", attempts: call.attempts, usage };
    return { ok: true, text, attempts: call.attempts, usage };
  }

  const answer = readGemini4Answer(payload);
  if (answer.kind === "incomplete") {
    // Only the bounded kind crosses the boundary. The log line names the
    // reason as an allow-listed literal, because a truncation, a safety stop
    // and a blocked prompt are different diagnoses with the same user-facing
    // result — and never Google's `finishMessage`, which is prose.
    deps.logger?.warn(
      `${deps.label} provider_incomplete_response ${answer.detail} attempt=${call.attempts} retry=0`,
    );
    return { ok: false, kind: "incomplete_response", attempts: call.attempts, usage };
  }
  if (answer.kind === "empty") {
    return { ok: false, kind: "empty", attempts: call.attempts, usage };
  }
  return { ok: true, text: answer.text, attempts: call.attempts, usage };
}

/** The Google adapter — registered since AI-MULTI-PROVIDER-001A. */
export const GOOGLE_AI_PROVIDER_ADAPTER: AiProviderAdapter<
  typeof GOOGLE_AI_PROVIDER,
  GoogleReasoningLevel
> = {
  provider: GOOGLE_AI_PROVIDER,
  reasoningLevels: GOOGLE_REASONING_LEVELS,
  supportsReasoningLevel: isGoogleReasoningLevel,
  supportsReasoningLevelForModel: supportsGoogleReasoningLevelForModel,
  generate,
};
