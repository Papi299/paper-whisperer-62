// @vitest-environment node
//
// Node rather than jsdom: this module runs in Deno and wants no DOM.
//
// AI-MULTI-PROVIDER-001C (C41) — PaperLume's reasoning policy.
//
// The claim under test is one sentence: **Automatic is PaperLume's choice, per
// model and per operation, and it is always sent explicitly.** Everything below
// is that sentence taken apart.
//
// The approved matrix is asserted against FIXTURE catalog rows, never against a
// list inside the module: the catalog is the authority, and a TypeScript copy of
// it here would be a second one that could disagree. That holds for every row
// below, including the Sonnet 5 and Terra ones — these are fixture objects, not
// live database reads, so they assert what the policy layer does with a row of
// that shape rather than what any deployment's catalog currently contains.
import { describe, it, expect } from "vitest";
import {
  AI_ANALYZE_MAX_EFFORT_OUTPUT_TOKENS,
  AI_OPERATION_MAX_OUTPUT_TOKENS,
  AI_OUTPUT_CEILING_EXCEPTIONS,
  formatReasoningPolicyLog,
  resolveAiOutputCeiling,
  resolveAiReasoningPolicy,
  type AiOperation,
} from "../aiReasoningPolicy.ts";
import type { AiModelSelection, AiModelSelectionClient } from "../aiModelSelection.ts";
import type { AiReasoningLevel } from "../aiProvider.ts";

// ── Catalog fixtures, exactly as migration 20260912120000 seeds them ───────

const GEMINI_35 = {
  provider: "google",
  provider_model: "gemini-3.5-flash",
  reasoning_levels: ["minimal", "low", "medium", "high"],
  auto_analyze_reasoning_level: "minimal",
  auto_suggest_reasoning_level: "medium",
};
const GEMINI_36 = { ...GEMINI_35, provider_model: "gemini-3.6-flash" };
const GEMINI_37 = {
  provider: "google",
  provider_model: "gemini-3.7-flash",
  reasoning_levels: ["low", "medium", "high"],
  auto_analyze_reasoning_level: "low",
  auto_suggest_reasoning_level: "medium",
};
const GEMINI_38 = { ...GEMINI_37, provider_model: "gemini-3.8-flash" };

// Paid-provider rows. Fixture objects carrying the reasoning metadata these
// tests exercise — not live catalog reads, exactly like the Gemini rows above.
const SONNET_5 = {
  provider: "anthropic",
  provider_model: "claude-sonnet-5",
  reasoning_levels: ["off", "low", "medium", "high", "xhigh", "max"],
  auto_analyze_reasoning_level: "off",
  auto_suggest_reasoning_level: "medium",
};
const TERRA = {
  provider: "openai",
  provider_model: "gpt-5.6-terra",
  reasoning_levels: ["none", "low", "medium", "high", "xhigh", "max"],
  auto_analyze_reasoning_level: "none",
  auto_suggest_reasoning_level: "medium",
};

// AI-MODEL-CATALOG-REFRESH-001A — the three staged replacements, as migration
// 20260930203613 inserts them. One shape for all three: five effort levels,
// none of `off` / `none` / `minimal`, and PaperLume's own Automatic policy
// (Analyze low, Suggest medium) rather than any provider's default.
const STAGED_LEVELS = ["low", "medium", "high", "xhigh", "max"];
const SONNET_55 = {
  provider: "anthropic",
  provider_model: "claude-sonnet-5-5",
  reasoning_levels: STAGED_LEVELS,
  auto_analyze_reasoning_level: "low",
  auto_suggest_reasoning_level: "medium",
};
const OPUS_55 = { ...SONNET_55, provider_model: "claude-opus-5-5" };
const SOL = { ...SONNET_55, provider: "openai", provider_model: "gpt-6.1-sol" };

// ANTHROPIC-MODEL-UPGRADE-001D — the two Claude 5.6 rows as migration
// 20261224120807 opens them, and GPT-6.2 Sol as it stands beside them: the same
// five levels and the same Automatic policy as the rows above.
const SONNET_56 = { ...SONNET_55, provider_model: "claude-sonnet-5-6" };
const OPUS_56 = { ...SONNET_55, provider_model: "claude-opus-5-6" };
const SOL_62 = { ...SOL, provider_model: "gpt-6.2-sol" };

type Row = Record<string, unknown> | null;

interface Recorded {
  table: string;
  columns: string;
  filters: [string, string][];
}

interface HarnessOptions {
  row?: Row;
  error?: unknown;
  throws?: boolean;
}

