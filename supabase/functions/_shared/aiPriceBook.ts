// PaperLume's AI list-price book — AI-MULTI-PROVIDER-001D.
//
// Immutable, effective-dated records of what a provider PUBLISHES as the
// price of one model's tokens. Consumed by `aiCostEstimate.ts`, and by nothing
// that decides anything: this is cost data, not an allowlist. A model with no
// record here is still routed exactly as `ai_model_catalog` says — its cost
// estimate is simply `unpriced`, and says so.
//
// ## What a record is, and is not
//
// A record is the provider's STANDARD, paid-tier list price, per million
// tokens, in USD, over a stated validity window. It is NOT what PaperLume is
// invoiced. PaperLume has no billing evidence at all: the Google project runs
// on the Gemini Free Tier (C29), and a list-price estimate for a request that
// cost nothing is still a useful number — it is what the request WOULD cost at
// published rates — but it must never be read as a charge. The persisted column
// is named for that reason (`list_price_estimate_usd`).
//
// ## Why history cannot drift
//
// Every persisted estimate stores the id of the record it used AND the rates it
// applied. Editing, superseding or deleting a record here later therefore
// changes no stored row: the database re-derives nothing from this module, and
// a row's own CHECK proves its amount from its own tokens and rates. A price
// change is a NEW record with a later `validFrom` — never an edit of an old one.
//
// ## Rules every record obeys (pinned by `aiPriceBook.test.ts`)
//
//   * `id` is `<provider>/<providerModel>@<YYYY-MM-DD>`, unique, never reused.
//   * `validFrom` is inclusive and `validUntil` exclusive, both UTC instants;
//     two records for one model never overlap, so a lookup is never a choice.
//   * rates are decimal STRINGS with at most 9 fractional digits, never floats,
//     so the estimate is exact integer arithmetic end to end.
//   * `outputUsdPerMTok` covers reasoning/thinking tokens — every current
//     provider documents reasoning as billed as output — so there is no
//     separate reasoning rate to double-count.
//   * a `null` cache rate means "this record prices no such tokens": a request
//     that REPORTS such tokens is `unpriced`, never priced at some other rate.
//   * only models whose price was verified on a first-party pricing page are
//     here, with the page and the date of verification.
//
// ## The seeded set
//
// The four Google models Production can route to today, plus the two paid models
// AI-MULTI-PROVIDER-001E stages in `ai_model_catalog`. The paid rates were
// re-verified from each provider's own pricing page on the day they were added
// (2026-09-17) rather than copied from the 001B/001C source comments, which were
// written to describe a protocol and never claimed to be a price.
//
// AI-MODEL-CATALOG-REFRESH-001A appends the three staged replacements — Claude
// Sonnet 5.5, Claude Opus 5.5 and GPT-6.1 Sol — read from the same first-party
// pages on 2026-09-30. The Sonnet 5 and Terra records stay exactly as they were
// and stay open-ended: both models remain selectable while the replacements are
// staged, so their requests must stay priceable. Retiring a model later is a
// catalog change, not a reason to edit its price history.
//
// AI-MODEL-CATALOG-REFRESH-002A appends GPT-6.2 Sol, the staged replacement for
// GPT-6.1 Sol, read 2026-12-16. GPT-6.1 Sol's record is untouched for the same
// reason.
//
// ANTHROPIC-MODEL-UPGRADE-001B appends Claude Sonnet 5.6 and Claude Opus 5.6,
// the staged replacements for the two 5.5 models, read 2026-12-23. Every 5.5
// record stays exactly as it was, and the open ones stay open: the 5.5 models
// remain selectable while their replacements are staged.
//
// GEMINI-MODEL-UPGRADE-001A appends Gemini Helium and Gemini Hydrogen, the
// staged replacements for the four Gemini Flash models, read 2026-12-24. Every
// Flash record stays exactly as it was, and the open ones stay open: they are
// what the stored estimates used, and the Flash models stay routable until the
// cutover retires them. GEMINI-HYDROGEN-ONLY-001D's cutover opens only Gemini
// Hydrogen and retires Gemini Helium in place, at 170. The Helium record stays,
// as every Flash record does.
//
// Pricing a model here does not make it reachable. These records exist so that
// the FIRST paid request is measured rather than guessed at: a request whose
// cost is `unpriced` is honest but useless for deciding whether a paid provider
// is affordable, and the Phase-7 canaries are exactly where that number is
// wanted.
//
// ## The 2027-01-01 Gemini price change
//
// Google's page (last updated 2026-09-11 UTC, read 2026-09-13) prices Gemini
// 3.6/3.7/3.8 Flash at one rate "through December 31, 2026" and another
// "starting January 1, 2027" — and names no timezone. Rather than guess one,
// the first record ends at the earliest instant it is January 1 anywhere
// (2026-12-31T10:00Z, UTC+14) and the second starts at the latest instant it is
// still December 31 anywhere (2027-01-01T12:00Z, UTC−12). A request inside that
// window is honestly `unpriced`. Nothing is interpolated.
//
// ## The 2026-10-07 Claude Sonnet 5.5 cache-read cut
//
// Anthropic's release notes dated October 7, 2026 lower Sonnet 5.5 cache reads
// from $0.20 to $0.10 and say "Cache writes and all other prices are unchanged".
// They give a date but no time or timezone, so the same convention applies: the
// first record ends at the earliest instant it is October 7 anywhere
// (2026-10-06T10:00Z, UTC+14) and the new rate starts once October 7 is over
// everywhere (2026-10-08T12:00Z, UTC−12).
//
// Unlike the Gemini change, only ONE rate moved. Leaving the window empty would
// also unprice ordinary uncached requests, whose price never changed, so a
// record covers it with the known rates and a `null` cache-read rate: an
// uncached request keeps its exact estimate, and one that reports cache reads is
// `unpriced` instead of being given a rate nobody can date to the hour.
//
// These are the only records whose `validFrom` precedes the day they were read.
// The provider dated the change itself, so that is its published fact, not an
// assumption about prices nobody here observed.
//
// ## What Google's pages say about the Flash models now
//
// Read again on 2026-12-24, Google's deprecations page says requests to
// `gemini-3.5-flash` are now routed to `gemini-3.6-flash`, and requests to
// `gemini-3.7-flash` to `gemini-3.8-flash`, and its pricing page no longer
// lists either routed model. Their records are not edited: a record says what
// Google published on the day it was read, and nothing here can tell which
// model, or which price, Google applies to a routed request. Estimates for
// those two models are estimates at the price they were published at, nothing
// more.
//
// ## Gemini 4 cache writes from 2027-01-12
//
// From January 12, 2027 Google bills cache WRITES on every Gemini 4 model at
// 1.25x the input rate, and its usage report has no count for them. PaperLume
// turns cache writes off on every Gemini Helium and Gemini Hydrogen request
// (`cacheControl: { mode: "OFF" }`, see `googleAiProvider.ts`), so their input
// is billed at the ordinary rate these records hold. If Google adds a usage
// count for cache writes, the adapter flags it as unmodeled usage instead of
// dropping it, so the estimate is marked as a lower bound.
//
// Pure module: no Deno APIs, no remote imports, no I/O.

