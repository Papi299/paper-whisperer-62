// Paperlume's SYSTEM-DEFAULT Gemini model configuration.
//
// This is the model every AI request uses unless a *specific* authenticated,
// currently-entitled caller has a valid saved preference — see
// `_shared/aiModelSelection.ts` (AI-MODEL-SELECTION-001B, C33). It remains the
// authoritative system default and the safe fallback for every fallible step of
// that per-user resolution, so it is on the path of every AI request whether or
// not a preference is honoured.
//
// ## What changed about the old "can never disagree" invariant
//
// This module used to promise that `analyze-paper` and
// `get-gemini-provider-quota` "can never silently disagree about which model is
// in use". Half of that is still true and half of it is no longer:
//
//   * They can never disagree about the SYSTEM DEFAULT. All three callers
//     (`analyze-paper`, `suggest-paper-organization`, `get-gemini-provider-quota`)
//     still resolve it here, from the one `GEMINI_MODEL` value.
//
//   * They CAN now legitimately differ about the model a given generation
//     request actually used. An entitled user with a valid saved preference has
//     their Analyze/Suggest call routed to that model, while
//     `get-gemini-provider-quota` deliberately keeps reporting the configured
//     system default — it is system-wide provider monitoring, not a per-user
//     routing endpoint. That divergence is the feature, not drift.
//
// Pure module: no Deno APIs, no remote imports. The Deno callers read the
// environment (Deno.env.get("GEMINI_MODEL")) and pass the value to
// resolveGeminiModel(); Node/Vitest can import and test resolveGeminiModel
// directly without a Deno runtime.
//
// ## The fallback — GEMINI-MODEL-UPGRADE-001A, GEMINI-HYDROGEN-ONLY-001D
//
// DEFAULT_GEMINI_MODEL is what every caller uses when GEMINI_MODEL is unset or
// blank. Until 001A it was `gemini-flash-latest`, a floating alias: Google can
// point it at a different model without notice, so the fallback was a model
// nobody here had chosen, priced or reviewed (the price book cannot price an
// alias at all). 001A made it `gemini-helium`, an explicit, stable model id.
//
// It is now `gemini-4-hydrogen` (001D). The 001B and 001C canaries found Gemini
// Helium's Suggest too slow to serve: it hit the 90-second timeout at Automatic
// `medium` and again at `low`, while Gemini Hydrogen answered the same request
// quickly. The owner decided to roll out Gemini Hydrogen alone and abandon
// Helium, so no fallback, default or implicit path may resolve to Helium.
// `gemini-helium` stays in the protocol table below only so that its history —
// telemetry and price records written by the canaries — keeps its meaning.
// Nothing in the code names it as a default. Its catalog row stays staged (no
// signed-in user can choose it) until the Hydrogen-only cutover, migration
// 20261224231518, retires it; after that a stale saved Helium preference falls
// back to the system default instead of reaching Google.
//
// The value Production actually sets is deployment state, not a source fact,
// and is recorded in docs/deployment.md rather than asserted here. Whatever it
// is, it reaches a provider only as the system default — the catalog decides
// which models a user may choose, never which model is the default (C34). An
// explicit value is used as written, so `gemini-3.5-flash` keeps working until
// the operator moves GEMINI_MODEL to `gemini-4-hydrogen`.

/** The system-default Gemini model when GEMINI_MODEL is unset or blank. Behavioral fallback. */
export const DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen";

/**
 * Resolve the configured Gemini model from an optional env value, trimming
 * whitespace and falling back to DEFAULT_GEMINI_MODEL when unset/empty. Pure.
 */
export function resolveGeminiModel(envValue: string | undefined | null): string {
  if (typeof envValue === "string") {
    const trimmed = envValue.trim();
    if (trimmed.length > 0) return trimmed;
  }
  return DEFAULT_GEMINI_MODEL;
}