function makeHarness(options: HarnessOptions) {
  const queries: Recorded[] = [];
  const warns: string[] = [];

  const client: AiModelSelectionClient = {
    from(table: string) {
      return {
        select(columns: string) {
          const recorded: Recorded = { table, columns, filters: [] };
          queries.push(recorded);
          const query = {
            eq(column: string, value: string) {
              recorded.filters.push([column, value]);
              return query;
            },
            maybeSingle() {
              if (options.throws) throw new Error("client exploded");
              return Promise.resolve({
                data: (options.row ?? null) as Record<string, unknown> | null,
                error: options.error ?? null,
              });
            },
          };
          return query;
        },
      };
    },
    rpc() {
      throw new Error("the reasoning policy must not call an RPC");
    },
  };

  return { client, queries, warns, logger: { warn: (m: string) => warns.push(m) } };
}

function selection(
  provider: string,
  providerModel: string,
  overrides: Partial<AiModelSelection> = {},
): AiModelSelection {
  return {
    provider: provider as AiModelSelection["provider"],
    providerModel,
    source: "user_preference",
    fallbackReason: null,
    reasoningPreference: null,
    ...overrides,
  };
}

async function resolve(
  operation: AiOperation,
  sel: AiModelSelection,
  options: HarnessOptions,
) {
  const harness = makeHarness(options);
  const decision = await resolveAiReasoningPolicy({
    client: harness.client,
    operation,
    selection: sel,
    label: "test-op",
    logger: harness.logger,
  });
  return { decision, ...harness };
}

const levelOf = (decision: Awaited<ReturnType<typeof resolve>>["decision"]) =>
  decision.policy.reasoning.kind === "level" ? decision.policy.reasoning.level : null;

// ══ 1. The approved Automatic matrix ═══════════════════════════════════════

describe("Automatic resolves to PaperLume's own level, per model and per operation", () => {
  it.each([
    ["gemini-3.5-flash", GEMINI_35, "minimal", "medium"],
    ["gemini-3.6-flash", GEMINI_36, "minimal", "medium"],
    ["gemini-3.7-flash", GEMINI_37, "low", "medium"],
    ["gemini-3.8-flash", GEMINI_38, "low", "medium"],
  ])("%s: analyze -> %s, suggest -> %s", async (model, row, analyze, suggest) => {
    const sel = selection("google", model);
    const a = await resolve("analyze", sel, { row });
    const s = await resolve("suggest", sel, { row });

    expect(levelOf(a.decision)).toBe(analyze);
    expect(a.decision.source).toBe("automatic");
    expect(a.decision.reason).toBeNull();
    expect(levelOf(s.decision)).toBe(suggest);
    expect(s.decision.source).toBe("automatic");
    expect(s.decision.reason).toBeNull();

    // No warning on the healthy path: Automatic is the ordinary state.
    expect(a.warns).toEqual([]);
    expect(s.warns).toEqual([]);
  });

  // Paid-provider catalog fixtures. These assert that the policy layer is
  // model-shaped rather than Google-shaped: it reads each row's own reasoning
  // metadata, so a non-Google row resolves from that row alone. The fixtures
  // stand on their own — the assertion is about the resolver's behaviour for a
  // row of this shape, not about which rows any deployment's catalog holds.
  it.each([
    ["claude-sonnet-5", SONNET_5, "off", "medium"],
    ["gpt-5.6-terra", TERRA, "none", "medium"],
    // Staged: Analyze stays on the lowest tier each model OFFERS, which for
    // these three is `low` — not the `off`/`none` of the rows they replace.
    ["claude-sonnet-5-5", SONNET_55, "low", "medium"],
    ["claude-opus-5-5", OPUS_55, "low", "medium"],
    ["gpt-6.1-sol", SOL, "low", "medium"],
  ])("future %s: analyze -> %s, suggest -> %s", async (model, row, analyze, suggest) => {
    const sel = selection(row.provider, model);
    expect(levelOf((await resolve("analyze", sel, { row })).decision)).toBe(analyze);
    expect(levelOf((await resolve("suggest", sel, { row })).decision)).toBe(suggest);
  });

  it("gives Analyze the cheaper level and Suggest the higher one, on every model", async () => {
    // The shape of the whole matrix, stated once: organization suggestions
    // weigh a library, Analyze extracts three fields from one abstract.
    for (const row of [
      GEMINI_35,
      GEMINI_36,
      GEMINI_37,
      GEMINI_38,
      SONNET_5,
      TERRA,
      SONNET_55,
      OPUS_55,
      SOL,
    ]) {
      const sel = selection(row.provider, row.provider_model);
      const analyze = levelOf((await resolve("analyze", sel, { row })).decision);
      const suggest = levelOf((await resolve("suggest", sel, { row })).decision);
      expect(suggest).toBe("medium");
      expect(analyze).not.toBe(suggest);
      expect(row.reasoning_levels.indexOf(analyze!)).toBeLessThan(
        row.reasoning_levels.indexOf(suggest!),
      );
    }
  });

  it("gives Ask PaperLume the level in Suggest's column, and leaves the other two their own (C66)", async () => {
    const row = { ...OPUS_56, auto_analyze_reasoning_level: "xhigh", auto_suggest_reasoning_level: "high" };
    const levels = (["analyze", "suggest", "ask"] as const).map(async (operation) =>
      levelOf((await resolve(operation, selection("anthropic", "claude-opus-5-6"), { row })).decision),
    );
    expect(await Promise.all(levels)).toEqual(["xhigh", "high", "high"]);
  });

  it("resolves by (provider, provider_model), the catalog's UNIQUE key", async () => {
    // Not by id: PaperLume's SYSTEM DEFAULT comes from the GEMINI_MODEL
    // environment and has no catalog id at all, so an id lookup would leave the
    // most common request in the repository with no Automatic policy.
    const { queries } = await resolve("analyze", selection("google", "gemini-3.8-flash"), {
      row: GEMINI_38,
    });
    expect(queries).toEqual([
      {
        table: "ai_model_catalog",
        columns:
          "provider,provider_model,reasoning_levels," +
          "auto_analyze_reasoning_level,auto_suggest_reasoning_level",
        filters: [
          ["provider", "google"],
          ["provider_model", "gemini-3.8-flash"],
        ],
      },
    ]);
  });

  it("works identically for the system default, which has no catalog id", async () => {
    const sel = selection("google", "gemini-3.5-flash", {
      source: "system_default",
      fallbackReason: "no_preference",
    });
    const { decision } = await resolve("analyze", sel, { row: GEMINI_35 });
    expect(levelOf(decision)).toBe("minimal");
    expect(decision.source).toBe("automatic");
  });
});

