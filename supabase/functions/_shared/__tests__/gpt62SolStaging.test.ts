// @vitest-environment node
//
// Node rather than jsdom: this drives the real provider adapter, which wants the
// platform `Response` and `AbortSignal`, and no DOM.
//
// AI-MODEL-CATALOG-REFRESH-002A — GPT-6.2 Sol, end to end, against the catalog
// as migration 20261216221906 leaves it.
//
// Staging changed no Edge request builder; it added one catalog row and one
// price record. This suite shows the shipped runtime already serves that row, by
// composing the modules the way both generation functions do:
//
//   resolveEffectiveAiModel → resolveAiReasoningPolicy
//     → generateWithRegisteredAiProvider → the OpenAI request body (captured)
//     → buildAiProviderUsageEvent         (the telemetry row it would write)
//
// The preferences below are OPERATOR-written, the only way a staged model is
// reachable: the setters refuse it (pgTAP suite 034). Nothing is mocked but the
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
const NOW = new Date("2026-12-17T12:00:00Z");
const SOL_62 = "openai/gpt-6.2-sol";
const RECORD_62 = "openai/gpt-6.2-sol@2026-12-16";
const OPERATIONS = ["analyze", "suggest"] as const;
/** The operations this suite runs from end to end. Ask PaperLume has suites of its own. */
type AiOperation = (typeof OPERATIONS)[number];
const LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
const AUTOMATIC: Record<AiOperation, string> = { analyze: "low", suggest: "medium" };
const CEILING: Record<AiOperation, number> = { analyze: 4096, suggest: 8192 };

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

// ── The catalog after 20261216221906, row for row ──────────────────────────
// Fixture data: the runtime holds no copy of it. Section 1 ties it to the file.
const STAGED = row(SOL_62, "GPT-6.2 Sol", 80, LEVELS, {
  selectable: false,
  reasoning_selectable: false,
});
const LIVE: readonly CatalogRow[] = [
  row("google/gemini-3.5-flash", "Gemini 3.5 Flash", 10, ["minimal", "low", "medium", "high"]),
  row("google/gemini-3.6-flash", "Gemini 3.6 Flash", 20, ["minimal", "low", "medium", "high"]),
  row("google/gemini-3.7-flash", "Gemini 3.7 Flash", 30, ["low", "medium", "high"]),
  row("google/gemini-3.8-flash", "Gemini 3.8 Flash", 40, ["low", "medium", "high"]),
  row("anthropic/claude-sonnet-5-5", "Claude Sonnet 5.5", 50, LEVELS),
  row("anthropic/claude-opus-5-5", "Claude Opus 5.5", 60, LEVELS),
  row("openai/gpt-6.1-sol", "GPT-6.1 Sol", 70, LEVELS),
];

/**
 * The caller-scoped client both functions hand to the two resolvers.
 * `failReasoningLookup` breaks only the reasoning policy's lookup, which filters
 * by provider model, leaving model selection's lookup by id intact.
 */
function fakeClient(opts: {
  entitled?: boolean;
  modelId?: string;
  level?: unknown;
  catalog?: readonly CatalogRow[];
  failReasoningLookup?: boolean;
}): AiModelSelectionClient {
  const catalog = opts.catalog ?? [...LIVE, STAGED];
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
                  data: {
                    preferred_model_id: opts.modelId ?? SOL_62,
                    preferred_reasoning_level: opts.level ?? null,
                  },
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
  input_tokens_details: {
    cached_tokens: 0,
    cache_write_tokens: 0,
    // What GPT-6.2 adds: the same cache-write count split by lifetime.
    cache_write_tokens_details: { ttl_30m_tokens: 0, ttl_12h_tokens: 0 },
  },
  output_tokens: 200,
  output_tokens_details: { reasoning_tokens: 150 },
  total_tokens: 1200,
};

const message = (text: string) => ({ type: "message", content: [{ type: "output_text", text }] });
const reasoning = {
  type: "reasoning",
  summary: [{ type: "summary_text", text: "SENTINEL HIDDEN REASONING" }],
};

/** A completed Responses payload, reasoning item first as GPT-6.2 returns it. */
const completed = (output: unknown[], usage: unknown = USAGE) =>
  new Response(JSON.stringify({ status: "completed", output: [reasoning, ...output], usage }));

type Reply = (operation: AiOperation) => Response | Promise<Response>;
const answer: Reply = (operation) => completed([message(ANSWERS[operation])]);

/** One operation through the real resolvers, adapter and telemetry builder. */
async function run(operation: AiOperation, client: AiModelSelectionClient, reply: Reply = answer) {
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
    occurredAt: NOW,
  });
  if (!built.ok) throw new Error("the telemetry row was refused");
  return { selection, decision, sent, call, event: built.row, warns };
}

