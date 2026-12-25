// @vitest-environment node
//
// GEMINI-MODEL-UPGRADE-001A, GEMINI-HYDROGEN-ONLY-001D — the provider-quota monitor with the Gemini 4
// models: Gemini Hydrogen, the system default, and Gemini Helium, whose canary history Google may still report.
//
// `get-gemini-provider-quota` is deferred under C29 (billing is disabled on the Google project, so its
// Cloud Monitoring call is refused), but it is still deployed and still names the system default. These
// tests pin what 001A must not break there:
//
//   - it reports the model Google's own `model` label carries, whatever that is — a new model name needs
//     no allowlist entry and is never folded into another model's numbers;
//   - a model it has no series for — including the configured default itself — gets NO dimension, never a
//     zero: absence stays absence;
//   - the configured default it reports is the shared resolver's, so it agrees with Analyze and Suggest
//     about the default, and falls back to `gemini-4-hydrogen` like they do — never to Helium (001D).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_GEMINI_MODEL, resolveGeminiModel } from "../geminiModel.ts";
import {
  normalizeMonitoringTimeSeries,
  unavailableProviderQuota,
  type RawPoint,
  type RawTimeSeries,
} from "../geminiMonitoring.ts";

const BASE = "generativelanguage.googleapis.com/quota";
const REQ = `${BASE}/generate_content_free_tier_requests`;
const TOK = `${BASE}/generate_content_free_tier_input_token_count`;
const DAY_REQ = "GenerateContentRequestsPerDayPerProjectPerModel-FreeTier";
const DAY_TOK = "GenerateContentInputTokensPerModelPerDay-FreeTier";

const pt = (v: number): RawPoint => ({ value: { int64Value: String(v) } });
const series = (type: string, model: string, limitName: string, points: RawPoint[]): RawTimeSeries => ({
  metric: { type, labels: { model, limit_name: limitName } },
  points,
});
const opts = (configuredModel: string) => ({
  configuredModel,
  collectedAt: "2026-12-24T12:00:00Z",
  metricsMayLagSeconds: 240,
});

describe("the provider-quota monitor with Gemini Hydrogen and Gemini Helium", () => {
  it("reports each new model under Google's own label, as its own dimension", () => {
    const res = normalizeMonitoringTimeSeries(
      [
        series(`${REQ}/limit`, "gemini-helium", DAY_REQ, [pt(250)]),
        series(`${REQ}/usage`, "gemini-helium", DAY_REQ, [pt(3), pt(4)]),
        series(`${REQ}/limit`, "gemini-4-hydrogen", DAY_REQ, [pt(100)]),
        series(`${REQ}/usage`, "gemini-4-hydrogen", DAY_REQ, [pt(1)]),
        series(`${REQ}/usage`, "gemini-3.5-flash", DAY_REQ, [pt(9)]),
      ],
      opts("gemini-4-hydrogen"),
    );
    expect(res.status).toBe("ok");
    expect(res.configuredModel).toBe("gemini-4-hydrogen");
    expect(res.observedModels).toEqual(["gemini-3.5-flash", "gemini-4-hydrogen", "gemini-helium"]);
    const by = (model: string) => res.dimensions.filter((d) => d.model === model);
    expect(by("gemini-helium")).toEqual([
      expect.objectContaining({ category: "requests", window: "day", used: 7, limit: 250, remaining: 243 }),
    ]);
    expect(by("gemini-4-hydrogen")).toEqual([
      expect.objectContaining({ category: "requests", window: "day", used: 1, limit: 100, remaining: 99 }),
    ]);
    // Flash usage stays Flash's, and Helium's canary history stays Helium's: neither is credited to the
    // new default.
    expect(by("gemini-3.5-flash")).toEqual([expect.objectContaining({ used: 9, limit: null, remaining: null })]);
  });

  it("never invents a zero for the configured default when Google has no series for it", () => {
    // The first hours after GEMINI_MODEL moves: every series Google holds is still Flash's.
    const res = normalizeMonitoringTimeSeries(
      [
        series(`${REQ}/limit`, "gemini-3.5-flash", DAY_REQ, [pt(250)]),
        series(`${REQ}/usage`, "gemini-3.5-flash", DAY_REQ, [pt(12)]),
        series(`${TOK}/usage`, "gemini-3.5-flash", DAY_TOK, [pt(5000)]),
      ],
      opts(resolveGeminiModel("gemini-4-hydrogen")),
    );
    expect(res.configuredModel).toBe("gemini-4-hydrogen");
    expect(res.observedModels).toEqual(["gemini-3.5-flash"]);
    expect(res.dimensions.some((d) => d.model === "gemini-4-hydrogen")).toBe(false);
    for (const d of res.dimensions) {
      expect(d.model).toBe("gemini-3.5-flash");
      expect(d.used).not.toBe(0);
    }
  });

  it("leaves usage and remaining null for a new model Google reports a limit for but no usage", () => {
    const res = normalizeMonitoringTimeSeries(
      [series(`${REQ}/limit`, "gemini-4-hydrogen", DAY_REQ, [pt(100)])],
      opts("gemini-4-hydrogen"),
    );
    expect(res.dimensions).toEqual([
      expect.objectContaining({ model: "gemini-4-hydrogen", limit: 100, used: null, remaining: null, exceededAttempts: null }),
    ]);
  });

  it("names the shared fallback, gemini-4-hydrogen, when GEMINI_MODEL is unset — even when Monitoring is unavailable", () => {
    for (const unset of [undefined, "", "  "]) {
      const res = unavailableProviderQuota(resolveGeminiModel(unset), "2026-12-24T12:00:00Z", "unavailable");
      expect(res.configuredModel).toBe("gemini-4-hydrogen");
      expect(res.configuredModel).toBe(DEFAULT_GEMINI_MODEL);
      expect(res.configuredModel).not.toMatch(/helium/);
    }
    const res = unavailableProviderQuota(resolveGeminiModel(undefined), "2026-12-24T12:00:00Z", "unavailable");
    expect(res.status).toBe("unavailable");
    expect(res.dimensions).toEqual([]);
    expect(res.observedModels).toEqual([]);
  });

  it("takes its configured model from the shared resolver, never from a model-id literal", () => {
    const source = readFileSync(
      new URL("../../get-gemini-provider-quota/index.ts", import.meta.url),
      "utf8",
    );
    expect(source).toContain('import { resolveGeminiModel } from "../_shared/geminiModel.ts";');
    expect(source).toContain('const configuredModel = resolveGeminiModel(Deno.env.get("GEMINI_MODEL"));');
    // A quoted model id (e.g. "gemini-3.5-flash", 'gemini-helium') would be a second default.
    expect(source).not.toMatch(/["'`]gemini-(?:\d|helium|hydrogen|flash|pro|4)/);
  });
});