// ══ 2. Manual overrides Automatic, for BOTH operations ═════════════════════

describe("a manual level overrides Automatic on both operations", () => {
  it.each([
    ["google", GEMINI_35, "high"],
    ["google", GEMINI_38, "low"],
    ["anthropic", SONNET_5, "low"],
    ["anthropic", SONNET_5, "max"],
    ["openai", TERRA, "max"],
    ["openai", TERRA, "none"],
    ["anthropic", SONNET_55, "xhigh"],
    ["anthropic", OPUS_55, "max"],
    ["openai", SOL, "low"],
  ])("%s %s -> %s on analyze AND suggest", async (_provider, row, level) => {
    const sel = selection(row.provider, row.provider_model, {
      reasoningPreference: level as AiReasoningLevel,
    });
    const a = await resolve("analyze", sel, { row });
    const s = await resolve("suggest", sel, { row });

    expect(levelOf(a.decision)).toBe(level);
    expect(levelOf(s.decision)).toBe(level);
    expect(a.decision.source).toBe("manual");
    expect(s.decision.source).toBe("manual");
    expect(a.decision.reason).toBeNull();
    expect(a.warns).toEqual([]);
  });

  it("is one control, not two: the operation is ignored on the manual path", async () => {
    // The product decision this test pins. Analyze and Suggest have DIFFERENT
    // Automatic levels; a manual choice collapses that difference on purpose.
    const sel = selection("google", "gemini-3.5-flash", { reasoningPreference: "medium" });
    for (const operation of ["analyze", "suggest"] as const) {
      const { decision } = await resolve(operation, sel, { row: GEMINI_35 });
      expect(levelOf(decision)).toBe("medium");
    }
  });

  it("ignores a manual level when model selection FELL BACK", async () => {
    // A manual level was chosen for one specific model. On a fallback the model
    // being called is not that model, so Automatic is the honest answer. The
    // model layer already nulls the preference; this proves the policy layer
    // does not reinstate it even if handed one.
    const sel = selection("google", "gemini-3.5-flash", {
      source: "system_default",
      fallbackReason: "model_disabled",
      reasoningPreference: "high",
    });
    const { decision, warns } = await resolve("analyze", sel, { row: GEMINI_35 });
    expect(levelOf(decision)).toBe("minimal");
    expect(decision.source).toBe("automatic");
    expect(decision.reason).toBeNull();
    expect(warns).toEqual([]);
  });
});