/** The basis every record here is quoted on. Stated once so no record differs. */
export const AI_LIST_PRICE_BASIS = "provider_standard_paid_tier_list_price" as const;

export interface AiListPriceRecord {
  /** `<provider>/<providerModel>@<YYYY-MM-DD>`. Persisted on every estimate. */
  readonly id: string;
  readonly provider: string;
  readonly providerModel: string;
  /** Inclusive, ISO-8601 UTC instant. */
  readonly validFrom: string;
  /** Exclusive, ISO-8601 UTC instant; `null` until a successor is published. */
  readonly validUntil: string | null;
  /** USD per 1,000,000 ordinary (uncached) input tokens. */
  readonly inputUsdPerMTok: string;
  /** USD per 1,000,000 input tokens served from a prompt cache; `null` = unpriced. */
  readonly cachedInputUsdPerMTok: string | null;
  /** USD per 1,000,000 input tokens written to a prompt cache; `null` = unpriced. */
  readonly cacheWriteInputUsdPerMTok: string | null;
  /** USD per 1,000,000 output tokens, reasoning included. */
  readonly outputUsdPerMTok: string;
  /**
   * The largest total input this record prices, or `null` when the provider
   * publishes no prompt-size tier for the model. A request above it is
   * `unpriced` rather than priced at a tier the record does not describe.
   */
  readonly maxInputTokens: number | null;
  /** The first-party page the rates were read from. */
  readonly sourceUrl: string;
  /** The date (UTC) the rates were read from `sourceUrl`. */
  readonly verifiedOn: string;
}

const GOOGLE_PRICING_URL = "https://ai.google.dev/gemini-api/docs/pricing";
const VERIFIED_2026_09_13 = "2026-09-13";

/**
 * Nothing before the day the rates were verified: an earlier date would be a
 * claim about prices nobody here observed, and no event can predate the code
 * that records it.
 */