/**
 * The Gemini models that get the Gemini 4 wire protocol, and the thinking
 * levels each one accepts — GEMINI-MODEL-UPGRADE-001A.
 *
 * Exactly the two models 001A reviewed field by field against Google's own
 * documentation: Gemini Helium and Gemini Hydrogen. For them the Google adapter
 * sends PaperLume's output ceiling as `generationConfig.maxOutputTokens` and
 * `cacheControl: { mode: "OFF" }`, and reads the answer only from a candidate
 * that finished with `STOP`, joining its non-thought text parts.
 * `aiReasoningPolicy.ts` sets the ceilings these two models receive.
 *
 * The level lists are Google's, read on 2026-12-24 from its thinking guide and
 * model pages: Helium accepts `minimal`, `low`, `medium`, `high` and `xhigh`;
 * Hydrogen accepts the same less `minimal`, which Google says it rejects with an
 * error.
 * They are not a second catalog. `ai_model_catalog.reasoning_levels` still
 * decides which levels a user is offered and which one a request resolves to.
 * These lists only stop a level from being SENT to a model Google says will
 * refuse it, so that if the catalog row and Google ever disagree, the request
 * falls back to the provider default instead of becoming a 400.
 *
 * Every other Gemini model string — the four Gemini Flash models PaperLume
 * served before 001A, a floating alias, or any other value GEMINI_MODEL names —
 * keeps exactly the request and reading it had before: no ceiling, no cache
 * control, the first text part of the first candidate, and the four levels the
 * adapter has always accepted. The rule is opt-in rather than opt-out because
 * one of its fields is family-specific: Google documents `cacheControl` for the
 * Gemini 4 caching model and says Gemini 3 caching does not change, and sending
 * it to a model nobody here reviewed could turn every request into a 400.
 * Staging the new models therefore cannot change how the four live Flash models
 * are called, and the reverse artifact re-opens them on the protocol their
 * traffic was measured on.
 *
 * This is NOT an allowlist. Which models PaperLume may call is still decided by
 * `ai_model_catalog` alone (C33/C35); this map only chooses how a request to a
 * Gemini model is written and read. A model staged later that should get this
 * protocol needs its own review and one entry here.
 */
export const GEMINI_4_PROTOCOL_MODEL_LEVELS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "gemini-helium": Object.freeze(["minimal", "low", "medium", "high", "xhigh"]),
  "gemini-4-hydrogen": Object.freeze(["low", "medium", "high", "xhigh"]),
});

/** The models in `GEMINI_4_PROTOCOL_MODEL_LEVELS`. */
export const GEMINI_4_PROTOCOL_MODELS: ReadonlySet<string> = new Set(
  Object.keys(GEMINI_4_PROTOCOL_MODEL_LEVELS),
);

/** Does this Gemini model get the Gemini 4 wire protocol? Exact match only. */
export function usesGemini4Protocol(providerModel: string): boolean {
  return GEMINI_4_PROTOCOL_MODELS.has(providerModel);
}

/**
 * The thinking levels the Google adapter has always sent to a model outside
 * `GEMINI_4_PROTOCOL_MODELS` — the vocabulary before 001A added `xhigh`, which
 * no Gemini Flash model has.
 */
export const GEMINI_LEGACY_PROTOCOL_LEVELS: readonly string[] = Object.freeze([
  "minimal",
  "low",
  "medium",
  "high",
]);

/**
 * May this level be sent to this Gemini model as `thinkingLevel`?
 *
 * For Gemini Helium and Gemini Hydrogen, exactly the levels Google lists for
 * that model. For every other model string, the four levels the adapter has
 * always sent; which of those a Flash model accepts stays its catalog row's
 * business, as it always was.
 */
export function geminiModelAcceptsLevel(providerModel: string, level: string): boolean {
  const levels = Object.prototype.hasOwnProperty.call(GEMINI_4_PROTOCOL_MODEL_LEVELS, providerModel)
    ? GEMINI_4_PROTOCOL_MODEL_LEVELS[providerModel]
    : GEMINI_LEGACY_PROTOCOL_LEVELS;
  return levels.includes(level);
}