// ══ 3. A saved level the model no longer supports ══════════════════════════

describe("an invalid saved manual level", () => {
  const sel = selection("google", "gemini-3.8-flash", { reasoningPreference: "minimal" });

  it("is never sent", async () => {
    // `minimal` is canonical and real — and Gemini 3.8 Flash rejects it with a
    // 400. Sending it would cost the user a quota unit for a failed request.
    const { decision } = await resolve("analyze", sel, { row: GEMINI_38 });
    expect(levelOf(decision)).not.toBe("minimal");
  });

  it("falls back to THAT MODEL's Automatic policy, not to a provider default", async () => {
    const analyze = await resolve("analyze", sel, { row: GEMINI_38 });
    const suggest = await resolve("suggest", sel, { row: GEMINI_38 });
    expect(levelOf(analyze.decision)).toBe("low");
    expect(levelOf(suggest.decision)).toBe("medium");
    expect(analyze.decision.source).toBe("automatic");
    expect(analyze.decision.policy.reasoning.kind).toBe("level");
  });

  it("emits exactly one bounded, non-sensitive warning", async () => {
    const { warns } = await resolve("analyze", sel, { row: GEMINI_38 });
    expect(warns).toEqual([
      "test-op reasoning_policy_fallback reason=manual_level_unsupported " +
        "provider=google model=gemini-3.8-flash",
    ]);
  });

  it("writes nothing — the runtime path does not own the user's settings", async () => {
    // `rpc` throws in the harness and the client interface has no insert,
    // update, upsert or delete, so a write is unexpressible rather than merely
    // absent. A stale choice is corrected by a Settings visit, not behind the
    // user's back mid-request.
    const { queries } = await resolve("analyze", sel, { row: GEMINI_38 });
    expect(queries.every((q) => q.table === "ai_model_catalog")).toBe(true);
    expect(queries).toHaveLength(1);
  });
});

describe("a saved level a staged model rejects — AI-MODEL-CATALOG-REFRESH-001A", () => {
  // `off` would be `thinking: {type: "disabled"}`, a 400 on both Claude 5.5
  // models; `none` and `minimal` are 400s on Sol. None is in a staged row, so
  // none may reach the wire: each resolves to that model's Automatic level.
  it.each([
    ["claude-sonnet-5-5", SONNET_55, "off"],
    ["claude-opus-5-5", OPUS_55, "off"],
    ["gpt-6.1-sol", SOL, "none"],
    ["gpt-6.1-sol", SOL, "minimal"],
    ["claude-opus-5-5", OPUS_55, "none"],
  ] as const)("%s with a saved %s runs at Automatic", async (_model, row, level) => {
    const sel = selection(row.provider, row.provider_model, {
      reasoningPreference: level as AiReasoningLevel,
    });
    const analyze = await resolve("analyze", sel, { row });
    const suggest = await resolve("suggest", sel, { row });
    expect(levelOf(analyze.decision)).toBe("low");
    expect(levelOf(suggest.decision)).toBe("medium");
    expect(analyze.decision).toMatchObject({ source: "automatic", reason: "manual_level_unsupported" });
    expect(analyze.warns).toEqual([
      "test-op reasoning_policy_fallback reason=manual_level_unsupported " +
        `provider=${row.provider} model=${row.provider_model}`,
    ]);
  });
});

// ══ 4. Unusable metadata — the fail-open compatibility path ════════════════

