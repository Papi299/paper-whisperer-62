// @vitest-environment node
//
// Node rather than jsdom: this drives the real provider adapter, which wants the
// platform `Response` and `AbortSignal`, and no DOM.
//
// ANTHROPIC-MODEL-UPGRADE-001B — Claude Sonnet 5.6 and Claude Opus 5.6, end to
// end, against the catalog as migration 20261223191923 leaves it.
//
// Staging added two catalog rows and two price records, and taught the Anthropic
// adapter the 5.6 response rules: read the answer from the LAST text block, and
// log the stop reason of an unfinished generation as a bounded literal. This
// suite composes the modules the way both generation functions do:
//
//   resolveEffectiveAiModel → resolveAiReasoningPolicy
//     → generateWithRegisteredAiProvider → the Anthropic request body (captured)
//     → buildAiProviderUsageEvent         (the telemetry row it would write)
//
// The preferences below are OPERATOR-written, the only way a staged model is
// reachable: the setters refuse it (pgTAP suite 036). Nothing is mocked but the
// database and the network, and no request leaves the process.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolveEffectiveAiModel, type AiModelSelectionClient } from "../aiModelSelection.ts";
import { resolveAiReasoningPolicy } from "../aiReasoningPolicy.ts";
import {
  generateWithRegisteredAiProvider,
  resolveSystemDefaultAiModel,
} from "../aiProviderRegistry.ts";
import { buildAiProviderUsageEvent } from "../aiUsageTelemetry.ts";
import type { AiGenerationRequest } from "../aiProvider.ts";
import { ANALYZE_JSON_SCHEMA, buildAnalyzeGenerationRequest } from "../../analyze-paper/prompt.ts";
import {
  buildProviderInput,
  buildSuggestGenerationRequest,
  SUGGEST_JSON_SCHEMA,
} from "../../suggest-paper-organization/prompt.ts";
import { parseSuggestionsResponse } from "../../suggest-paper-organization/parse.ts";

const USER_ID = "11111111-2222-4333-8444-555555555555";
const API_KEY = "SENTINEL-TEST-KEY";
// After the 2026-12-23 records start, so a 5.6 event can be priced at all.
const NOW = new Date("2026-12-24T12:00:00Z");
const OPERATIONS = ["analyze", "suggest"] as const;
/** The operations this suite runs from end to end. Ask PaperLume has suites of its own. */
type AiOperation = (typeof OPERATIONS)[number];
const LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
const AUTOMATIC: Record<AiOperation, string> = { analyze: "low", suggest: "medium" };
// The output ceiling each request in this suite must carry: 4,096 for Analyze
// and 8,192 for Suggest, except Analyze at `max` on these two models, which
// ANTHROPIC-MODEL-UPGRADE-001D (D6) raised to 8,192. Literals rather than the
// policy's own tables, so a change there has to be made here too.
const CLAUDE_56_MODELS: ReadonlySet<string> = new Set(["claude-sonnet-5-6", "claude-opus-5-6"]);
function ceiling(providerModel: string, operation: AiOperation, effort: string | null): number {
  if (operation === "suggest") return 8192;
  return CLAUDE_56_MODELS.has(providerModel) && effort === "max" ? 8192 : 4096;
}

interface StagedModel {
  id: string;
  providerModel: string;
  displayName: string;
  sortOrder: number;
  recordId: string;
  rates: { input: string; cached: string; output: string };
  /** 1,000 input and 200 output tokens at this model's list rates. */
  amount: string;
}

const STAGED_MODELS: readonly StagedModel[] = [
  {
    id: "anthropic/claude-sonnet-5-6",
    providerModel: "claude-sonnet-5-6",
    displayName: "Claude Sonnet 5.6",
    sortOrder: 80,
    recordId: "anthropic/claude-sonnet-5-6@2026-12-23",
    rates: { input: "2.00", cached: "0.10", output: "10.00" },
    amount: "0.004000000000000",
  },
  {
    id: "anthropic/claude-opus-5-6",
    providerModel: "claude-opus-5-6",
    displayName: "Claude Opus 5.6",
    sortOrder: 90,
    recordId: "anthropic/claude-opus-5-6@2026-12-23",
    rates: { input: "4.00", cached: "0.20", output: "20.00" },
    amount: "0.008000000000000",
  },
];

interface CatalogRow {
  id: string;
  provider: string;
  provider_model: string;
  display_name: string;
  enabled: boolean;
  selectable: boolean;
  sort_order: number;
  reasoning_selectable: boolean;
  reasoning_levels: readonly string[];
  auto_analyze_reasoning_level: string;
  auto_suggest_reasoning_level: string;
}