const FROM_VERIFICATION = "2026-09-13T00:00:00Z";
/** Earliest instant it is 2027-01-01 anywhere (UTC+14). See the header. */
const GEMINI_2026_RATE_ENDS = "2026-12-31T10:00:00Z";
/** Latest instant it is still 2026-12-31 anywhere (UTC−12). See the header. */
const GEMINI_2027_RATE_STARTS = "2027-01-01T12:00:00Z";

function gemini(
  providerModel: string,
  idDate: string,
  validFrom: string,
  validUntil: string | null,
  rates: { input: string; cachedInput: string; output: string },
): AiListPriceRecord {
  return Object.freeze({
    id: `google/${providerModel}@${idDate}`,
    provider: "google",
    providerModel,
    validFrom,
    validUntil,
    inputUsdPerMTok: rates.input,
    // Google's "Context caching price" — what a reported
    // `cachedContentTokenCount` is priced at. The per-hour STORAGE price only
    // applies to explicit caches, which PaperLume never creates.
    cachedInputUsdPerMTok: rates.cachedInput,
    // Google's usage has no cache-WRITE dimension at all (it is
    // `not_applicable`, never reported), so there is no rate to hold.
    cacheWriteInputUsdPerMTok: null,
    // The page's row is "Output price (including thinking tokens)".
    outputUsdPerMTok: rates.output,
    // No prompt-size tier is published for these models.
    maxInputTokens: null,
    sourceUrl: GOOGLE_PRICING_URL,
    verifiedOn: VERIFIED_2026_09_13,
  });
}

const GEMINI_FLASH_2026 = { input: "0.75", cachedInput: "0.075", output: "3.75" };
const GEMINI_FLASH_2027 = { input: "1.50", cachedInput: "0.15", output: "7.50" };

// ─────────────────────────────────────────────────────────────────────────────
// The paid providers — AI-MULTI-PROVIDER-001E, verified 2026-09-17
// ─────────────────────────────────────────────────────────────────────────────

const ANTHROPIC_PRICING_URL = "https://platform.claude.com/docs/en/about-claude/pricing";
const OPENAI_TERRA_PRICING_URL = "https://developers.openai.com/api/docs/models/gpt-5.6-terra";
const VERIFIED_2026_09_17 = "2026-09-17";
/** See `FROM_VERIFICATION`: a record never predates the day it was read. */
const FROM_VERIFICATION_001E = "2026-09-17T00:00:00Z";

/**
 * OpenAI's published standard-tier prompt-size threshold, shared by every
 * OpenAI model priced here: `gpt-5.6-terra` (read 2026-09-17), `gpt-6.1-sol`
 * (read 2026-09-30) and `gpt-6.2-sol` (read 2026-12-16).
 *
 * Every one of those pages prices a request above 272K input tokens at a
 * long-context tier applied to the WHOLE request, not to the excess — Terra's
 * page says 2x input and 1.5x output, both Sol pages add the cache rates to the
 * 2x. That is a second tier a record's four rates cannot express, so each record
 * stops here and a larger request is `unpriced` rather than understated at
 * short-context rates.
 *
 * `maxInputTokens` is compared with `>`, which lines up exactly with the pages'
 * wording: a request of precisely 272,000 input tokens is still priced by the
 * record, and 272,001 is not.
 *
 * Named for the provider rather than for one model because the boundary is the
 * same published fact for all of them; a model whose page ever publishes a
 * different boundary gets its own constant, never an edit of this one.
 *
 * PaperLume's own prompts are nowhere near it — Suggest is hard-bounded far
 * below and Analyze is a title plus an abstract — so this is a correctness
 * property of the book rather than a case anyone expects to hit.
 */
const OPENAI_STANDARD_TIER_MAX_INPUT_TOKENS = 272_000;

// ─────────────────────────────────────────────────────────────────────────────
// The staged replacements — AI-MODEL-CATALOG-REFRESH-001A, verified 2026-09-30
// ─────────────────────────────────────────────────────────────────────────────

const OPENAI_SOL_PRICING_URL = "https://developers.openai.com/api/docs/models/gpt-6.1-sol";
const VERIFIED_2026_09_30 = "2026-09-30";
/** See `FROM_VERIFICATION`: a record never predates the day it was read. */
const FROM_VERIFICATION_REFRESH_001A = "2026-09-30T00:00:00Z";

// ─────────────────────────────────────────────────────────────────────────────
// GPT-6.2 Sol and the Sonnet 5.5 cache-read cut — AI-MODEL-CATALOG-REFRESH-002A
// ─────────────────────────────────────────────────────────────────────────────