describe("unusable policy metadata degrades to provider_default", () => {
  const sel = selection("google", "gemini-3.5-flash");

  it.each([
    ["a catalog read error", { row: null, error: { message: "boom" } }, "catalog_lookup_failed"],
    ["a throwing client", { throws: true }, "catalog_lookup_failed"],
    ["a missing catalog row", { row: null }, "metadata_missing"],
    [
      "a malformed level list",
      { row: { ...GEMINI_35, reasoning_levels: "minimal,low" } },
      "invalid_metadata",
    ],
    [
      "an uncanonical member in the level list",
      { row: { ...GEMINI_35, reasoning_levels: ["minimal", "ludicrous"] } },
      "invalid_metadata",
    ],
    [
      "an Automatic level its own model does not support",
      { row: { ...GEMINI_38, auto_analyze_reasoning_level: "minimal" } },
      "invalid_metadata",
    ],
    [
      "an uncanonical Automatic level",
      { row: { ...GEMINI_35, auto_analyze_reasoning_level: "ludicrous" } },
      "invalid_metadata",
    ],
    [
      "a row the filter did not actually filter",
      { row: { ...GEMINI_35, provider_model: "some-other-model" } },
      "invalid_metadata",
    ],
    [
      "no stated Automatic policy for this operation",
      { row: { ...GEMINI_35, auto_analyze_reasoning_level: null } },
      "no_automatic_policy",
    ],
  ])("on %s", async (_label, options, reason) => {
    const { decision, warns } = await resolve("analyze", sel, options as HarnessOptions);

    expect(decision.policy.reasoning).toEqual({ kind: "provider_default" });
    expect(decision.source).toBe("provider_default_fallback");
    expect(decision.reason).toBe(reason);
    // Exactly one bounded line, naming only public metadata.
    expect(warns).toEqual([
      `test-op reasoning_policy_fallback reason=${reason} provider=google model=gemini-3.5-flash`,
    ]);
  });

  it("is NOT the same thing as Automatic, and never reports itself as one", async () => {
    // The distinction the whole design rests on. `provider_default` means
    // PaperLume chose NOTHING and the adapter omits the parameter; Automatic
    // means PaperLume chose a level and sent it. Collapsing them would let a
    // metadata outage be read as a product decision.
    const broken = await resolve("analyze", sel, { row: null });
    const healthy = await resolve("analyze", sel, { row: GEMINI_35 });
    expect(broken.decision.source).not.toBe(healthy.decision.source);
    expect(broken.decision.policy.reasoning.kind).toBe("provider_default");
    expect(healthy.decision.policy.reasoning.kind).toBe("level");
  });

  it("never fails the request — the feature survives a metadata outage", async () => {
    for (const options of [{ throws: true }, { row: null }, { error: { message: "x" } }]) {
      const { decision } = await resolve("suggest", sel, options as HarnessOptions);
      expect(decision.policy.maxOutputTokens).toBe(AI_OPERATION_MAX_OUTPUT_TOKENS.suggest);
    }
  });
});

// ══ 5. Output ceilings ═════════════════════════════════════════════════════

describe("the per-operation output ceiling", () => {
  it("is 4096 for analyze and 8192 for suggest and ask", () => {
    expect(AI_OPERATION_MAX_OUTPUT_TOKENS.analyze).toBe(4096);
    expect(AI_OPERATION_MAX_OUTPUT_TOKENS.suggest).toBe(8192);
    expect(AI_OPERATION_MAX_OUTPUT_TOKENS.ask).toBe(8192);
  });

  it("is for Analyze and Suggest what it was before Ask PaperLume came (C66)", () => {
    // Low, medium, high, xhigh, max and the provider default, on every model that can be chosen today.
    const ceilings = (operation: AiOperation, provider: string, providerModel: string) =>
      [...STAGED_LEVELS.map((level) => ({ kind: "level", level: level as AiReasoningLevel }) as const), { kind: "provider_default" } as const].map(
        (reasoning) => resolveAiOutputCeiling(operation, { provider, providerModel }, reasoning),
      );
    for (const claude of ["claude-sonnet-5-6", "claude-opus-5-6"]) {
      expect(ceilings("analyze", "anthropic", claude)).toEqual([4096, 4096, 4096, 4096, 8192, 4096]);
      expect(ceilings("suggest", "anthropic", claude)).toEqual([8192, 8192, 8192, 8192, 8192, 8192]);
    }
    expect(ceilings("analyze", "openai", "gpt-6.2-sol")).toEqual([4096, 4096, 4096, 4096, 4096, 4096]);
    expect(ceilings("suggest", "openai", "gpt-6.2-sol")).toEqual([8192, 8192, 8192, 8192, 8192, 8192]);
    for (const operation of ["analyze", "suggest"] as const) {
      expect(ceilings(operation, "google", "gemini-4-hydrogen")).toEqual([32768, 32768, 65536, 65536, 65536, 65536]);
    }
  });

  it("rides on every decision, whatever the reasoning outcome", async () => {
    const sel = selection("google", "gemini-3.5-flash");
    for (const [operation, expected] of [
      ["analyze", 4096],
      ["suggest", 8192],
      ["ask", 8192],
    ] as const) {
      for (const options of [{ row: GEMINI_35 }, { row: null }]) {
        const { decision } = await resolve(operation, sel, options);
        expect(decision.policy.maxOutputTokens).toBe(expected);
      }
    }
  });
});