function row(
  id: string,
  display_name: string,
  sort_order: number,
  reasoning_levels: readonly string[],
  overrides: Partial<CatalogRow> = {},
): CatalogRow {
  const [provider, provider_model] = id.split("/");
  return {
    id,
    provider,
    provider_model,
    display_name,
    enabled: true,
    selectable: true,
    sort_order,
    reasoning_selectable: true,
    reasoning_levels,
    auto_analyze_reasoning_level: reasoning_levels[0],
    auto_suggest_reasoning_level: "medium",
    ...overrides,
  };
}

// ── The catalog after 20261223191923, row for row ──────────────────────────
// Fixture data: the runtime holds no copy of it. Section 1 ties it to the file.
const STAGED: readonly CatalogRow[] = STAGED_MODELS.map((m) =>
  row(m.id, m.displayName, m.sortOrder, LEVELS, { selectable: false, reasoning_selectable: false }),
);
const LIVE: readonly CatalogRow[] = [
  row("google/gemini-3.5-flash", "Gemini 3.5 Flash", 10, ["minimal", "low", "medium", "high"]),
  row("google/gemini-3.6-flash", "Gemini 3.6 Flash", 20, ["minimal", "low", "medium", "high"]),
  row("google/gemini-3.7-flash", "Gemini 3.7 Flash", 30, ["low", "medium", "high"]),
  row("google/gemini-3.8-flash", "Gemini 3.8 Flash", 40, ["low", "medium", "high"]),
  row("anthropic/claude-sonnet-5-5", "Claude Sonnet 5.5", 50, LEVELS),
  row("anthropic/claude-opus-5-5", "Claude Opus 5.5", 60, LEVELS),
  row("openai/gpt-6.2-sol", "GPT-6.2 Sol", 70, LEVELS),
];

/**
 * The caller-scoped client both functions hand to the two resolvers.
 * `failReasoningLookup` breaks only the reasoning policy's lookup, which filters
 * by provider model, leaving model selection's lookup by id intact.
 */
function fakeClient(opts: {
  modelId: string;
  entitled?: boolean;
  level?: unknown;
  catalog?: readonly CatalogRow[];
  failReasoningLookup?: boolean;
}): AiModelSelectionClient {
  const catalog = opts.catalog ?? [...LIVE, ...STAGED];
  return {
    rpc: async (fn: string) => {
      if (fn !== "get_current_user_access") throw new Error(`unexpected rpc ${fn}`);
      return { data: [{ can_select_ai_model: opts.entitled ?? true }], error: null };
    },
    from(table: string) {
      return {
        select() {
          const filters: Record<string, string> = {};
          const query = {
            eq(column: string, value: string) {
              filters[column] = value;
              return query;
            },
            async maybeSingle() {
              if (table === "user_ai_preferences") {
                return {
                  data: { preferred_model_id: opts.modelId, preferred_reasoning_level: opts.level ?? null },
                  error: null,
                };
              }
              if (table !== "ai_model_catalog") throw new Error(`unexpected table ${table}`);
              if (opts.failReasoningLookup && "provider_model" in filters) {
                return { data: null, error: { message: "simulated catalog outage" } };
              }
              const found = catalog.find((r) =>
                Object.entries(filters).every(([k, v]) => r[k as keyof CatalogRow] === v),
              );
              return { data: found ? { ...found } : null, error: null };
            },
          };
          return query;
        },
      };
    },
  };
}

// ── Synthetic operations, built by each function's own request builder ──────

const PROJECT = { id: "aaaaaaaa-1111-4111-8111-111111111111", name: "Sports Nutrition", description: null };
const TAG = { id: "cccccccc-3333-4333-8333-333333333333", name: "Caffeine" };
const SUGGEST_INPUT = buildProviderInput({
  draft: { title: "SENTINEL TITLE", abstract: "SENTINEL ABSTRACT", keywords: [], studyType: null },
  projects: [PROJECT],
  tags: [TAG],
  currentProjectIds: [],
  currentTagIds: [],
});
if (!SUGGEST_INPUT.ok) throw new Error("the synthetic Suggest fixture was refused");
const { refMap, serialized } = SUGGEST_INPUT;