const OPENAI_SOL_62_PRICING_URL = "https://developers.openai.com/api/docs/models/gpt-6.2-sol";
const VERIFIED_2026_12_16 = "2026-12-16";
/** See `FROM_VERIFICATION`: a record never predates the day it was read. */
const FROM_VERIFICATION_REFRESH_002A = "2026-12-16T00:00:00Z";
/** Earliest instant it is 2026-10-07 anywhere (UTC+14). See the header. */
const SONNET_55_OLD_CACHE_READ_RATE_ENDS = "2026-10-06T10:00:00Z";
/** First instant 2026-10-07 is over everywhere (UTC−12). See the header. */
const SONNET_55_NEW_CACHE_READ_RATE_STARTS = "2026-10-08T12:00:00Z";

// ─────────────────────────────────────────────────────────────────────────────
// Claude Sonnet 5.6 and Claude Opus 5.6 — ANTHROPIC-MODEL-UPGRADE-001B
// ─────────────────────────────────────────────────────────────────────────────

const VERIFIED_2026_12_23 = "2026-12-23";
/** See `FROM_VERIFICATION`: a record never predates the day it was read. */
const FROM_VERIFICATION_UPGRADE_001B = "2026-12-23T00:00:00Z";

// ─────────────────────────────────────────────────────────────────────────────
// Gemini Helium and Gemini Hydrogen — GEMINI-MODEL-UPGRADE-001A
// ─────────────────────────────────────────────────────────────────────────────

const VERIFIED_2026_12_24 = "2026-12-24";
/** See `FROM_VERIFICATION`: a record never predates the day it was read. */
const FROM_VERIFICATION_GEMINI_001A = "2026-12-24T00:00:00Z";