// ══ 5b. The one reviewed exception — ANTHROPIC-MODEL-UPGRADE-001D (D6) ═════
//
// Analyze at a RESOLVED `max` on Claude Sonnet 5.6 or Claude Opus 5.6 gets 8192
// tokens. Every other cell keeps the per-operation default. The expected
// numbers below are literals, never the module's own tables, so widening or
// moving the exception fails here.

describe("the Claude 5.6 Analyze `max` ceiling (D6)", () => {
  const EXPECTED: Record<AiOperation, Record<string, number>> = {
    analyze: { low: 4096, medium: 4096, high: 4096, xhigh: 4096, max: 8192 },
    suggest: { low: 8192, medium: 8192, high: 8192, xhigh: 8192, max: 8192 },
    ask: { low: 8192, medium: 8192, high: 8192, xhigh: 8192, max: 8192 },
  };
  const CLAUDE_56 = [
    ["claude-sonnet-5-6", SONNET_56],
    ["claude-opus-5-6", OPUS_56],
  ] as const;
  const OPERATIONS = ["analyze", "suggest", "ask"] as const;

  it("is 8192, and is the only exception any operation has", () => {
    expect(AI_ANALYZE_MAX_EFFORT_OUTPUT_TOKENS).toBe(8192);
    expect(AI_OUTPUT_CEILING_EXCEPTIONS).toEqual({
      analyze: [
        { provider: "anthropic", providerModel: "claude-sonnet-5-6", level: "max", maxOutputTokens: 8192 },
        { provider: "anthropic", providerModel: "claude-opus-5-6", level: "max", maxOutputTokens: 8192 },
      ],
      suggest: [],
      ask: [],
    });
    // The defaults themselves did not move.
    expect(AI_OPERATION_MAX_OUTPUT_TOKENS).toEqual({ analyze: 4096, suggest: 8192, ask: 8192 });
  });

  it("is frozen at every level, so nothing at runtime can add or widen a cell", () => {
    expect(Object.isFrozen(AI_OUTPUT_CEILING_EXCEPTIONS)).toBe(true);
    expect(Object.isFrozen(AI_OUTPUT_CEILING_EXCEPTIONS.analyze)).toBe(true);
    expect(Object.isFrozen(AI_OUTPUT_CEILING_EXCEPTIONS.suggest)).toBe(true);
    expect(Object.isFrozen(AI_OUTPUT_CEILING_EXCEPTIONS.ask)).toBe(true);
    for (const exception of AI_OUTPUT_CEILING_EXCEPTIONS.analyze) {
      expect(Object.isFrozen(exception)).toBe(true);
    }
  });

  it.each(
    CLAUDE_56.flatMap(([model, row]) =>
      OPERATIONS.flatMap((operation) => STAGED_LEVELS.map((level) => [model, operation, level, row] as const)),
    ),
  )("%s: %s at manual `%s`", async (model, operation, level, row) => {
    const sel = selection("anthropic", model, { reasoningPreference: level as AiReasoningLevel });
    const { decision, warns } = await resolve(operation, sel, { row });
    expect(decision.source).toBe("manual");
    expect(levelOf(decision)).toBe(level);
    expect(decision.policy.maxOutputTokens).toBe(EXPECTED[operation][level]);
    expect(warns).toEqual([]);
  });

  it.each(CLAUDE_56)("%s on Automatic keeps the defaults: Analyze low, Suggest medium", async (model, row) => {
    const sel = selection("anthropic", model);
    const analyze = await resolve("analyze", sel, { row });
    const suggest = await resolve("suggest", sel, { row });
    expect([analyze.decision.source, levelOf(analyze.decision), analyze.decision.policy.maxOutputTokens]).toEqual([
      "automatic",
      "low",
      4096,
    ]);
    expect([suggest.decision.source, levelOf(suggest.decision), suggest.decision.policy.maxOutputTokens]).toEqual([
      "automatic",
      "medium",
      8192,
    ]);
  });

  it.each(CLAUDE_56)("%s: a RESOLVED `max` is enough, whoever chose it", async (model, row) => {
    // No catalog row states an Automatic `max` today. If one ever did, the
    // request it sends is the request a manual `max` sends, so its ceiling is
    // the same: `source` is not an input.
    const autoMax = { ...row, auto_analyze_reasoning_level: "max" };
    const automatic = await resolve("analyze", selection("anthropic", model), { row: autoMax });
    expect([automatic.decision.source, automatic.decision.reason, levelOf(automatic.decision)]).toEqual([
      "automatic",
      null,
      "max",
    ]);
    expect(automatic.decision.policy.maxOutputTokens).toBe(8192);

    // …including when Automatic replaces a saved level the row does not list.
    const stale = await resolve("analyze", selection("anthropic", model, { reasoningPreference: "off" }), {
      row: autoMax,
    });
    expect([stale.decision.source, stale.decision.reason, levelOf(stale.decision)]).toEqual([
      "automatic",
      "manual_level_unsupported",
      "max",
    ]);
    expect(stale.decision.policy.maxOutputTokens).toBe(8192);
  });

  it.each(CLAUDE_56)("%s: a saved `max` the row no longer lists runs at Automatic, with its ceiling", async (model, row) => {
    const withoutMax = { ...row, reasoning_levels: ["low", "medium", "high", "xhigh"] };
    const sel = selection("anthropic", model, { reasoningPreference: "max" });
    const { decision, warns } = await resolve("analyze", sel, { row: withoutMax });
    expect([decision.source, decision.reason, levelOf(decision)]).toEqual([
      "automatic",
      "manual_level_unsupported",
      "low",
    ]);
    expect(decision.policy.maxOutputTokens).toBe(4096);
    expect(warns).toEqual([
      `test-op reasoning_policy_fallback reason=manual_level_unsupported provider=anthropic model=${model}`,
    ]);
  });

  it.each(
    CLAUDE_56.flatMap(([model, row]) =>
      (
        [
          ["a catalog read error", { row: null, error: { message: "boom" } }],
          ["a throwing client", { throws: true }],
          ["a missing catalog row", { row: null }],
          ["a malformed level list", { row: { ...row, reasoning_levels: "low,max" } }],
          ["a row the filter did not filter", { row: { ...row, provider_model: "claude-opus-5-5" } }],
        ] as const
      ).map(([why, options]) => [model, why, options] as const),
    ),
  )("%s: a saved `max` on %s takes provider_default and the default ceiling", async (model, _why, options) => {
    // The emergency path states no level, so it can never match the exception,
    // whatever was saved.
    const sel = selection("anthropic", model, { reasoningPreference: "max" });
    const analyze = await resolve("analyze", sel, options as HarnessOptions);
    const suggest = await resolve("suggest", sel, options as HarnessOptions);
    expect(analyze.decision.policy).toEqual({ reasoning: { kind: "provider_default" }, maxOutputTokens: 4096 });
    expect(suggest.decision.policy).toEqual({ reasoning: { kind: "provider_default" }, maxOutputTokens: 8192 });
  });

  it.each(
    CLAUDE_56.flatMap(([model, row]) =>
      (
        [
          ["an uncanonical Automatic level", { ...row, auto_analyze_reasoning_level: "ludicrous" }],
          ["no stated Automatic policy", { ...row, auto_analyze_reasoning_level: null }],
        ] as const
      ).map(([why, broken]) => [model, why, broken] as const),
    ),
  )("%s with %s: only a request that needs Automatic falls back", async (model, _why, broken) => {
    // A valid manual level is decided before the Automatic column is read, so a
    // saved `max` the row lists is still honoured, with its ceiling…
    const manual = await resolve("analyze", selection("anthropic", model, { reasoningPreference: "max" }), {
      row: broken,
    });
    expect([manual.decision.source, levelOf(manual.decision), manual.decision.policy.maxOutputTokens]).toEqual([
      "manual",
      "max",
      8192,
    ]);
    // …while Automatic, which needs that column, takes provider_default and the default.
    const automatic = await resolve("analyze", selection("anthropic", model), { row: broken });
    expect(automatic.decision.policy).toEqual({ reasoning: { kind: "provider_default" }, maxOutputTokens: 4096 });
  });

  it.each([
    ["Claude Sonnet 5.5", "anthropic", { ...SONNET_55 }],
    ["Claude Opus 5.5", "anthropic", { ...OPUS_55 }],
    ["GPT-6.2 Sol", "openai", { ...SOL_62 }],
    ["another provider serving a same-named model", "openai", { ...SONNET_56, provider: "openai" }],
    ["a dated snapshot", "anthropic", { ...SONNET_56, provider_model: "claude-sonnet-5-6-20261223" }],
    ["a case variant", "anthropic", { ...OPUS_56, provider_model: "Claude-Opus-5-6" }],
    ["a padded name", "anthropic", { ...OPUS_56, provider_model: "claude-opus-5-6 " }],
  ])("keeps 4096 for Analyze at `max` on %s", async (_label, provider, row) => {
    const sel = selection(provider, row.provider_model, { reasoningPreference: "max" });
    const { decision } = await resolve("analyze", sel, { row });
    // The level itself is honoured: only the ceiling is withheld.
    expect([decision.source, levelOf(decision)]).toEqual(["manual", "max"]);
    expect(decision.policy.maxOutputTokens).toBe(4096);
  });

  it("decides from the operation, the exact model and the resolved level alone", () => {
    const sonnet = { provider: "anthropic", providerModel: "claude-sonnet-5-6" };
    const opus = { provider: "anthropic", providerModel: "claude-opus-5-6" };
    const max = { kind: "level", level: "max" } as const;
    expect(resolveAiOutputCeiling("analyze", sonnet, max)).toBe(8192);
    expect(resolveAiOutputCeiling("analyze", opus, max)).toBe(8192);
    expect(resolveAiOutputCeiling("suggest", sonnet, max)).toBe(8192);
    expect(resolveAiOutputCeiling("analyze", sonnet, { kind: "level", level: "xhigh" })).toBe(4096);
    expect(resolveAiOutputCeiling("analyze", opus, { kind: "provider_default" })).toBe(4096);
    expect(resolveAiOutputCeiling("analyze", { provider: "google", providerModel: "claude-opus-5-6" }, max)).toBe(4096);
    expect(resolveAiOutputCeiling("analyze", { provider: "anthropic", providerModel: "gemini-3.8-flash" }, max)).toBe(
      4096,
    );
  });

  it("states the raised ceiling in the bounded log line", async () => {
    const sel = selection("anthropic", "claude-opus-5-6", { reasoningPreference: "max" });
    const { decision } = await resolve("analyze", sel, { row: OPUS_56 });
    expect(formatReasoningPolicyLog("analyze-paper", "analyze", decision)).toBe(
      "analyze-paper reasoning_policy operation=analyze source=manual level=max max_output_tokens=8192",
    );
    const xhigh = await resolve("analyze", selection("anthropic", "claude-opus-5-6", { reasoningPreference: "xhigh" }), {
      row: OPUS_56,
    });
    expect(formatReasoningPolicyLog("analyze-paper", "analyze", xhigh.decision)).toBe(
      "analyze-paper reasoning_policy operation=analyze source=manual level=xhigh max_output_tokens=4096",
    );
  });
});