const REQUESTS: Record<AiOperation, AiGenerationRequest> = {
  analyze: buildAnalyzeGenerationRequest("SENTINEL TITLE", "SENTINEL ABSTRACT"),
  suggest: buildSuggestGenerationRequest(serialized),
};
const ANSWERS: Record<AiOperation, string> = {
  analyze: '{"tldr":"SENTINEL TLDR","studyType":"RCT","statisticalMethods":"ANOVA"}',
  suggest:
    '{"existingProjects":[{"ref":"P1","reason":"Nutrition trial"}],' +
    '"existingTags":[{"ref":"T1","reason":"Caffeine dose"}],"newProjects":[],"newTags":[]}',
};

const USAGE = {
  input_tokens: 1000,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 0,
  output_tokens: 200,
  output_tokens_details: { thinking_tokens: 150 },
  // The standard geography, which the 2026-12-23 records price.
  inference_geo: "global",
};

const text = (t: string) => ({ type: "text", text: t });
// Thinking display defaults to omitted on these models: the block is present,
// its text empty. A non-empty one stands in for anything a block might hold.
const thinking = (t = "") => ({ type: "thinking", thinking: t, signature: "SENTINEL-SIGNATURE" });

/** An Anthropic Messages payload, thinking first as these models return it. */
const message = (
  content: unknown[],
  opts: { stopReason?: string; usage?: unknown; extra?: Record<string, unknown> } = {},
) =>
  new Response(
    JSON.stringify({
      id: "msg_sentinel",
      type: "message",
      role: "assistant",
      content: [thinking(), ...content],
      stop_reason: opts.stopReason ?? "end_turn",
      usage: opts.usage ?? USAGE,
      ...opts.extra,
    }),
  );

type Reply = (operation: AiOperation) => Response | Promise<Response>;
const answer: Reply = (operation) => message([text(ANSWERS[operation])]);

/** One operation through the real resolvers, adapter and telemetry builder. */
async function run(
  operation: AiOperation,
  client: AiModelSelectionClient,
  reply: Reply = answer,
  occurredAt: Date = NOW,
) {
  const warns: string[] = [];
  const logger = { warn: (m: string) => warns.push(m) };
  const selection = await resolveEffectiveAiModel({
    client,
    userId: USER_ID,
    systemDefault: resolveSystemDefaultAiModel("gemini-3.6-flash"),
    label: "t",
    logger,
  });
  const decision = await resolveAiReasoningPolicy({ client, operation, selection, label: "t", logger });
  const sent: Array<{ url: string; init: RequestInit; raw: string; body: Record<string, unknown> }> = [];
  const call = await generateWithRegisteredAiProvider(selection, REQUESTS[operation], decision.policy, {
    apiKey: API_KEY,
    label: "t",
    fetchImpl: async (url: string, init: RequestInit) => {
      const raw = String(init.body);
      sent.push({ url, init, raw, body: JSON.parse(raw) as Record<string, unknown> });
      return reply(operation);
    },
    sleep: async () => undefined,
    createTimeoutSignal: () => new AbortController().signal,
    logger,
  });
  const built = buildAiProviderUsageEvent({
    userId: USER_ID,
    operation,
    selection,
    reasoning: decision,
    call,
    operationOutcome: call.ok ? "succeeded" : "failed",
    occurredAt,
  });
  if (!built.ok) throw new Error("the telemetry row was refused");
  return { selection, decision, sent, call, event: built.row, warns };
}

/** The complete request a Claude 5.6 model must receive. Nothing else may ride along. */
function expectedBody(providerModel: string, operation: AiOperation, effort: string | null) {
  const schema = operation === "analyze" ? ANALYZE_JSON_SCHEMA : SUGGEST_JSON_SCHEMA;
  return {
    model: providerModel,
    max_tokens: ceiling(providerModel, operation, effort),
    system: REQUESTS[operation].systemInstruction,
    messages: [{ role: "user", content: REQUESTS[operation].userContent }],
    output_config: {
      format: { type: "json_schema", schema: schema.schema },
      ...(effort === null ? {} : { effort }),
    },
    ...(effort === null ? {} : { thinking: { type: "adaptive" } }),
  };
}

const EACH_MODEL = STAGED_MODELS.map((m) => [m.displayName, m] as const);
const EACH_MODEL_AND_OPERATION = STAGED_MODELS.flatMap((m) =>
  OPERATIONS.map((operation) => [m.displayName, operation, m] as const),
);

// ── 1. The fixture IS the migration ────────────────────────────────────────

