// @vitest-environment node
//
// Node rather than jsdom: this drives the real provider adapters, which want the
// platform `Response` and `AbortSignal`, and no DOM.
//
// ANTHROPIC-MODEL-UPGRADE-001D — the Edge side of the Claude 5.6 cutover, against
// the catalog as migration 20261224120807 leaves it.
//
// The cutover opens Claude Sonnet 5.6 and Claude Opus 5.6 at 50 and 60, retires
// Claude Sonnet 5.5 and Claude Opus 5.5 to 150 and 160, and moves every saved 5.5
// preference to its 5.6 successor with the level kept exactly. It changes no
// Edge code path: model selection still requires `enabled` alone, and the
// reasoning policy still reads each row's own levels. What it does change is
// what those paths see, so this suite runs the same composition both functions
// use against the final catalog:
//
//   resolveEffectiveAiModel → resolveAiReasoningPolicy
//     → generateWithRegisteredAiProvider → the provider request body (captured)
//     → buildAiProviderUsageEvent         (the telemetry row it would write)
//
// It also carries D6, the one ceiling exception: Analyze at `max` on Claude 5.6
// is sent with 8,192 output tokens, every other cell with the default. Nothing
// is mocked but the database and the network, and no request leaves the process.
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

const USER_ID = "11111111-2222-4333-8444-555555555555";
const API_KEY = "SENTINEL-TEST-KEY";
const NOW = new Date("2026-12-24T12:00:00Z");
const OPERATIONS = ["analyze", "suggest"] as const;
/** The operations this suite runs from end to end. Ask PaperLume has suites of its own. */
type AiOperation = (typeof OPERATIONS)[number];
const LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
const AUTOMATIC: Record<AiOperation, string> = { analyze: "low", suggest: "medium" };

/**
 * Every output ceiling this suite expects, as literals: D6 raised exactly the
 * Analyze `max` cell on the two Claude 5.6 models. A change to the policy's own
 * tables has to be made here too.
 */
const CEILING_56: Record<AiOperation, Record<string, number>> = {
  analyze: { low: 4096, medium: 4096, high: 4096, xhigh: 4096, max: 8192 },
  suggest: { low: 8192, medium: 8192, high: 8192, xhigh: 8192, max: 8192 },
};
const DEFAULT_CEILING: Record<AiOperation, number> = { analyze: 4096, suggest: 8192 };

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

const RETIRED = { enabled: false, selectable: false, reasoning_selectable: false };

// ── The catalog after 20261224120807, row for row ──────────────────────────
// Fixture data: the runtime holds no copy of it. Section 1 ties it to the file.
const FINAL: readonly CatalogRow[] = [
  row("google/gemini-3.5-flash", "Gemini 3.5 Flash", 10, ["minimal", "low", "medium", "high"]),
  row("google/gemini-3.6-flash", "Gemini 3.6 Flash", 20, ["minimal", "low", "medium", "high"]),
  row("google/gemini-3.7-flash", "Gemini 3.7 Flash", 30, ["low", "medium", "high"]),
  row("google/gemini-3.8-flash", "Gemini 3.8 Flash", 40, ["low", "medium", "high"]),
  row("anthropic/claude-sonnet-5-6", "Claude Sonnet 5.6", 50, LEVELS),
  row("anthropic/claude-opus-5-6", "Claude Opus 5.6", 60, LEVELS),
  row("openai/gpt-6.2-sol", "GPT-6.2 Sol", 70, LEVELS),
  row("anthropic/claude-sonnet-5-5", "Claude Sonnet 5.5", 150, LEVELS, RETIRED),
  row("anthropic/claude-opus-5-5", "Claude Opus 5.5", 160, LEVELS, RETIRED),
];

// The same two families as the staging migration left them, for the "before"
// half of each before-and-after case below (claude56Staging.test.ts ties this
// shape to 20261223191923).
const BEFORE: readonly CatalogRow[] = FINAL.map((r) => {
  switch (r.id) {
    case "anthropic/claude-sonnet-5-5":
      return { ...r, ...{ enabled: true, selectable: true, reasoning_selectable: true }, sort_order: 50 };
    case "anthropic/claude-opus-5-5":
      return { ...r, ...{ enabled: true, selectable: true, reasoning_selectable: true }, sort_order: 60 };
    case "anthropic/claude-sonnet-5-6":
      return { ...r, selectable: false, reasoning_selectable: false, sort_order: 80 };
    case "anthropic/claude-opus-5-6":
      return { ...r, selectable: false, reasoning_selectable: false, sort_order: 90 };
    default:
      return r;
  }
});