/** The complete request GPT-6.2 Sol must receive. Nothing else may ride along. */
function expectedBody(operation: AiOperation, effort: string | null) {
  const schema = operation === "analyze" ? ANALYZE_JSON_SCHEMA : SUGGEST_JSON_SCHEMA;
  return {
    model: "gpt-6.2-sol",
    instructions: REQUESTS[operation].systemInstruction,
    input: REQUESTS[operation].userContent,
    max_output_tokens: CEILING[operation],
    store: false,
    text: { format: { type: "json_schema", name: schema.name, schema: schema.schema, strict: true } },
    ...(effort === null ? {} : { reasoning: { effort } }),
  };
}

// ── 1. The fixture IS the migration ────────────────────────────────────────

describe("the catalog this suite routes is the one the migration leaves", () => {
  const sql = readFileSync(
    fileURLToPath(
      new URL("../../../migrations/20261216221906_stage_gpt_6_2_sol_catalog_model.sql", import.meta.url),
    ),
    "utf8",
  ).replace(/\s+/g, " ");
  const tuple = (r: CatalogRow) =>
    `('${r.id}', '${r.provider}', '${r.provider_model}', '${r.display_name}', ` +
    `${r.enabled}, ${r.selectable}, ${r.sort_order}, ARRAY[${r.reasoning_levels.map((l) => `'${l}'`).join(",")}], ` +
    `'${r.auto_analyze_reasoning_level}', '${r.auto_suggest_reasoning_level}', ${r.reasoning_selectable})`;

  it("inserts the staged row as written here, and verifies the same tuple", () => {
    expect(sql.split(tuple(STAGED)).length - 1).toBe(2);
    expect(STAGED).toMatchObject({ enabled: true, selectable: false, reasoning_selectable: false });
  });

  it.each(LIVE.map((r) => [r.id, r] as const))("requires %s exactly as it is today", (_id, r) => {
    expect(sql.split(tuple(r)).length - 1).toBe(1);
  });
});

// ── 2. An operator-written preference reaches GPT-6.2 Sol ───────────────────