describe("the catalog this suite routes is the one the migration leaves", () => {
  const sql = readFileSync(
    fileURLToPath(
      new URL("../../../migrations/20261223191923_stage_claude_5_6_catalog_models.sql", import.meta.url),
    ),
    "utf8",
  ).replace(/\s+/g, " ");
  const tuple = (r: CatalogRow) =>
    `('${r.id}', '${r.provider}', '${r.provider_model}', '${r.display_name}', ` +
    `${r.enabled}, ${r.selectable}, ${r.sort_order}, ARRAY[${r.reasoning_levels.map((l) => `'${l}'`).join(",")}], ` +
    `'${r.auto_analyze_reasoning_level}', '${r.auto_suggest_reasoning_level}', ${r.reasoning_selectable})`;

  it.each(STAGED.map((r) => [r.id, r] as const))("inserts %s as written here, and verifies the same tuple", (_id, r) => {
    expect(sql.split(tuple(r)).length - 1).toBe(2);
    expect(r).toMatchObject({ enabled: true, selectable: false, reasoning_selectable: false });
  });

  it.each(LIVE.map((r) => [r.id, r] as const))("requires %s exactly as it is today", (_id, r) => {
    expect(sql.split(tuple(r)).length - 1).toBe(1);
  });
});

// ── 2. An operator-written preference reaches each staged model ─────────────

describe("Claude 5.6 on Automatic — the canary path", () => {
  it.each(EACH_MODEL_AND_OPERATION)(
    "%s: %s sends exactly one request, at PaperLume's own level",
    async (_name, operation, m) => {
      const { selection, decision, sent, call, event, warns } = await run(operation, fakeClient({ modelId: m.id }));
      // The staged model itself, not a silent fallback to the system default.
      expect(selection).toMatchObject({
        provider: "anthropic",
        providerModel: m.providerModel,
        source: "user_preference",
        fallbackReason: null,
      });
      expect(decision).toMatchObject({ source: "automatic", reason: null });

      expect(sent).toHaveLength(1);
      expect(sent[0].url).toBe("https://api.anthropic.com/v1/messages");
      expect(sent[0].init.headers).toEqual({
        "Content-Type": "application/json",
        "x-api-key": API_KEY,
        "anthropic-version": "2023-06-01",
      });
      expect(sent[0].body).toEqual(expectedBody(m.providerModel, operation, AUTOMATIC[operation]));
      expect(sent[0].raw).not.toContain(USER_ID);
      expect(sent[0].raw).not.toContain(API_KEY);
      expect(warns).toEqual([]);

      expect(call).toMatchObject({ ok: true, text: ANSWERS[operation], attempts: 1 });

      expect(event).toEqual({
        occurred_at: NOW.toISOString(),
        user_id: USER_ID,
        telemetry_version: 1,
        operation,
        provider: "anthropic",
        provider_model: m.providerModel,
        model_selection_source: "user_preference",
        reasoning_source: "automatic",
        resolved_reasoning_level: AUTOMATIC[operation],
        provider_outcome: "completed",
        provider_http_status: null,
        provider_attempts: 1,
        operation_outcome: "succeeded",
        usage_status: "reported",
        input_tokens: 1000,
        cached_input_tokens: 0,
        cache_write_input_tokens: 0,
        output_tokens: 200,
        reasoning_output_tokens: 150,
        provider_total_tokens: null,
        has_unmodeled_usage: false,
        cost_status: "estimated",
        // 1,000 input and 200 output tokens: the 150 thinking tokens are already
        // in the 200, so they are not priced twice.
        list_price_estimate_usd: m.amount,
        price_record_id: m.recordId,
        input_usd_per_mtok: m.rates.input,
        cached_input_usd_per_mtok: m.rates.cached,
        cache_write_input_usd_per_mtok: null,
        output_usd_per_mtok: m.rates.output,
      });
    },
  );

  it.each(EACH_MODEL)("%s returns an answer each operation's contract accepts", async (_name, m) => {
    const analyze = await run("analyze", fakeClient({ modelId: m.id }));
    expect(analyze.call.ok && JSON.parse(analyze.call.text)).toEqual({
      tldr: "SENTINEL TLDR",
      studyType: "RCT",
      statisticalMethods: "ANOVA",
    });
    // Suggest's strict parser, with the server's own ref map.
    const suggest = await run("suggest", fakeClient({ modelId: m.id }));
    expect(suggest.call.ok && parseSuggestionsResponse(suggest.call.text, refMap)).toEqual({
      ok: true,
      suggestions: {
        existingProjects: [{ id: PROJECT.id, name: PROJECT.name, reason: "Nutrition trial" }],
        existingTags: [{ id: TAG.id, name: TAG.name, reason: "Caffeine dose" }],
        newProjects: [],
        newTags: [],
      },
    });
  });

  it.each(EACH_MODEL_AND_OPERATION)(
    "%s: %s reads the answer from the last text block, never an unfinished earlier one",
    async (_name, operation, m) => {
      const reply: Reply = (op) =>
        message([text('{"tldr":"SENTINEL ABANDONED'), thinking("SENTINEL THINKING"), text(ANSWERS[op])]);
      const { call, event } = await run(operation, fakeClient({ modelId: m.id }), reply);
      expect(call).toMatchObject({ ok: true, text: ANSWERS[operation] });
      expect(JSON.stringify(call)).not.toContain("SENTINEL ABANDONED");
      expect(JSON.stringify(call)).not.toContain("SENTINEL THINKING");
      expect(event).toMatchObject({ provider_outcome: "completed", operation_outcome: "succeeded" });
    },
  );
});