/** The two moves the cutover makes, old id → new id, with the wire model of each. */
const MOVES = [
  {
    from: { id: "anthropic/claude-sonnet-5-5", model: "claude-sonnet-5-5" },
    to: { id: "anthropic/claude-sonnet-5-6", model: "claude-sonnet-5-6", name: "Claude Sonnet 5.6" },
  },
  {
    from: { id: "anthropic/claude-opus-5-5", model: "claude-opus-5-5" },
    to: { id: "anthropic/claude-opus-5-6", model: "claude-opus-5-6", name: "Claude Opus 5.6" },
  },
] as const;

/**
 * The caller-scoped client both functions hand to the two resolvers, answering
 * from a fixture catalog by whatever columns the caller filters on. A `modelId`
 * of null is a caller with no saved preference at all.
 */
function fakeClient(opts: {
  modelId: string | null;
  level?: unknown;
  catalog: readonly CatalogRow[];
}): AiModelSelectionClient {
  return {
    rpc: async (fn: string) => {
      if (fn !== "get_current_user_access") throw new Error(`unexpected rpc ${fn}`);
      return { data: [{ can_select_ai_model: true }], error: null };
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
                if (opts.modelId === null) return { data: null, error: null };
                return {
                  data: { preferred_model_id: opts.modelId, preferred_reasoning_level: opts.level ?? null },
                  error: null,
                };
              }
              if (table !== "ai_model_catalog") throw new Error(`unexpected table ${table}`);
              const found = opts.catalog.find((r) =>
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

const REQUESTS: Record<AiOperation, AiGenerationRequest> = {
  analyze: buildAnalyzeGenerationRequest("SENTINEL TITLE", "SENTINEL ABSTRACT"),
  suggest: buildSuggestGenerationRequest(SUGGEST_INPUT.serialized),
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
  inference_geo: "global",
};

const text = (t: string) => ({ type: "text", text: t });
const thinking = () => ({ type: "thinking", thinking: "", signature: "SENTINEL-SIGNATURE" });

/** An Anthropic Messages payload, thinking first as these models return it. */
const message = (content: unknown[], stopReason = "end_turn") =>
  new Response(
    JSON.stringify({
      id: "msg_sentinel",
      type: "message",
      role: "assistant",
      content: [thinking(), ...content],
      stop_reason: stopReason,
      usage: USAGE,
    }),
  );

/** A reply in whichever envelope the provider that was called speaks. */
function answerFor(url: string, operation: AiOperation): Response {
  const host = new URL(url).hostname;
  if (host === "api.anthropic.com") return message([text(ANSWERS[operation])]);
  if (host === "api.openai.com") {
    return new Response(
      JSON.stringify({
        status: "completed",
        output: [{ type: "message", content: [{ type: "output_text", text: ANSWERS[operation] }] }],
        usage: {
          input_tokens: 1000,
          input_tokens_details: { cached_tokens: 0 },
          output_tokens: 200,
          output_tokens_details: { reasoning_tokens: 150 },
          total_tokens: 1200,
        },
      }),
    );
  }
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: ANSWERS[operation] }] } }] }));
}

type Reply = (url: string, operation: AiOperation) => Response;