describe("GPT-6.2 Sol on Automatic — the canary path", () => {
  it.each(OPERATIONS)("%s sends exactly one request, at PaperLume's own level", async (operation) => {
    const { selection, decision, sent, call, event, warns } = await run(operation, fakeClient({}));
    // The staged model itself, not a silent fallback to the system default.
    expect(selection).toMatchObject({
      provider: "openai",
      providerModel: "gpt-6.2-sol",
      source: "user_preference",
      fallbackReason: null,
    });
    expect(decision).toMatchObject({ source: "automatic", reason: null });

    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe("https://api.openai.com/v1/responses");
    expect(sent[0].init.headers).toEqual({
      "Content-Type": "application/json",
      Authorization: `Bearer ${API_KEY}`,
    });
    expect(sent[0].body).toEqual(expectedBody(operation, AUTOMATIC[operation]));
    expect(sent[0].raw).not.toContain(USER_ID);
    expect(sent[0].raw).not.toContain(API_KEY);
    expect(warns).toEqual([]);

    expect(call).toMatchObject({ ok: true, text: ANSWERS[operation], attempts: 1 });

    expect(event).toEqual({
      occurred_at: NOW.toISOString(),
      user_id: USER_ID,
      telemetry_version: 1,
      operation,
      provider: "openai",
      provider_model: "gpt-6.2-sol",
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
      provider_total_tokens: 1200,
      has_unmodeled_usage: false,
      cost_status: "estimated",
      // 1,000 x $2/M + 200 x $10/M: the 150 reasoning tokens are already in the 200.
      list_price_estimate_usd: "0.004000000000000",
      price_record_id: RECORD_62,
      input_usd_per_mtok: "2.00",
      cached_input_usd_per_mtok: "0.10",
      cache_write_input_usd_per_mtok: "2.50",
      output_usd_per_mtok: "10.00",
    });
  });

  it("returns an answer each operation's contract accepts", async () => {
    const analyze = await run("analyze", fakeClient({}));
    expect(analyze.call.ok && JSON.parse(analyze.call.text)).toEqual({
      tldr: "SENTINEL TLDR",
      studyType: "RCT",
      statisticalMethods: "ANOVA",
    });
    // Suggest's strict parser, with the server's own ref map.
    const suggest = await run("suggest", fakeClient({}));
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
});

// ── 3. Reasoning ───────────────────────────────────────────────────────────

describe("reasoning on GPT-6.2 Sol", () => {
  it.each(OPERATIONS.flatMap((op) => LEVELS.map((level) => [op, level] as const)))(
    "%s at manual `%s` sends exactly that effort",
    async (operation, level) => {
      const { decision, sent, event, warns } = await run(operation, fakeClient({ level }));
      expect(decision).toMatchObject({ source: "manual", reason: null });
      expect(sent).toHaveLength(1);
      expect(sent[0].body).toEqual(expectedBody(operation, level));
      expect(event).toMatchObject({ reasoning_source: "manual", resolved_reasoning_level: level });
      expect(warns).toEqual([]);
    },
  );

  it.each(OPERATIONS.flatMap((op) => ["none", "off", "minimal"].map((level) => [op, level] as const)))(
    "%s never sends a saved `%s`: it runs at Automatic, still on GPT-6.2 Sol",
    async (operation, level) => {
      // All three are canonical levels a stale or hand-written preference can
      // hold, and OpenAI answers `none` and `minimal` with a 400.
      const { decision, sent, event, warns } = await run(operation, fakeClient({ level }));
      expect(decision).toMatchObject({ source: "automatic", reason: "manual_level_unsupported" });
      expect(sent[0].body).toEqual(expectedBody(operation, AUTOMATIC[operation]));
      expect(event).toMatchObject({
        provider_model: "gpt-6.2-sol",
        reasoning_source: "automatic",
        resolved_reasoning_level: AUTOMATIC[operation],
      });
      expect(warns).toEqual([
        "t reasoning_policy_fallback reason=manual_level_unsupported provider=openai model=gpt-6.2-sol",
      ]);
    },
  );

  it.each(["ludicrous", "", "LOW", 3, { effort: "max" }])(
    "reads the malformed saved level %j as no preference at all",
    async (level) => {
      const { selection, sent } = await run("analyze", fakeClient({ level }));
      expect(selection).toMatchObject({ providerModel: "gpt-6.2-sol", reasoningPreference: null });
      expect(sent[0].body).toEqual(expectedBody("analyze", "low"));
    },
  );

  it.each(OPERATIONS)("%s sends no reasoning field when the policy metadata is unusable", async (operation) => {
    const { decision, sent, event } = await run(
      operation,
      fakeClient({ level: "max", failReasoningLookup: true }),
    );
    expect(decision).toMatchObject({ source: "provider_default_fallback", reason: "catalog_lookup_failed" });
    expect(sent[0].body).toEqual(expectedBody(operation, null));
    expect(event).toMatchObject({
      reasoning_source: "provider_default_fallback",
      resolved_reasoning_level: null,
    });
  });
});

// ── 4. Provider outcomes ───────────────────────────────────────────────────

describe("what GPT-6.2 Sol can answer, and what PaperLume makes of it", () => {
  const FAILURES: Array<[string, () => Response, object, object]> = [
    ["an empty output", () => completed([]), { kind: "empty" }, { provider_outcome: "empty_response" }],
    [
      "a refusal",
      () => completed([{ type: "message", content: [{ type: "refusal", refusal: "SENTINEL REFUSAL" }] }]),
      { kind: "empty" },
      { provider_outcome: "empty_response" },
    ],
    [
      // Reasoning can spend the whole ceiling. The partial text must not be used.
      "an answer cut off at max_output_tokens",
      () =>
        new Response(
          JSON.stringify({
            status: "incomplete",
            incomplete_details: { reason: "max_output_tokens" },
            output: [reasoning, message('{"tldr":"SENTINEL PARTIAL')],
            usage: USAGE,
          }),
        ),
      { kind: "incomplete_response" },
      { provider_outcome: "incomplete_response" },
    ],
  ];

  it.each(FAILURES)("%s is a failed operation whose usage is still recorded", async (_n, reply, kind, outcome) => {
    for (const operation of OPERATIONS) {
      const { sent, call, event } = await run(operation, fakeClient({}), reply);
      expect(call).toMatchObject({ ok: false, attempts: 1, ...kind });
      expect(call).not.toHaveProperty("text");
      expect(sent).toHaveLength(1);
      expect(event).toMatchObject({
        ...outcome,
        provider_model: "gpt-6.2-sol",
        operation_outcome: "failed",
        usage_status: "reported",
        output_tokens: 200,
        list_price_estimate_usd: "0.004000000000000",
        price_record_id: RECORD_62,
      });
      expect(JSON.stringify([call, event])).not.toContain("SENTINEL");
    }
  });

  it.each([400, 401, 403, 404, 429, 500, 503])(
    "HTTP %d is one attempt, no retry, and nothing invented about usage or cost",
    async (status) => {
      const body = JSON.stringify({ error: { message: "SENTINEL PROVIDER ERROR" } });
      const { sent, call, event, warns } = await run("suggest", fakeClient({}), () => new Response(body, { status }));
      expect(sent).toHaveLength(1);
      expect(call).toMatchObject({ ok: false, kind: "http", status, attempts: 1 });
      expect(event).toMatchObject({
        provider_model: "gpt-6.2-sol",
        provider_outcome: "http_error",
        provider_http_status: status,
        usage_status: "absent",
        cost_status: "usage_unavailable",
        list_price_estimate_usd: null,
        price_record_id: null,
      });
      expect(JSON.stringify([call, event, warns])).not.toContain("SENTINEL");
    },
  );

  it.each([
    ["a negative count", { ...USAGE, input_tokens: -1 }],
    ["a fractional count", { ...USAGE, output_tokens: 1.5 }],
    ["a count sent as text", { ...USAGE, input_tokens: "1000" }],
    ["more cached input than input", { ...USAGE, input_tokens_details: { cached_tokens: 1001, cache_write_tokens: 0 } }],
    ["more reasoning than output", { ...USAGE, output_tokens_details: { reasoning_tokens: 201 } }],
  ])("keeps the answer but trusts no usage when it reports %s", async (_name, usage) => {
    const { call, event } = await run("analyze", fakeClient({}), () => completed([message(ANSWERS.analyze)], usage));
    expect(call).toMatchObject({ ok: true, text: ANSWERS.analyze });
    expect(event).toMatchObject({
      operation_outcome: "succeeded",
      usage_status: "rejected",
      input_tokens: null,
      output_tokens: null,
      cost_status: "usage_unavailable",
      price_record_id: null,
    });
  });

  it("calls a report without a cache-write count incomplete instead of assuming zero", async () => {
    const usage = { ...USAGE, input_tokens_details: { cached_tokens: 0 } };
    const { event } = await run("analyze", fakeClient({}), () => completed([message(ANSWERS.analyze)], usage));
    expect(event).toMatchObject({ usage_status: "partial", cost_status: "usage_incomplete", price_record_id: null });
  });

  it.each([
    [272_000, "estimated", "0.546000000000000", RECORD_62],
    [272_001, "unpriced", null, null],
  ])("records %d input tokens exactly, as %s", async (input_tokens, cost_status, amount, recordId) => {
    const usage = { ...USAGE, input_tokens, total_tokens: input_tokens + 200 };
    const { event } = await run("suggest", fakeClient({}), () => completed([message(ANSWERS.suggest)], usage));
    expect(event).toMatchObject({
      input_tokens,
      output_tokens: 200,
      cost_status,
      list_price_estimate_usd: amount,
      price_record_id: recordId,
    });
  });
});

// ── 5. Staging changes nothing for anybody else ────────────────────────────

/** The host each non-OpenAI adapter calls, compared exactly: a substring match would also accept other hosts. */
const PROVIDER_HOST: Readonly<Record<string, string>> = {
  google: "generativelanguage.googleapis.com",
  anthropic: "api.anthropic.com",
};
const hostsOf = (sent: ReadonlyArray<{ url: string }>) => new Set(sent.map((s) => new URL(s.url).hostname));

describe("the rest of the catalog behaves as it did", () => {
  it.each(OPERATIONS)("%s on GPT-6.1 Sol still goes to GPT-6.1 Sol, under its own price record", async (operation) => {
    const { sent, event } = await run(operation, fakeClient({ modelId: "openai/gpt-6.1-sol", level: "xhigh" }));
    expect(sent[0].body).toEqual({ ...expectedBody(operation, "xhigh"), model: "gpt-6.1-sol" });
    expect(event).toMatchObject({
      provider_model: "gpt-6.1-sol",
      price_record_id: "openai/gpt-6.1-sol@2026-09-30",
    });
  });

  it.each(LIVE.filter((r) => r.provider !== "openai").map((r) => [r.id, r] as const))(
    "%s still resolves to itself, with its own Automatic levels and no OpenAI request",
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

describe("a preference alone does not open GPT-6.2 Sol", () => {
  it.each([
    ["the account is not entitled", fakeClient({ entitled: false, level: "max" }), "not_entitled"],
    [
      "the row is disabled",
      fakeClient({ level: "max", catalog: [...LIVE, { ...STAGED, enabled: false }] }),
      "model_disabled",
    ],
    ["the row does not exist yet", fakeClient({ level: "max", catalog: LIVE }), "model_missing"],
  ])("falls back to the system default when %s", async (_name, client, fallbackReason) => {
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