// ── 3. Reasoning ───────────────────────────────────────────────────────────

describe("reasoning on Claude 5.6", () => {
  it.each(STAGED_MODELS.flatMap((m) => OPERATIONS.flatMap((op) => LEVELS.map((level) => [m.displayName, op, level, m] as const))))(
    "%s: %s at manual `%s` sends adaptive thinking at exactly that effort",
    async (_name, operation, level, m) => {
      const { decision, sent, event, warns } = await run(operation, fakeClient({ modelId: m.id, level }));
      expect(decision).toMatchObject({ source: "manual", reason: null });
      expect(sent).toHaveLength(1);
      expect(sent[0].body).toEqual(expectedBody(m.providerModel, operation, level));
      expect(event).toMatchObject({ reasoning_source: "manual", resolved_reasoning_level: level });
      expect(warns).toEqual([]);
    },
  );

  it.each(STAGED_MODELS.flatMap((m) => OPERATIONS.flatMap((op) => ["off", "none", "minimal"].map((level) => [m.displayName, op, level, m] as const))))(
    "%s: %s never sends a saved `%s`: it runs at Automatic, still on the same model",
    async (_name, operation, level, m) => {
      // All three are canonical levels a stale or hand-written preference can
      // hold. `off` is the one that would reach Anthropic as disabled thinking,
      // which Claude Sonnet 5.6 rejects.
      const { decision, sent, event, warns } = await run(operation, fakeClient({ modelId: m.id, level }));
      expect(decision).toMatchObject({ source: "automatic", reason: "manual_level_unsupported" });
      expect(sent[0].body).toEqual(expectedBody(m.providerModel, operation, AUTOMATIC[operation]));
      expect(sent[0].raw).not.toContain("disabled");
      expect(event).toMatchObject({
        provider_model: m.providerModel,
        reasoning_source: "automatic",
        resolved_reasoning_level: AUTOMATIC[operation],
      });
      expect(warns).toEqual([
        `t reasoning_policy_fallback reason=manual_level_unsupported provider=anthropic model=${m.providerModel}`,
      ]);
    },
  );

  it.each(["ludicrous", "", "LOW", 3, { effort: "max" }])(
    "reads the malformed saved level %j as no preference at all",
    async (level) => {
      for (const m of STAGED_MODELS) {
        const { selection, sent } = await run("analyze", fakeClient({ modelId: m.id, level }));
        expect(selection).toMatchObject({ providerModel: m.providerModel, reasoningPreference: null });
        expect(sent[0].body).toEqual(expectedBody(m.providerModel, "analyze", "low"));
      }
    },
  );

  it.each(EACH_MODEL_AND_OPERATION)(
    "%s: %s sends neither thinking nor effort when the policy metadata is unusable",
    async (_name, operation, m) => {
      const { decision, sent, event } = await run(
        operation,
        fakeClient({ modelId: m.id, level: "max", failReasoningLookup: true }),
      );
      expect(decision).toMatchObject({ source: "provider_default_fallback", reason: "catalog_lookup_failed" });
      expect(sent[0].body).toEqual(expectedBody(m.providerModel, operation, null));
      expect(event).toMatchObject({
        reasoning_source: "provider_default_fallback",
        resolved_reasoning_level: null,
      });
    },
  );
});

// ── 4. Provider outcomes ───────────────────────────────────────────────────