// ══ 6. The bounded log line ════════════════════════════════════════════════

describe("formatReasoningPolicyLog", () => {
  it("names the operation, the decider, the concrete level and the ceiling", () => {
    expect(
      formatReasoningPolicyLog("analyze-paper", "analyze", {
        policy: { reasoning: { kind: "level", level: "minimal" }, maxOutputTokens: 4096 },
        source: "automatic",
        reason: null,
      }),
    ).toBe(
      "analyze-paper reasoning_policy operation=analyze source=automatic " +
        "level=minimal max_output_tokens=4096",
    );
  });

  it("prints provider_default rather than a level on the fail-open path", () => {
    // So a reader can never mistake the emergency path for a level PaperLume
    // chose — which is the one thing this log line must not be ambiguous about.
    expect(
      formatReasoningPolicyLog("suggest-organization", "suggest", {
        policy: { reasoning: { kind: "provider_default" }, maxOutputTokens: 8192 },
        source: "provider_default_fallback",
        reason: "metadata_missing",
      }),
    ).toBe(
      "suggest-organization reasoning_policy operation=suggest " +
        "source=provider_default_fallback level=provider_default max_output_tokens=8192",
    );
  });

  it("carries nothing sensitive, on any decision this module can produce", async () => {
    const sel = selection("google", "gemini-3.5-flash", { reasoningPreference: "high" });
    for (const options of [{ row: GEMINI_35 }, { row: null }, { row: GEMINI_38 }]) {
      const { decision, warns } = await resolve("analyze", sel, options as HarnessOptions);
      const line = formatReasoningPolicyLog("analyze-paper", "analyze", decision);
      for (const text of [...warns, line]) {
        // No email, no UUID-shaped identifier, and nothing credential-shaped.
        // `max_output_tokens` is a legitimate field name in this line, so the
        // credential check targets credential SHAPES rather than the substring
        // "token".
        expect(text).not.toMatch(/@/);
        expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/);
        expect(text).not.toMatch(/api[_-]?key|secret|password|bearer|authorization/i);
        expect(text).not.toMatch(/\b(sk|AIza)[A-Za-z0-9_-]{8,}/);
      }
    }
  });
});