/** One operation through the real resolvers, adapters and telemetry builder. */
async function run(operation: AiOperation, client: AiModelSelectionClient, reply: Reply = answerFor) {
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
  const sent: Array<{ url: string; host: string; raw: string; body: Record<string, unknown> }> = [];
  const call = await generateWithRegisteredAiProvider(selection, REQUESTS[operation], decision.policy, {
    apiKey: API_KEY,
    label: "t",
    fetchImpl: async (url: string, init: RequestInit) => {
      const raw = String(init.body);
      sent.push({ url, host: new URL(url).hostname, raw, body: JSON.parse(raw) as Record<string, unknown> });
      return reply(url, operation);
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

/** The complete request a Claude 5.6 model must receive. Nothing else may ride along. */
function expectedAnthropicBody(providerModel: string, operation: AiOperation, effort: string) {
  const schema = operation === "analyze" ? ANALYZE_JSON_SCHEMA : SUGGEST_JSON_SCHEMA;
  return {
    model: providerModel,
    max_tokens: CEILING_56[operation][effort],
    system: REQUESTS[operation].systemInstruction,
    messages: [{ role: "user", content: REQUESTS[operation].userContent }],
    output_config: { format: { type: "json_schema", schema: schema.schema }, effort },
    thinking: { type: "adaptive" },
  };
}

/** Every saved state a 5.5 preference can be in: Automatic, or one of the five levels. */
const SAVED_LEVELS: ReadonlyArray<string | null> = [null, ...LEVELS];

// ── 1. The fixture IS the migration ────────────────────────────────────────

describe("the catalog this suite routes is the one the cutover leaves", () => {
  const sql = readFileSync(
    fileURLToPath(
      new URL("../../../migrations/20261224120807_cutover_claude_5_6_catalog_models.sql", import.meta.url),
    ),
    "utf8",
  ).replace(/\s+/g, " ");
  // The migration's own statement of the final nine rows: section 9, from its
  // heading to the refusal that guards it.
  const start = sql.indexOf("9. The final catalog, exactly");
  const end = sql.indexOf("the final nine rows are not exactly as approved", start);
  const finalBlock = sql.slice(start, end);
  const tuple = (r: CatalogRow) =>
    `('${r.id}', '${r.provider}', '${r.provider_model}', '${r.display_name}', ` +
    `${r.enabled}, ${r.selectable}, ${r.sort_order}, ARRAY[${r.reasoning_levels.map((l) => `'${l}'`).join(",")}], ` +
    `'${r.auto_analyze_reasoning_level}', '${r.auto_suggest_reasoning_level}', ${r.reasoning_selectable})`;

  it("finds the migration's final-state block", () => {
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    // Nine tuples, and nine only.
    expect(finalBlock.split("ARRAY['").length - 1).toBe(9);
  });

  it.each(FINAL.map((r) => [r.id, r] as const))("verifies %s exactly as written here", (_id, r) => {
    expect(finalBlock.split(tuple(r)).length - 1).toBe(1);
  });

  it("opens 5.6 where 5.5 stood and retires 5.5 below everything else", () => {
    const order = [...FINAL].sort((a, b) => a.sort_order - b.sort_order);
    expect(order.map((r) => r.sort_order)).toEqual([10, 20, 30, 40, 50, 60, 70, 150, 160]);
    expect(FINAL.filter((r) => r.enabled && r.selectable).map((r) => r.id)).toHaveLength(7);
    expect(FINAL.filter((r) => !r.enabled).map((r) => r.id)).toEqual([
      "anthropic/claude-sonnet-5-5",
      "anthropic/claude-opus-5-5",
    ]);
  });
});

// ── 2. A moved preference, before and after ────────────────────────────────

describe("a saved Claude 5.5 preference, before the cutover and after its move", () => {
  it.each(
    MOVES.flatMap((m) => OPERATIONS.flatMap((op) => SAVED_LEVELS.map((level) => [m.from.model, op, level, m] as const))),
  )("%s: %s saved at %j", async (_from, operation, level, m) => {
    const effort = level ?? AUTOMATIC[operation];

    // Before: the 5.5 preference reaches 5.5, at its level.
    const before = await run(operation, fakeClient({ modelId: m.from.id, level, catalog: BEFORE }));
    expect(before.selection).toMatchObject({ providerModel: m.from.model, source: "user_preference" });
    expect(before.sent.map((s) => s.body.model)).toEqual([m.from.model]);
    expect(before.sent[0].body.max_tokens).toBe(DEFAULT_CEILING[operation]);

    // After: the migration moved the row to the successor with the level kept,
    // so the same saved level now reaches 5.6 — with D6's ceiling at `max`.
    const after = await run(operation, fakeClient({ modelId: m.to.id, level, catalog: FINAL }));
    expect(after.selection).toMatchObject({
      provider: "anthropic",
      providerModel: m.to.model,
      source: "user_preference",
      fallbackReason: null,
      reasoningPreference: level,
    });
    expect(after.decision).toMatchObject({ source: level === null ? "automatic" : "manual", reason: null });
    expect(after.sent).toHaveLength(1);
    expect(after.sent[0].body).toEqual(expectedAnthropicBody(m.to.model, operation, effort));
    expect(after.event).toMatchObject({
      provider_model: m.to.model,
      model_selection_source: "user_preference",
      reasoning_source: level === null ? "automatic" : "manual",
      resolved_reasoning_level: effort,
      provider_outcome: "completed",
      operation_outcome: "succeeded",
    });
    expect(after.warns).toEqual([]);
  });

  it.each(
    MOVES.flatMap((m) => OPERATIONS.flatMap((op) => SAVED_LEVELS.map((level) => [m.from.model, op, level, m] as const))),
  )("%s: %s saved at %j and somehow NOT moved goes to the system default", async (_from, operation, level, m) => {
    // The migration moves every 5.5 row, and the preference guard refuses a
    // late save of a retired model, so no such row should exist. If one did, the
    // retired row is disabled: the request falls back rather than reaching 5.5.
    const { selection, sent, event } = await run(operation, fakeClient({ modelId: m.from.id, level, catalog: FINAL }));
    expect(selection).toMatchObject({
      provider: "google",
      providerModel: "gemini-3.6-flash",
      source: "system_default",
      fallbackReason: "model_disabled",
      reasoningPreference: null,
    });
    expect(new Set(sent.map((s) => s.host))).toEqual(new Set(["generativelanguage.googleapis.com"]));
    expect(event).toMatchObject({ provider: "google", model_selection_source: "system_default" });
  });
});

// ── 3. D6 on the wire ──────────────────────────────────────────────────────

describe("the output ceiling Claude 5.6 is sent after the cutover (D6)", () => {
  it.each(MOVES.flatMap((m) => LEVELS.map((level) => [m.to.name, level, m] as const)))(
    "%s: Analyze at `%s`",
    async (_name, level, m) => {
      const { sent } = await run("analyze", fakeClient({ modelId: m.to.id, level, catalog: FINAL }));
      expect(sent[0].body.max_tokens).toBe(level === "max" ? 8192 : 4096);
      expect(sent[0].body.output_config).toMatchObject({ effort: level });
    },
  );

  it.each(MOVES.map((m) => [m.to.name, m] as const))("%s: Suggest stays at 8192 on every level", async (_name, m) => {
    for (const level of LEVELS) {
      const { sent } = await run("suggest", fakeClient({ modelId: m.to.id, level, catalog: FINAL }));
      expect(sent[0].body.max_tokens).toBe(8192);
    }
  });

  it.each(MOVES.map((m) => [m.to.name, m] as const))(
    "%s: an Analyze cut off at the raised ceiling is still an incomplete response, its text never used",
    async (_name, m) => {
      const { sent, call, event, warns } = await run(
        "analyze",
        fakeClient({ modelId: m.to.id, level: "max", catalog: FINAL }),
        () => message([text('{"tldr":"SENTINEL PARTIAL')], "max_tokens"),
      );
      expect(sent[0].body.max_tokens).toBe(8192);
      expect(call).toMatchObject({ ok: false, kind: "incomplete_response", attempts: 1 });
      expect(call).not.toHaveProperty("text");
      expect(warns).toEqual(["t provider_incomplete_response stop_reason=max_tokens attempt=1 retry=0"]);
      expect(event).toMatchObject({
        provider_model: m.to.model,
        resolved_reasoning_level: "max",
        provider_outcome: "incomplete_response",
        operation_outcome: "failed",
        usage_status: "reported",
      });
      expect(JSON.stringify([call, event, warns])).not.toContain("SENTINEL");
    },
  );
});

// ── 4. Nobody else's request changes ───────────────────────────────────────

describe("the rest of the catalog after the cutover", () => {
  it.each(OPERATIONS)("GPT-6.2 Sol at `max` keeps the default ceiling for %s", async (operation) => {
    const { selection, decision, sent, call } = await run(
      operation,
      fakeClient({ modelId: "openai/gpt-6.2-sol", level: "max", catalog: FINAL }),
    );
    expect(selection).toMatchObject({ provider: "openai", providerModel: "gpt-6.2-sol", source: "user_preference" });
    expect(decision).toMatchObject({ source: "manual", reason: null });
    expect(sent.map((s) => s.host)).toEqual(["api.openai.com"]);
    expect(sent[0].body.max_output_tokens).toBe(DEFAULT_CEILING[operation]);
    expect(sent[0].body.reasoning).toMatchObject({ effort: "max" });
    expect(call).toMatchObject({ ok: true, text: ANSWERS[operation] });
  });

  it.each(FINAL.filter((r) => r.provider === "google").map((r) => [r.id, r] as const))(
    "%s keeps its own levels and sends no ceiling at all",
    async (id, r) => {
      for (const operation of OPERATIONS) {
        const top = r.reasoning_levels[r.reasoning_levels.length - 1];
        const { selection, decision, sent } = await run(operation, fakeClient({ modelId: id, level: top, catalog: FINAL }));
        expect(selection).toMatchObject({ provider: "google", providerModel: r.provider_model });
        expect(decision.policy).toEqual({ reasoning: { kind: "level", level: top }, maxOutputTokens: DEFAULT_CEILING[operation] });
        expect(new Set(sent.map((s) => s.host))).toEqual(new Set(["generativelanguage.googleapis.com"]));
        // The Google adapter has never sent PaperLume's ceiling.
        for (const s of sent) expect(s.raw).not.toContain(String(DEFAULT_CEILING[operation]));
      }
    },
  );

  it("routes a caller with no preference exactly as before", async () => {
    for (const operation of OPERATIONS) {
      const { selection, sent } = await run(operation, fakeClient({ modelId: null, catalog: FINAL }));
      expect(selection).toMatchObject({ provider: "google", source: "system_default", fallbackReason: "no_preference" });
      expect(new Set(sent.map((s) => s.host))).toEqual(new Set(["generativelanguage.googleapis.com"]));
    }
  });
});