describe("what Claude 5.6 can answer, and what PaperLume makes of it", () => {
  // Each one is billed: the usage is recorded and priced, the text is never used.
  const BILLED_FAILURES: Array<[string, () => Response, string, object]> = [
    [
      "schema_enforcement_failed with nothing written",
      () => message([], { stopReason: "schema_enforcement_failed" }),
      "t provider_incomplete_response stop_reason=schema_enforcement_failed attempt=1 retry=0",
      { kind: "incomplete_response" },
    ],
    [
      "schema_enforcement_failed with a fragment written",
      () => message([text('{"tldr":"SENTINEL PARTIAL')], { stopReason: "schema_enforcement_failed" }),
      "t provider_incomplete_response stop_reason=schema_enforcement_failed attempt=1 retry=0",
      { kind: "incomplete_response" },
    ],
    [
      // Thinking can spend the whole ceiling. The partial text must not be used.
      "an answer cut off at max_tokens",
      () => message([text('{"tldr":"SENTINEL PARTIAL')], { stopReason: "max_tokens" }),
      "t provider_incomplete_response stop_reason=max_tokens attempt=1 retry=0",
      { kind: "incomplete_response" },
    ],
    [
      "a refusal, logged by its category alone",
      () =>
        message([text("SENTINEL REFUSAL TEXT")], {
          stopReason: "refusal",
          extra: {
            stop_details: { type: "refusal", category: "bio", explanation: "SENTINEL EXPLANATION" },
          },
        }),
      "t provider_incomplete_response stop_reason=refusal refusal_category=bio attempt=1 retry=0",
      { kind: "incomplete_response" },
    ],
    [
      "a refusal in a category this release does not know",
      () =>
        message([], {
          stopReason: "refusal",
          extra: { stop_details: { type: "refusal", category: "SENTINEL-NEW-CATEGORY", explanation: null } },
        }),
      "t provider_incomplete_response stop_reason=refusal refusal_category=other attempt=1 retry=0",
      { kind: "incomplete_response" },
    ],
    [
      "a stop reason this release does not know",
      () => message([text(ANSWERS.analyze)], { stopReason: "SENTINEL-NEW-STOP-REASON" }),
      "t provider_incomplete_response stop_reason=other attempt=1 retry=0",
      { kind: "incomplete_response" },
    ],
  ];

  it.each(BILLED_FAILURES)("%s is a failed operation whose usage is still recorded", async (_n, reply, logLine, kind) => {
    for (const m of STAGED_MODELS) {
      for (const operation of OPERATIONS) {
        const { sent, call, event, warns } = await run(operation, fakeClient({ modelId: m.id }), reply);
        expect(call).toMatchObject({ ok: false, attempts: 1, ...kind });
        expect(call).not.toHaveProperty("text");
        expect(sent).toHaveLength(1);
        expect(warns).toEqual([logLine]);
        expect(event).toMatchObject({
          provider_outcome: "incomplete_response",
          provider_model: m.providerModel,
          operation_outcome: "failed",
          usage_status: "reported",
          output_tokens: 200,
          cost_status: "estimated",
          list_price_estimate_usd: m.amount,
          price_record_id: m.recordId,
        });
        expect(JSON.stringify([call, event, warns])).not.toContain("SENTINEL");
      }
    }
  });

  it.each([
    ["thinking and no text at all", () => message([])],
    ["a last text block that is empty", () => message([text(ANSWERS.analyze), text("")])],
  ])("%s is an empty response, still billed", async (_n, reply) => {
    for (const m of STAGED_MODELS) {
      const { call, event } = await run("analyze", fakeClient({ modelId: m.id }), reply);
      // The earlier, complete-looking block is NOT used in its place.
      expect(call).toMatchObject({ ok: false, kind: "empty", attempts: 1 });
      expect(event).toMatchObject({
        provider_outcome: "empty_response",
        operation_outcome: "failed",
        usage_status: "reported",
        list_price_estimate_usd: m.amount,
        price_record_id: m.recordId,
      });
    }
  });

  it.each([400, 401, 403, 404, 413, 429, 500, 529])(
    "HTTP %d is one attempt, no retry, and nothing invented about usage or cost",
    async (status) => {
      const body = JSON.stringify({ type: "error", error: { type: "SENTINEL", message: "SENTINEL PROVIDER ERROR" } });
      for (const m of STAGED_MODELS) {
        const { sent, call, event, warns } = await run(
          "suggest",
          fakeClient({ modelId: m.id }),
          () => new Response(body, { status }),
        );
        expect(sent).toHaveLength(1);
        expect(call).toMatchObject({ ok: false, kind: "http", status, attempts: 1 });
        expect(warns).toEqual([`t provider_status=${status} attempt=1 retry=0`]);
        expect(event).toMatchObject({
          provider_model: m.providerModel,
          provider_outcome: "http_error",
          provider_http_status: status,
          usage_status: "absent",
          cost_status: "usage_unavailable",
          list_price_estimate_usd: null,
          price_record_id: null,
        });
        expect(JSON.stringify([call, event, warns])).not.toContain("SENTINEL");
      }
    },
  );

  it.each([
    ["a negative count", { ...USAGE, input_tokens: -1 }],
    ["a fractional count", { ...USAGE, output_tokens: 1.5 }],
    ["a count sent as text", { ...USAGE, input_tokens: "1000" }],
    ["more thinking than output", { ...USAGE, output_tokens_details: { thinking_tokens: 201 } }],
  ])("keeps the answer but trusts no usage when it reports %s", async (_name, usage) => {
    for (const m of STAGED_MODELS) {
      const { call, event } = await run("analyze", fakeClient({ modelId: m.id }), () =>
        message([text(ANSWERS.analyze)], { usage }),
      );
      expect(call).toMatchObject({ ok: true, text: ANSWERS.analyze });
      expect(event).toMatchObject({
        operation_outcome: "succeeded",
        usage_status: "rejected",
        input_tokens: null,
        output_tokens: null,
        cost_status: "usage_unavailable",
        price_record_id: null,
      });
    }
  });

  it("prices a cache read at each model's own cached rate", async () => {
    const usage = { ...USAGE, input_tokens: 100, cache_read_input_tokens: 900 };
    for (const m of STAGED_MODELS) {
      const { event } = await run("analyze", fakeClient({ modelId: m.id }), () =>
        message([text(ANSWERS.analyze)], { usage }),
      );
      expect(event).toMatchObject({
        input_tokens: 1000,
        cached_input_tokens: 900,
        cost_status: "estimated",
        price_record_id: m.recordId,
        // Sonnet 100 x $2 + 900 x $0.10 + 200 x $10, Opus 100 x $4 + 900 x $0.20 + 200 x $20,
        // per million tokens.
        list_price_estimate_usd: m.providerModel === "claude-sonnet-5-6" ? "0.002290000000000" : "0.004580000000000",
      });
    }
  });

  it("leaves a cache write unpriced, because neither record has one rate for it", async () => {
    const usage = { ...USAGE, input_tokens: 900, cache_creation_input_tokens: 100 };
    for (const m of STAGED_MODELS) {
      const { event } = await run("analyze", fakeClient({ modelId: m.id }), () =>
        message([text(ANSWERS.analyze)], { usage }),
      );
      expect(event).toMatchObject({
        input_tokens: 1000,
        cache_write_input_tokens: 100,
        cost_status: "unpriced",
        list_price_estimate_usd: null,
        price_record_id: null,
      });
    }
  });

  // D11: Anthropic bills inference outside the standard `global` geography at a
  // multiplier no record models. The standard-rate figure is then only a floor.
  it.each([["us"], ["eu"], ["SENTINEL-REGION"]])(
    "calls an inference geography of %j a lower bound, never a complete estimate",
    async (geography) => {
      for (const m of STAGED_MODELS) {
        const { event } = await run("suggest", fakeClient({ modelId: m.id }), () =>
          message([text(ANSWERS.suggest)], { usage: { ...USAGE, inference_geo: geography } }),
        );
        expect(event).toMatchObject({
          has_unmodeled_usage: true,
          cost_status: "estimated_lower_bound",
          list_price_estimate_usd: m.amount,
          price_record_id: m.recordId,
        });
        expect(JSON.stringify(event)).not.toContain("SENTINEL");
      }
    },
  );

  it.each([["global"], [null], [undefined]])("calls an inference geography of %j a complete estimate", async (geography) => {
    const usage: Record<string, unknown> = { ...USAGE, inference_geo: geography };
    if (geography === undefined) delete usage.inference_geo;
    for (const m of STAGED_MODELS) {
      const { event } = await run("suggest", fakeClient({ modelId: m.id }), () =>
        message([text(ANSWERS.suggest)], { usage }),
      );
      expect(event).toMatchObject({ has_unmodeled_usage: false, cost_status: "estimated", price_record_id: m.recordId });
    }
  });

  it("never prices a 5.6 event with a 5.5 record: before its own record starts it is unpriced", async () => {
    for (const m of STAGED_MODELS) {
      const { event } = await run(
        "analyze",
        fakeClient({ modelId: m.id }),
        answer,
        new Date("2026-12-22T23:59:59.999Z"),
      );
      expect(event).toMatchObject({
        provider_model: m.providerModel,
        usage_status: "reported",
        cost_status: "unpriced",
        list_price_estimate_usd: null,
        price_record_id: null,
      });
    }
  });
});