/** Every list-price record PaperLume knows. Append only. */
export const AI_LIST_PRICE_RECORDS: readonly AiListPriceRecord[] = Object.freeze([
  gemini("gemini-3.5-flash", VERIFIED_2026_09_13, FROM_VERIFICATION, null, {
    input: "1.50",
    cachedInput: "0.15",
    output: "9.00",
  }),
  gemini("gemini-3.6-flash", VERIFIED_2026_09_13, FROM_VERIFICATION, GEMINI_2026_RATE_ENDS, GEMINI_FLASH_2026),
  gemini("gemini-3.6-flash", "2027-01-01", GEMINI_2027_RATE_STARTS, null, GEMINI_FLASH_2027),
  gemini("gemini-3.7-flash", VERIFIED_2026_09_13, FROM_VERIFICATION, GEMINI_2026_RATE_ENDS, GEMINI_FLASH_2026),
  gemini("gemini-3.7-flash", "2027-01-01", GEMINI_2027_RATE_STARTS, null, GEMINI_FLASH_2027),
  gemini("gemini-3.8-flash", VERIFIED_2026_09_13, FROM_VERIFICATION, GEMINI_2026_RATE_ENDS, GEMINI_FLASH_2026),
  gemini("gemini-3.8-flash", "2027-01-01", GEMINI_2027_RATE_STARTS, null, GEMINI_FLASH_2027),

  /**
   * Claude Sonnet 5 — Anthropic's published table, read 2026-09-17:
   * base input $2, 5m cache writes $2.50, 1h cache writes $4,
   * cache hits and refreshes $0.20, output $10, all per MTok.
   *
   * ## Why `cacheWriteInputUsdPerMTok` is null, and is not $2.50
   *
   * Anthropic publishes TWO cache-write rates — $2.50 for a 5-minute write and
   * $4.00 for a 1-hour write — and this schema holds one. Which of the two a
   * given request used is a fact the adapter can only sometimes recover:
   * `readAnthropicUsage` maps the FLAT `cache_creation_input_tokens` field into
   * `cacheWriteInputTokens`, and Anthropic documents that field as the SUM over
   * both buckets. The per-bucket `cache_creation` breakdown that would split
   * them is only CONDITIONALLY present — Anthropic documents it as appearing
   * when a 1-hour TTL is used, when TTLs are mixed, or when a server tool
   * caches — so its absence is not proof that every token was a 5-minute write.
   *
   * Putting $2.50 here would therefore price an unknown mixture at the cheaper
   * of two rates and label the result `estimated`. The lower-bound machinery
   * does not save it: `unmodeledUsage` is raised from the breakdown object, so
   * in exactly the case where the breakdown is missing the flag reads false and
   * the estimate would claim to be exact.
   *
   * `null` is the truthful encoding of "this record prices no such tokens", and
   * `estimateAiListPriceCost` turns any positive cache write into `unpriced`.
   * PaperLume sends no `cache_control` and Anthropic caching is opt-in, so the
   * expected value of that dimension is a reported 0 — which prices fine, since
   * the unpriced branch is guarded on `> 0`. A nonzero one would mean Anthropic
   * began caching work PaperLume never asked it to cache, and `unpriced` is the
   * right answer to that until somebody has looked at it.
   *
   * Cache READS are not ambiguous — one rate, whatever the write's TTL was — so
   * they are priced at $0.20.
   *
   * No prompt-size tier: Anthropic prices the full 1M context window at
   * standard rates for Claude 4.6 and later, so `maxInputTokens` is null.
   */
  Object.freeze({
    id: `anthropic/claude-sonnet-5@${VERIFIED_2026_09_17}`,
    provider: "anthropic",
    providerModel: "claude-sonnet-5",
    validFrom: FROM_VERIFICATION_001E,
    validUntil: null,
    inputUsdPerMTok: "2.00",
    cachedInputUsdPerMTok: "0.20",
    cacheWriteInputUsdPerMTok: null,
    outputUsdPerMTok: "10.00",
    maxInputTokens: null,
    sourceUrl: ANTHROPIC_PRICING_URL,
    verifiedOn: VERIFIED_2026_09_17,
  }),

  /**
   * GPT-5.6 Terra — OpenAI's model page, read 2026-09-17: input $2, cached
   * input $0.20, output $12 per MTok, with cache writes billed at 1.25x the
   * uncached input rate ($2.50).
   *
   * ## Why this one DOES carry a cache-write rate
   *
   * The mirror image of the Anthropic record above, and the difference is
   * evidence, not preference. OpenAI publishes exactly ONE cache-write rate —
   * there are no TTL classes to confuse — and the Responses API reports the
   * dimension in its own field, `input_tokens_details.cache_write_tokens`,
   * which `readOpenAiUsage` maps straight through. One rate, one unambiguous
   * count: $2.50 prices it truthfully.
   *
   * It is also a dimension that can genuinely arrive here unasked. GPT-5.6 and
   * later cache implicitly, so a cache write can happen on a request that
   * requested none — which is precisely why this rate is worth holding, and why
   * a response that OMITS `cache_write_tokens` leaves it unreported and the
   * estimate `usage_incomplete` rather than guessing it was zero.
   *
   * `maxInputTokens` stops this record at the documented 272K threshold; see
   * `OPENAI_STANDARD_TIER_MAX_INPUT_TOKENS`. No second record is written
   * for the long-context tier: its 2x input and 1.5x output multipliers are two
   * different multipliers on one request, which the four-rate shape here can
   * express only by accident, and `unpriced` is the honest alternative.
   */
  Object.freeze({
    id: `openai/gpt-5.6-terra@${VERIFIED_2026_09_17}`,
    provider: "openai",
    providerModel: "gpt-5.6-terra",
    validFrom: FROM_VERIFICATION_001E,
    validUntil: null,
    inputUsdPerMTok: "2.00",
    cachedInputUsdPerMTok: "0.20",
    cacheWriteInputUsdPerMTok: "2.50",
    outputUsdPerMTok: "12.00",
    maxInputTokens: OPENAI_STANDARD_TIER_MAX_INPUT_TOKENS,
    sourceUrl: OPENAI_TERRA_PRICING_URL,
    verifiedOn: VERIFIED_2026_09_17,
  }),

  /**
   * Claude Sonnet 5.5 — Anthropic's published table, read 2026-09-30: base
   * input $2, 5m cache writes $2.50, 1h cache writes $4, cache hits and
   * refreshes $0.20, output $10, all per MTok. The same five numbers as Claude
   * Sonnet 5, which is why the test suite pins the id and the model string
   * rather than the rates to tell the two records apart.
   *
   * `cacheWriteInputUsdPerMTok` is null for exactly the reason the Sonnet 5
   * record above gives: two published cache-write rates, one summed usage field,
   * and a per-bucket breakdown that is only conditionally present. PaperLume
   * sends no `cache_control`, so the expected reported cache write is 0, which
   * prices fine; a positive one is `unpriced` rather than guessed.
   *
   * No prompt-size tier: Anthropic prices the full 1M context window at
   * standard rates for Claude 4.6 and later models.
   */
  Object.freeze({
    id: `anthropic/claude-sonnet-5-5@${VERIFIED_2026_09_30}`,
    provider: "anthropic",
    providerModel: "claude-sonnet-5-5",
    validFrom: FROM_VERIFICATION_REFRESH_001A,
    // Closed by 002A when the cache-read cut below superseded it; no rate here
    // was edited, and an event already priced by this id keeps it.
    validUntil: SONNET_55_OLD_CACHE_READ_RATE_ENDS,
    inputUsdPerMTok: "2.00",
    cachedInputUsdPerMTok: "0.20",
    cacheWriteInputUsdPerMTok: null,
    outputUsdPerMTok: "10.00",
    maxInputTokens: null,
    sourceUrl: ANTHROPIC_PRICING_URL,
    verifiedOn: VERIFIED_2026_09_30,
  }),

  /**
   * Claude Opus 5.5 — Anthropic's published table, read 2026-09-30: base input
   * $4, 5m cache writes $5, 1h cache writes $8, cache hits and refreshes $0.20,
   * output $20, all per MTok.
   *
   * The cache-hit rate is NOT the usual 0.1x: Anthropic's table footnotes that
   * cache hits on Opus 5.5 are priced at 0.05x base input, which is $0.20, not
   * the $0.40 the standard multiplier would give. The record carries the
   * published number.
   *
   * Cache writes are null for the same two-rates-one-field reason as both
   * Sonnet records, and there is no prompt-size tier.
   */
  Object.freeze({
    id: `anthropic/claude-opus-5-5@${VERIFIED_2026_09_30}`,
    provider: "anthropic",
    providerModel: "claude-opus-5-5",
    validFrom: FROM_VERIFICATION_REFRESH_001A,
    validUntil: null,
    inputUsdPerMTok: "4.00",
    cachedInputUsdPerMTok: "0.20",
    cacheWriteInputUsdPerMTok: null,
    outputUsdPerMTok: "20.00",
    maxInputTokens: null,
    sourceUrl: ANTHROPIC_PRICING_URL,
    verifiedOn: VERIFIED_2026_09_30,
  }),

  /**
   * GPT-6.1 Sol — OpenAI's model page, read 2026-09-30: input $2.00, cached
   * input $0.10 ("5% of the uncached input token rate"), cache writes $2.50
   * ("1.25x the uncached input token rate"), output $10.00, per MTok.
   *
   * Carries a cache-write rate for the reason the Terra record does: OpenAI
   * publishes ONE cache-write rate, and the Responses API reports the dimension
   * in its own `input_tokens_details.cache_write_tokens` field.
   *
   * `maxInputTokens` stops at the same published 272K boundary as Terra; above
   * it Sol's page applies 2x input AND cache rates and 1.5x output to the full
   * request, which this record cannot express, so such a request is `unpriced`.
   */
  Object.freeze({
    id: `openai/gpt-6.1-sol@${VERIFIED_2026_09_30}`,
    provider: "openai",
    providerModel: "gpt-6.1-sol",
    validFrom: FROM_VERIFICATION_REFRESH_001A,
    validUntil: null,
    inputUsdPerMTok: "2.00",
    cachedInputUsdPerMTok: "0.10",
    cacheWriteInputUsdPerMTok: "2.50",
    outputUsdPerMTok: "10.00",
    maxInputTokens: OPENAI_STANDARD_TIER_MAX_INPUT_TOKENS,
    sourceUrl: OPENAI_SOL_PRICING_URL,
    verifiedOn: VERIFIED_2026_09_30,
  }),

  /**
   * Claude Sonnet 5.5 across the undated hours of the 2026-10-07 cache-read cut
   * (see the header). Every rate that did not change, and `null` for the one
   * whose switch-over instant Anthropic did not publish.
   */
  Object.freeze({
    id: "anthropic/claude-sonnet-5-5@2026-10-06",
    provider: "anthropic",
    providerModel: "claude-sonnet-5-5",
    validFrom: SONNET_55_OLD_CACHE_READ_RATE_ENDS,
    validUntil: SONNET_55_NEW_CACHE_READ_RATE_STARTS,
    inputUsdPerMTok: "2.00",
    cachedInputUsdPerMTok: null,
    cacheWriteInputUsdPerMTok: null,
    outputUsdPerMTok: "10.00",
    maxInputTokens: null,
    sourceUrl: ANTHROPIC_PRICING_URL,
    verifiedOn: VERIFIED_2026_12_16,
  }),

  /**
   * Claude Sonnet 5.5 — Anthropic's published table, read 2026-12-16: base input
   * $2, 5m cache writes $2.50, 1h cache writes $4, cache hits and refreshes
   * $0.10, output $10, all per MTok. Only the cache-hit rate differs from the
   * 2026-09-30 record: 0.05x base input instead of 0.1x, announced in
   * https://platform.claude.com/docs/en/release-notes/overview (October 7, 2026).
   *
   * Cache writes stay null for the two-rates-one-field reason the Sonnet 5
   * record gives, and there is still no prompt-size tier.
   */
  Object.freeze({
    id: "anthropic/claude-sonnet-5-5@2026-10-07",
    provider: "anthropic",
    providerModel: "claude-sonnet-5-5",
    validFrom: SONNET_55_NEW_CACHE_READ_RATE_STARTS,
    validUntil: null,
    inputUsdPerMTok: "2.00",
    cachedInputUsdPerMTok: "0.10",
    cacheWriteInputUsdPerMTok: null,
    outputUsdPerMTok: "10.00",
    maxInputTokens: null,
    sourceUrl: ANTHROPIC_PRICING_URL,
    verifiedOn: VERIFIED_2026_12_16,
  }),

  /**
   * GPT-6.2 Sol — OpenAI's model page, read 2026-12-16: input $2.00, cached
   * input $0.10, output $10.00, per MTok. Staged, so nothing routes to it yet.
   *
   * ## Why the cache-write rate is $2.50 although the page lists two
   *
   * OpenAI now sells two cache lifetimes: 30 minutes at 1.25x input ($2.50) and
   * 12 hours at 2.5x ($5.00). Unlike Anthropic's two rates, which one applies is
   * decided by the request alone: 12 hours must be asked for through
   * `prompt_cache_options.ttl` or a breakpoint's own `ttl`, and omitting both
   * "preserves the default `"30m"` behavior". `buildOpenAiRequestBody` sends
   * neither, so every cache write it can cause is a 30-minute one. Asking for
   * the longer lifetime later means splitting the count by
   * `cache_write_tokens_details` first; the adapter suite pins the whole request
   * body, so that cannot happen unnoticed.
   *
   * ## Long context
   *
   * Above 272,000 input tokens the page bills the FULL request at $4.00 input,
   * $0.20 cached input and $15.00 output. One record holds one set of rates and
   * the lookup is by date, not size, so those rates are recorded here in prose
   * and such a request is `unpriced` — never estimated at the rates below.
   */
  Object.freeze({
    id: `openai/gpt-6.2-sol@${VERIFIED_2026_12_16}`,
    provider: "openai",
    providerModel: "gpt-6.2-sol",
    validFrom: FROM_VERIFICATION_REFRESH_002A,
    validUntil: null,
    inputUsdPerMTok: "2.00",
    cachedInputUsdPerMTok: "0.10",
    cacheWriteInputUsdPerMTok: "2.50",
    outputUsdPerMTok: "10.00",
    maxInputTokens: OPENAI_STANDARD_TIER_MAX_INPUT_TOKENS,
    sourceUrl: OPENAI_SOL_62_PRICING_URL,
    verifiedOn: VERIFIED_2026_12_16,
  }),

  /**
   * Claude Sonnet 5.6 — Anthropic's published table, read 2026-12-23: base
   * input $2, 5m cache writes $2.50, 1h cache writes $4, cache hits and
   * refreshes $0.10 (0.05x base input, per the table's footnote), output $10,
   * all per MTok. Staged, so nothing routes to it yet.
   *
   * Anthropic publishes the same five rates for Claude Sonnet 5.5, so this
   * record holds the same values as the current Sonnet 5.5 record, which is why
   * the test suite tells the two apart by id, model string and verification
   * date rather than by rate.
   *
   * Cache writes are null for the two-rates-one-field reason the Sonnet 5
   * record gives. No prompt-size tier: Anthropic prices the full 1M context
   * window at standard rates for Claude 4.6 and later models other than Claude
   * Haiku 5.5.
   *
   * These are the `global` rates. The page prices `inference_geo: "us"` at 1.1x
   * every category; a response that reports another geography is flagged as
   * unmodeled usage by `readAnthropicUsage`, so it is never estimated as exact.
   */
  Object.freeze({
    id: `anthropic/claude-sonnet-5-6@${VERIFIED_2026_12_23}`,
    provider: "anthropic",
    providerModel: "claude-sonnet-5-6",
    validFrom: FROM_VERIFICATION_UPGRADE_001B,
    validUntil: null,
    inputUsdPerMTok: "2.00",
    cachedInputUsdPerMTok: "0.10",
    cacheWriteInputUsdPerMTok: null,
    outputUsdPerMTok: "10.00",
    maxInputTokens: null,
    sourceUrl: ANTHROPIC_PRICING_URL,
    verifiedOn: VERIFIED_2026_12_23,
  }),

  /**
   * Claude Opus 5.6 — Anthropic's published table, read 2026-12-23: base input
   * $4, 5m cache writes $5, 1h cache writes $8, cache hits and refreshes $0.20
   * (0.05x base input), output $20, all per MTok. Staged, so nothing routes to
   * it yet.
   *
   * Anthropic publishes the same five rates for Claude Opus 5.5, so this record
   * holds the same values as the Opus 5.5 record. Cache writes are null for the
   * same two-rates-one-field reason, there is no prompt-size tier, and the
   * rates are the `global` ones, exactly as for Sonnet 5.6 above.
   */
  Object.freeze({
    id: `anthropic/claude-opus-5-6@${VERIFIED_2026_12_23}`,
    provider: "anthropic",
    providerModel: "claude-opus-5-6",
    validFrom: FROM_VERIFICATION_UPGRADE_001B,
    validUntil: null,
    inputUsdPerMTok: "4.00",
    cachedInputUsdPerMTok: "0.20",
    cacheWriteInputUsdPerMTok: null,
    outputUsdPerMTok: "20.00",
    maxInputTokens: null,
    sourceUrl: ANTHROPIC_PRICING_URL,
    verifiedOn: VERIFIED_2026_12_23,
  }),

  /**
   * Gemini Helium — Google's pricing page, read 2026-12-24, and the model's own
   * page, which agrees: Standard tier, paid, input $1.50, output (including
   * thinking tokens) $7.50, context caching $0.075 (implicit caching only), all
   * per MTok. One flat rate: no prompt-size tier and no dated change.
   * GEMINI-HYDROGEN-ONLY-001D's cutover retires Gemini Helium in place, at
   * 170, without opening it. The record stays, as every retired model's does:
   * retiring a model does not edit its price history.
   *
   * The page was requested at `GOOGLE_PRICING_URL`, which now redirects to
   * Google AI Studio's copy of the same page. The record names the requested
   * URL, as every other Google record does.
   */
  Object.freeze({
    id: `google/gemini-helium@${VERIFIED_2026_12_24}`,
    provider: "google",
    providerModel: "gemini-helium",
    validFrom: FROM_VERIFICATION_GEMINI_001A,
    validUntil: null,
    inputUsdPerMTok: "1.50",
    cachedInputUsdPerMTok: "0.075",
    cacheWriteInputUsdPerMTok: null,
    outputUsdPerMTok: "7.50",
    maxInputTokens: null,
    sourceUrl: GOOGLE_PRICING_URL,
    verifiedOn: VERIFIED_2026_12_24,
  }),

  /**
   * Gemini Hydrogen — the same pages, read the same day. Google publishes the
   * same rates as for Helium (the two pricing sections are identical), so this
   * record holds the same values, and the test suite tells the two apart by id
   * and model string rather than by rate.
   */
  Object.freeze({
    id: `google/gemini-4-hydrogen@${VERIFIED_2026_12_24}`,
    provider: "google",
    providerModel: "gemini-4-hydrogen",
    validFrom: FROM_VERIFICATION_GEMINI_001A,
    validUntil: null,
    inputUsdPerMTok: "1.50",
    cachedInputUsdPerMTok: "0.075",
    cacheWriteInputUsdPerMTok: null,
    outputUsdPerMTok: "7.50",
    maxInputTokens: null,
    sourceUrl: GOOGLE_PRICING_URL,
    verifiedOn: VERIFIED_2026_12_24,
  }),
]);

/**
 * The one record in effect for this provider model at this instant, or `null`.
 *
 * Exact string match on provider and model — no alias resolution, no prefix
 * match, no "closest model": `gemini-flash-latest` is a floating alias whose
 * target PaperLume cannot see, so it is correctly unpriced. More than one
 * match is a broken book and also returns `null`; the test suite proves the
 * shipped book never overlaps, so that branch exists only so a future bad edit
 * degrades to `unpriced` instead of to an arbitrary choice.
 */
export function findAiListPriceRecord(
  provider: string,
  providerModel: string,
  at: Date,
  records: readonly AiListPriceRecord[] = AI_LIST_PRICE_RECORDS,
): AiListPriceRecord | null {
  const t = at.getTime();
  if (!Number.isFinite(t)) return null;
  const matches = records.filter(
    (record) =>
      record.provider === provider &&
      record.providerModel === providerModel &&
      Date.parse(record.validFrom) <= t &&
      (record.validUntil === null || t < Date.parse(record.validUntil)),
  );
  return matches.length === 1 ? matches[0] : null;
}
