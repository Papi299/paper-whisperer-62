// @vitest-environment node
//
// GEMINI-MODEL-UPGRADE-001A — reasoning and output ceilings for Gemini Helium
// (`gemini-helium`) and Gemini Hydrogen (`gemini-4-hydrogen`).
//
// The ceiling table is pinned against an ORACLE written out by hand from the
// decision in `aiReasoningPolicy.ts` (Automatic levels 32,768 on both
// operations; `high`, `xhigh` and the provider default 65,536; a level the
// model does not accept bounded as the provider default it is narrowed to),
// not against a copy of the table, so a change to the table cannot pass by
// changing the test's expectation in the same breath.
//
// The catalog fixtures are the two rows the staging migration inserts.
import { describe, it, expect } from "vitest";
import {
  AI_GEMINI_4_OUTPUT_CEILINGS,
  AI_OPERATION_MAX_OUTPUT_TOKENS,
  formatReasoningPolicyLog,
  resolveAiOutputCeiling,
  resolveAiReasoningPolicy,
  type AiOperation,
} from "../aiReasoningPolicy.ts";
import type { AiModelSelection, AiModelSelectionClient } from "../aiModelSelection.ts";
import { geminiModelAcceptsLevel } from "../geminiModel.ts";
import type { AiReasoningLevel } from "../aiProvider.ts";

const HELIUM_ROW = {
  provider: "google",
  provider_model: "gemini-helium",
  reasoning_levels: ["minimal", "low", "medium", "high", "xhigh"],
  auto_analyze_reasoning_level: "minimal",
  auto_suggest_reasoning_level: "medium",
};
const HYDROGEN_ROW = {
  provider: "google",
  provider_model: "gemini-4-hydrogen",
  reasoning_levels: ["low", "medium", "high", "xhigh"],
  auto_analyze_reasoning_level: "low",
  auto_suggest_reasoning_level: "medium",
};

const ALL_LEVELS: AiReasoningLevel[] = ["minimal", "off", "none", "low", "medium", "high", "xhigh", "max"];
const OPERATIONS: AiOperation[] = ["analyze", "suggest", "ask"];

/** The decision, written out by hand: model → level → ceiling (same on every operation). */
const ORACLE: Record<string, Record<AiReasoningLevel | "provider_default", number>> = {
  "gemini-helium": {
    minimal: 32768,
    low: 32768,
    medium: 32768,
    high: 65536,
    xhigh: 65536,
    // Not Google levels: narrowed to the provider default, which thinks at `high`.
    off: 65536,
    none: 65536,
    max: 65536,
    provider_default: 65536,
  },
  "gemini-4-hydrogen": {
    // Hydrogen rejects `minimal`: narrowed to the provider default.
    minimal: 65536,
    low: 32768,
    medium: 32768,
    high: 65536,
    xhigh: 65536,
    off: 65536,
    none: 65536,
    max: 65536,
    provider_default: 65536,
  },
};

function selection(providerModel: string, overrides: Partial<AiModelSelection> = {}): AiModelSelection {
  return {
    provider: "google" as AiModelSelection["provider"],
    providerModel,
    source: "user_preference",
    fallbackReason: null,
    reasoningPreference: null,
    ...overrides,
  };
}