// ── 5. Staging changes nothing for anybody else ────────────────────────────

/** The host each adapter calls, compared exactly: a substring match would also accept other hosts. */
const PROVIDER_HOST: Readonly<Record<string, string>> = {
  google: "generativelanguage.googleapis.com",
  anthropic: "api.anthropic.com",
  openai: "api.openai.com",
};
const hostsOf = (sent: ReadonlyArray<{ url: string }>) => new Set(sent.map((s) => new URL(s.url).hostname));

describe("the rest of the catalog behaves as it did", () => {
  const SONNET_55 = { id: "anthropic/claude-sonnet-5-5", model: "claude-sonnet-5-5", record: "anthropic/claude-sonnet-5-5@2026-10-07" };
  const OPUS_55 = { id: "anthropic/claude-opus-5-5", model: "claude-opus-5-5", record: "anthropic/claude-opus-5-5@2026-09-30" };

  it.each([SONNET_55, OPUS_55])("$model still goes to itself, under its own price record", async (m) => {
    for (const operation of OPERATIONS) {
      const { sent, event } = await run(operation, fakeClient({ modelId: m.id, level: "xhigh" }));
      expect(sent[0].body).toEqual(expectedBody(m.model, operation, "xhigh"));
      expect(event).toMatchObject({ provider_model: m.model, price_record_id: m.record });
    }
  });

  it.each([SONNET_55, OPUS_55])("$model keeps the joined reading it has always had", async (m) => {
    // The same split answer a 5.6 model would be read from the last block of:
    // the models users can select today still join every text block.
    const reply: Reply = () =>
      message([text('{"tldr":"SENTINEL TLDR",'), thinking(), text('"studyType":"RCT","statisticalMethods":"ANOVA"}')]);
    const { call } = await run("analyze", fakeClient({ modelId: m.id }), reply);
    expect(call).toMatchObject({ ok: true, text: ANSWERS.analyze });
  });

  it.each([SONNET_55, OPUS_55])("$model logs an unfinished generation the same bounded way", async (m) => {
    const { call, warns } = await run("analyze", fakeClient({ modelId: m.id }), () =>
      message([text('{"tldr":"SENTINEL PARTIAL')], { stopReason: "max_tokens" }),
    );
    expect(call).toMatchObject({ ok: false, kind: "incomplete_response" });
    expect(warns).toEqual(["t provider_incomplete_response stop_reason=max_tokens attempt=1 retry=0"]);
  });

  it.each(LIVE.filter((r) => r.provider !== "anthropic").map((r) => [r.id, r] as const))(
    "%s still resolves to itself, with its own Automatic levels and no Anthropic request",
    async (id, r) => {
      for (const operation of OPERATIONS) {
        const { selection, decision, sent } = await run(operation, fakeClient({ modelId: id }));
        expect(selection).toMatchObject({
          provider: r.provider,
          providerModel: r.provider_model,
          source: "user_preference",
        });
        expect(decision.policy.reasoning).toEqual({
          kind: "level",
          level: operation === "analyze" ? r.auto_analyze_reasoning_level : r.auto_suggest_reasoning_level,
        });
        expect(sent.length).toBeGreaterThan(0);
        expect(hostsOf(sent)).toEqual(new Set([PROVIDER_HOST[r.provider]]));
      }
    },
  );
});

describe("a preference alone does not open a staged model", () => {
  it.each(
    STAGED_MODELS.flatMap((m) => [
      [m.displayName, "the account is not entitled", fakeClient({ modelId: m.id, entitled: false, level: "max" }), "not_entitled"],
      [
        m.displayName,
        "the row is disabled",
        fakeClient({
          modelId: m.id,
          level: "max",
          catalog: [...LIVE, ...STAGED.map((r) => (r.id === m.id ? { ...r, enabled: false } : r))],
        }),
        "model_disabled",
      ],
      [
        m.displayName,
        "the row does not exist yet",
        fakeClient({ modelId: m.id, level: "max", catalog: LIVE }),
        "model_missing",
      ],
    ] as const),
  )("%s falls back to the system default when %s", async (_name, _why, client, fallbackReason) => {
    for (const operation of OPERATIONS) {
      const { selection, sent, event } = await run(operation, client);
      expect(selection).toMatchObject({
        provider: "google",
        providerModel: "gemini-3.6-flash",
        source: "system_default",
        fallbackReason,
        // The level was chosen for another model, so it does not follow.
        reasoningPreference: null,
      });
      expect(hostsOf(sent)).toEqual(new Set([PROVIDER_HOST.google]));
      expect(event).toMatchObject({ provider: "google", model_selection_source: "system_default" });
    }
  });
});