function client(row: Record<string, unknown> | null, error: unknown = null): AiModelSelectionClient {
  return {
    from() {
      return {
        select() {
          const query = {
            eq() {
              return query;
            },
            maybeSingle() {
              return Promise.resolve({ data: row, error });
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
}

async function decide(
  operation: AiOperation,
  sel: AiModelSelection,
  row: Record<string, unknown> | null,
  error: unknown = null,
) {
  const warns: string[] = [];
  const decision = await resolveAiReasoningPolicy({
    client: client(row, error),
    operation,
    selection: sel,
    label: "test-op",
    logger: { warn: (m) => warns.push(m) },
  });
  return { decision, warns };
}

describe("the Gemini 4 ceiling table", () => {
  it("is exactly the decided table, frozen", () => {
    expect(AI_GEMINI_4_OUTPUT_CEILINGS).toEqual({
      analyze: { minimal: 32768, low: 32768, medium: 32768, high: 65536, xhigh: 65536, provider_default: 65536 },
      suggest: { minimal: 32768, low: 32768, medium: 32768, high: 65536, xhigh: 65536, provider_default: 65536 },
      ask: { minimal: 32768, low: 32768, medium: 32768, high: 65536, xhigh: 65536, provider_default: 65536 },
    });
    expect(Object.isFrozen(AI_GEMINI_4_OUTPUT_CEILINGS)).toBe(true);
    expect(Object.isFrozen(AI_GEMINI_4_OUTPUT_CEILINGS.analyze)).toBe(true);
    expect(Object.isFrozen(AI_GEMINI_4_OUTPUT_CEILINGS.suggest)).toBe(true);
    expect(Object.isFrozen(AI_GEMINI_4_OUTPUT_CEILINGS.ask)).toBe(true);
  });

  it("never exceeds Google's single-request cap and never drops below 32,768", () => {
    for (const operation of OPERATIONS) {
      for (const value of Object.values(AI_GEMINI_4_OUTPUT_CEILINGS[operation])) {
        expect(value).toBeLessThanOrEqual(65536);
        expect(value).toBeGreaterThanOrEqual(32768);
      }
    }
  });
});

describe("resolveAiOutputCeiling for Gemini Helium and Gemini Hydrogen", () => {
  for (const [model, expected] of Object.entries(ORACLE)) {
    for (const operation of OPERATIONS) {
      it(`matches the oracle for ${model} ${operation}, at every canonical level and the provider default`, () => {
        for (const level of ALL_LEVELS) {
          expect(resolveAiOutputCeiling(operation, { provider: "google", providerModel: model }, { kind: "level", level })).toBe(
            expected[level],
          );
        }
        expect(resolveAiOutputCeiling(operation, { provider: "google", providerModel: model }, { kind: "provider_default" })).toBe(
          expected.provider_default,
        );
      });
    }
  }

  it("leaves every other Google model on the per-operation default it always had", () => {
    for (const model of ["gemini-3.5-flash", "gemini-3.6-flash", "gemini-3.7-flash", "gemini-3.8-flash", "gemini-flash-latest", "gemini-4-helium"]) {
      for (const operation of OPERATIONS) {
        for (const level of ALL_LEVELS) {
          expect(resolveAiOutputCeiling(operation, { provider: "google", providerModel: model }, { kind: "level", level })).toBe(
            AI_OPERATION_MAX_OUTPUT_TOKENS[operation],
          );
        }
      }
    }
  });

  it("is keyed by provider as well as model", () => {
    // A row another provider named `gemini-helium` is not Gemini Helium.
    for (const provider of ["anthropic", "openai", "Google"]) {
      expect(
        resolveAiOutputCeiling("analyze", { provider, providerModel: "gemini-helium" }, { kind: "level", level: "xhigh" }),
      ).toBe(AI_OPERATION_MAX_OUTPUT_TOKENS.analyze);
    }
  });

  it("leaves the Claude 5.6 exception and every paid model where they were", () => {
    const max = { kind: "level", level: "max" } as const;
    expect(resolveAiOutputCeiling("analyze", { provider: "anthropic", providerModel: "claude-sonnet-5-6" }, max)).toBe(8192);
    expect(resolveAiOutputCeiling("analyze", { provider: "anthropic", providerModel: "claude-opus-5-6" }, max)).toBe(8192);
    expect(resolveAiOutputCeiling("analyze", { provider: "openai", providerModel: "gpt-6.2-sol" }, max)).toBe(4096);
    expect(resolveAiOutputCeiling("suggest", { provider: "openai", providerModel: "gpt-6.2-sol" }, max)).toBe(8192);
  });
});

describe("resolveAiReasoningPolicy on the staged rows", () => {
  it.each([
    ["gemini-helium", HELIUM_ROW, "analyze", "minimal", 32768],
    ["gemini-helium", HELIUM_ROW, "suggest", "medium", 32768],
    ["gemini-4-hydrogen", HYDROGEN_ROW, "analyze", "low", 32768],
    ["gemini-4-hydrogen", HYDROGEN_ROW, "suggest", "medium", 32768],
    ["gemini-4-hydrogen", HYDROGEN_ROW, "ask", "medium", 32768],
  ] as const)("runs %s %s at Automatic %s with a %d ceiling", async (model, row, operation, level, ceiling) => {
    const { decision, warns } = await decide(operation, selection(model), row);
    expect(decision).toEqual({
      policy: { reasoning: { kind: "level", level }, maxOutputTokens: ceiling },
      source: "automatic",
      reason: null,
    });
    expect(warns).toEqual([]);
  });

  it("honours a manual xhigh on both models, with the 65,536 ceiling", async () => {
    for (const [model, row] of [
      ["gemini-helium", HELIUM_ROW],
      ["gemini-4-hydrogen", HYDROGEN_ROW],
    ] as const) {
      for (const operation of OPERATIONS) {
        const { decision } = await decide(operation, selection(model, { reasoningPreference: "xhigh" }), row);
        expect(decision).toEqual({
          policy: { reasoning: { kind: "level", level: "xhigh" }, maxOutputTokens: 65536 },
          source: "manual",
          reason: null,
        });
      }
    }
  });

  it("never resolves Gemini Hydrogen to `minimal`, even from a saved manual `minimal`", async () => {
    // The catalog row does not list it, so the request runs at Hydrogen's
    // Automatic level and says why. The saved preference is not rewritten.
    for (const operation of OPERATIONS) {
      const { decision, warns } = await decide(operation, selection("gemini-4-hydrogen", { reasoningPreference: "minimal" }), HYDROGEN_ROW);
      expect(decision.policy.reasoning).toEqual({ kind: "level", level: operation === "analyze" ? "low" : "medium" });
      expect(decision.policy.maxOutputTokens).toBe(32768);
      expect(decision.reason).toBe("manual_level_unsupported");
      expect(warns.join("\n")).toContain("manual_level_unsupported");
    }
  });

  it("bounds the fail-open path at the provider default's ceiling", async () => {
    for (const operation of OPERATIONS) {
      const { decision } = await decide(operation, selection("gemini-helium"), null);
      expect(decision.policy).toEqual({ reasoning: { kind: "provider_default" }, maxOutputTokens: 65536 });
      expect(decision.source).toBe("provider_default_fallback");
    }
  });

  it("logs the resolved level and the Gemini 4 ceiling", async () => {
    const { decision } = await decide("analyze", selection("gemini-helium", { source: "system_default" }), HELIUM_ROW);
    expect(formatReasoningPolicyLog("analyze-paper", "analyze", decision)).toBe(
      "analyze-paper reasoning_policy operation=analyze source=automatic level=minimal max_output_tokens=32768",
    );
  });
});

describe("a Google row that lists a level Google does not accept for its model", () => {
  // The catalog's CHECKs keep a row's Automatic levels inside its own list, but
  // nothing in the database knows which levels Google accepts. A row that
  // disagrees with Google is decided by Google's rule, so the decision — and
  // the reasoning_policy log line and telemetry row built from it — names what
  // is actually sent, rather than a level the registry then narrows away.
  const HYDROGEN_LISTING_MINIMAL = { ...HYDROGEN_ROW, reasoning_levels: ["minimal", "low", "medium", "high", "xhigh"] };
  const HELIUM_LISTING_MAX = { ...HELIUM_ROW, reasoning_levels: ["minimal", "low", "medium", "high", "xhigh", "max"] };
  const FLASH_LISTING_XHIGH = {
    provider: "google",
    provider_model: "gemini-3.8-flash",
    reasoning_levels: ["low", "medium", "high", "xhigh"],
    auto_analyze_reasoning_level: "low",
    auto_suggest_reasoning_level: "medium",
  };
  const automatic = (operation: AiOperation, analyze: AiReasoningLevel, suggest: AiReasoningLevel) =>
    operation === "analyze" ? analyze : suggest;

  it("runs a saved manual `minimal` on a Hydrogen row that lists it at Hydrogen's Automatic level, and says why", async () => {
    for (const operation of OPERATIONS) {
      const { decision, warns } = await decide(
        operation,
        selection("gemini-4-hydrogen", { reasoningPreference: "minimal" }),
        HYDROGEN_LISTING_MINIMAL,
      );
      expect(decision).toEqual({
        policy: { reasoning: { kind: "level", level: automatic(operation, "low", "medium") }, maxOutputTokens: 32768 },
        source: "automatic",
        reason: "manual_level_unsupported",
      });
      expect(warns).toEqual([
        "test-op reasoning_policy_fallback reason=manual_level_unsupported provider=google model=gemini-4-hydrogen",
      ]);
    }
  });

  it("never sends an Automatic `minimal` a drifted Hydrogen row names: the provider default, at its ceiling", async () => {
    const row = { ...HYDROGEN_LISTING_MINIMAL, auto_analyze_reasoning_level: "minimal", auto_suggest_reasoning_level: "minimal" };
    for (const operation of OPERATIONS) {
      const { decision, warns } = await decide(operation, selection("gemini-4-hydrogen"), row);
      expect(decision).toEqual({
        policy: { reasoning: { kind: "provider_default" }, maxOutputTokens: 65536 },
        source: "provider_default_fallback",
        reason: "invalid_metadata",
      });
      expect(warns).toEqual(["test-op reasoning_policy_fallback reason=invalid_metadata provider=google model=gemini-4-hydrogen"]);
    }
  });

  it("does not honour `max` on a Helium row that lists it", async () => {
    for (const operation of OPERATIONS) {
      const { decision } = await decide(operation, selection("gemini-helium", { reasoningPreference: "max" }), HELIUM_LISTING_MAX);
      expect(decision).toEqual({
        policy: { reasoning: { kind: "level", level: automatic(operation, "minimal", "medium") }, maxOutputTokens: 32768 },
        source: "automatic",
        reason: "manual_level_unsupported",
      });
    }
  });

  it("does not honour `xhigh` on a Flash row that lists it", async () => {
    for (const operation of OPERATIONS) {
      const { decision, warns } = await decide(
        operation,
        selection("gemini-3.8-flash", { reasoningPreference: "xhigh" }),
        FLASH_LISTING_XHIGH,
      );
      expect(decision).toEqual({
        policy: {
          reasoning: { kind: "level", level: automatic(operation, "low", "medium") },
          maxOutputTokens: AI_OPERATION_MAX_OUTPUT_TOKENS[operation],
        },
        source: "automatic",
        reason: "manual_level_unsupported",
      });
      expect(warns).toEqual([
        "test-op reasoning_policy_fallback reason=manual_level_unsupported provider=google model=gemini-3.8-flash",
      ]);
    }
  });

  it("still honours every level a drifted row lists that Google accepts", async () => {
    for (const operation of OPERATIONS) {
      for (const level of ["low", "medium", "high", "xhigh"] as const) {
        const { decision } = await decide(
          operation,
          selection("gemini-4-hydrogen", { reasoningPreference: level }),
          HYDROGEN_LISTING_MINIMAL,
        );
        expect(decision).toMatchObject({ policy: { reasoning: { kind: "level", level } }, source: "manual", reason: null });
      }
      const { decision } = await decide(operation, selection("gemini-3.8-flash", { reasoningPreference: "high" }), FLASH_LISTING_XHIGH);
      expect(decision).toMatchObject({ policy: { reasoning: { kind: "level", level: "high" } }, source: "manual", reason: null });
    }
  });

  it("decides only levels the model accepts, for every saved level on every drifted row", async () => {
    for (const [model, row] of [
      ["gemini-4-hydrogen", HYDROGEN_LISTING_MINIMAL],
      ["gemini-helium", HELIUM_LISTING_MAX],
      ["gemini-3.8-flash", FLASH_LISTING_XHIGH],
    ] as const) {
      for (const operation of OPERATIONS) {
        for (const level of [...ALL_LEVELS, null]) {
          const { decision } = await decide(operation, selection(model, { reasoningPreference: level }), row);
          const reasoning = decision.policy.reasoning;
          if (reasoning.kind === "level") expect(geminiModelAcceptsLevel(model, reasoning.level)).toBe(true);
        }
      }
    }
  });

  it("leaves every other provider's row exactly as listed, even under a Gemini model name", async () => {
    const sonnet = {
      provider: "anthropic",
      provider_model: "claude-sonnet-5-6",
      reasoning_levels: ["low", "medium", "high", "xhigh", "max"],
      auto_analyze_reasoning_level: "low",
      auto_suggest_reasoning_level: "medium",
    };
    const borrowedName = { ...HYDROGEN_LISTING_MINIMAL, provider: "anthropic" };
    for (const operation of OPERATIONS) {
      const anthropic = { provider: "anthropic" as AiModelSelection["provider"] };
      const max = await decide(operation, selection("claude-sonnet-5-6", { ...anthropic, reasoningPreference: "max" }), sonnet);
      expect(max.decision).toMatchObject({ policy: { reasoning: { kind: "level", level: "max" } }, source: "manual", reason: null });
      const minimal = await decide(
        operation,
        selection("gemini-4-hydrogen", { ...anthropic, reasoningPreference: "minimal" }),
        borrowedName,
      );
      expect(minimal.decision).toMatchObject({
        policy: { reasoning: { kind: "level", level: "minimal" } },
        source: "manual",
        reason: null,
      });
    }
  });
});
