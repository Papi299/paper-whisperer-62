// @vitest-environment node
//
// AI-MULTI-PROVIDER-001D — the pure list-price cost estimate.
//
// No network, no database, no clock: every rule is exercised against injected
// price records and hand-built usage. The shipped Gemini book is used only where
// a test is about the shipped book.
import { describe, it, expect } from "vitest";
import {
  AI_COST_AMOUNT_DECIMALS,
  estimateAiListPriceCost,
  formatFemtoUsd,
  parseRateNanoUsdPerMTok,
  type AiCostEstimate,
} from "../aiCostEstimate.ts";
import {
  AI_USAGE_INVALID,
  AI_USAGE_NOT_APPLICABLE,
  AI_USAGE_NOT_RETURNED,
  AI_USAGE_UNREPORTED,
  finalizeReportedUsage,
  reportedTokens,
  type AiProviderUsage,
  type AiUsageDimensions,
} from "../aiUsage.ts";
import type { AiListPriceRecord } from "../aiPriceBook.ts";

const AT = new Date("2026-10-01T00:00:00Z");

function record(overrides: Partial<AiListPriceRecord> = {}): AiListPriceRecord {
  return {
    id: "acme/model-x@2026-09-13",
    provider: "acme",
    providerModel: "model-x",
    validFrom: "2026-09-13T00:00:00Z",
    validUntil: null,
    inputUsdPerMTok: "2",
    cachedInputUsdPerMTok: "0.2",
    cacheWriteInputUsdPerMTok: "2.5",
    outputUsdPerMTok: "10",
    maxInputTokens: null,
    sourceUrl: "https://example.test/pricing",
    verifiedOn: "2026-09-13",
    ...overrides,
  };
}

function usage(dims: Partial<AiUsageDimensions>, unmodeled = false): AiProviderUsage {
  const built = finalizeReportedUsage(
    {
      inputTokens: reportedTokens(0),
      cachedInputTokens: reportedTokens(0),
      cacheWriteInputTokens: reportedTokens(0),
      outputTokens: reportedTokens(0),
      reasoningOutputTokens: AI_USAGE_UNREPORTED,
      providerTotalTokens: AI_USAGE_NOT_APPLICABLE,
      ...dims,
    },
    unmodeled,
  );
  if (built.kind !== "reported") throw new Error("fixture usage failed validation");
  return built;
}

function estimate(
  u: AiProviderUsage,
  opts: Partial<Parameters<typeof estimateAiListPriceCost>[0]> = {},
): AiCostEstimate {
  return estimateAiListPriceCost({
    provider: "acme",
    providerModel: "model-x",
    at: AT,
    attempts: 1,
    usage: u,
    priceRecords: [record()],
    ...opts,
  });
}

describe("ordinary pricing", () => {
  it("prices input and output at their own rates", () => {
    // 1,000 x $2/M + 500 x $10/M = $0.002 + $0.005
    const e = estimate(usage({ inputTokens: reportedTokens(1000), outputTokens: reportedTokens(500) }));
    expect(e.status).toBe("estimated");
    expect(e.amountUsd).toBe("0.007000000000000");
    expect(e.lowerBoundReasons).toEqual([]);
  });

  it("prices cache reads at the cached rate, not the input rate", () => {
    // uncached 600 x $2/M + cached 400 x $0.2/M
    const e = estimate(
      usage({ inputTokens: reportedTokens(1000), cachedInputTokens: reportedTokens(400) }),
    );
    expect(e.amountUsd).toBe("0.001280000000000");
  });

  it("prices cache writes at the cache-write rate, disjoint from reads", () => {
    // uncached 500 x $2/M + cached 300 x $0.2/M + written 200 x $2.5/M
    const e = estimate(
      usage({
        inputTokens: reportedTokens(1000),
        cachedInputTokens: reportedTokens(300),
        cacheWriteInputTokens: reportedTokens(200),
      }),
    );
    expect(e.amountUsd).toBe("0.001560000000000");
  });

  it("carries a snapshot of exactly the rates it used", () => {
    const e = estimate(usage({ inputTokens: reportedTokens(10), outputTokens: reportedTokens(1) }));
    expect(e.prices).toEqual({
      recordId: "acme/model-x@2026-09-13",
      inputUsdPerMTok: "2",
      cachedInputUsdPerMTok: "0.2",
      cacheWriteInputUsdPerMTok: "2.5",
      outputUsdPerMTok: "10",
    });
  });
});

describe("no double counting", () => {
  it("never adds reasoning on top of output — it is already inside it", () => {
    const withReasoning = estimate(
      usage({ outputTokens: reportedTokens(1186), reasoningOutputTokens: reportedTokens(1024) }),
    );
    const withoutReasoning = estimate(usage({ outputTokens: reportedTokens(1186) }));
    expect(withReasoning.amountUsd).toBe(withoutReasoning.amountUsd);
    expect(withReasoning.amountUsd).toBe("0.011860000000000");
  });

  it("never prices the provider's own total", () => {
    const a = estimate(usage({ inputTokens: reportedTokens(75), outputTokens: reportedTokens(1186) }));
    const b = estimate(
      usage({
        inputTokens: reportedTokens(75),
        outputTokens: reportedTokens(1186),
        providerTotalTokens: reportedTokens(99_999),
      }),
    );
    expect(b.amountUsd).toBe(a.amountUsd);
  });

  it("does not price cached tokens as input AND as cached", () => {
    const allCached = estimate(
      usage({ inputTokens: reportedTokens(1000), cachedInputTokens: reportedTokens(1000) }),
    );
    // 1,000 x $0.2/M only — not 1,000 x $2/M on top.
    expect(allCached.amountUsd).toBe("0.000200000000000");
  });
});

describe("unknown is never zero", () => {
  it("returns no amount — not 0 — when the provider returned no usage", () => {
    const e = estimate(AI_USAGE_NOT_RETURNED);
    expect(e.status).toBe("usage_unavailable");
    expect(e.amountUsd).toBeNull();
    expect(e.prices).toBeNull();
  });

  it("returns no amount when the usage failed validation", () => {
    expect(estimate(AI_USAGE_INVALID)).toMatchObject({ status: "usage_unavailable", amountUsd: null });
  });

  it("prices a REPORTED zero as exactly zero", () => {
    const e = estimate(usage({ inputTokens: reportedTokens(0), outputTokens: reportedTokens(0) }));
    expect(e.status).toBe("estimated");
    expect(e.amountUsd).toBe("0.000000000000000");
  });

  it.each([
    ["inputTokens"],
    ["outputTokens"],
    ["cachedInputTokens"],
    ["cacheWriteInputTokens"],
  ] as const)("refuses to guess when %s — which has a price of its own — is unreported", (dim) => {
    const e = estimate(usage({ inputTokens: reportedTokens(100), [dim]: AI_USAGE_UNREPORTED }));
    expect(e.status).toBe("usage_incomplete");
    expect(e.amountUsd).toBeNull();
  });

  it("still estimates when only informational dimensions are unreported", () => {
    const e = estimate(
      usage({
        inputTokens: reportedTokens(100),
        outputTokens: reportedTokens(10),
        reasoningOutputTokens: AI_USAGE_UNREPORTED,
        providerTotalTokens: AI_USAGE_UNREPORTED,
      }),
    );
    expect(e.status).toBe("estimated");
  });

  it("treats a dimension the protocol does not have as zero, not unknown", () => {
    const e = estimate(
      usage({ inputTokens: reportedTokens(100), cacheWriteInputTokens: AI_USAGE_NOT_APPLICABLE }),
    );
    expect(e.status).toBe("estimated");
    expect(e.amountUsd).toBe("0.000200000000000");
  });
});

describe("pricing availability", () => {
  const u = usage({ inputTokens: reportedTokens(100), outputTokens: reportedTokens(10) });

  it("is unpriced for a model with no record", () => {
    const e = estimate(u, { providerModel: "model-y" });
    expect(e).toMatchObject({ status: "unpriced", amountUsd: null, prices: null });
  });

  it("is unpriced before a record's validity starts", () => {
    expect(estimate(u, { at: new Date("2026-09-12T23:59:59Z") }).status).toBe("unpriced");
  });

  it("is unpriced when two records overlap — a lookup is never a choice", () => {
    const e = estimate(u, { priceRecords: [record(), record({ id: "acme/model-x@2026-09-20" })] });
    expect(e.status).toBe("unpriced");
  });

  it("never prices cache reads at another rate when the record has none", () => {
    const cached = usage({ inputTokens: reportedTokens(100), cachedInputTokens: reportedTokens(1) });
    expect(estimate(cached, { priceRecords: [record({ cachedInputUsdPerMTok: null })] }).status).toBe("unpriced");
    // …but a record without the rate still prices a request that had none.
    const none = estimate(u, { priceRecords: [record({ cachedInputUsdPerMTok: null })] });
    expect(none.status).toBe("estimated");
    expect(none.prices?.cachedInputUsdPerMTok).toBeNull();
  });

  it("never prices cache writes at another rate when the record has none", () => {
    const written = usage({ inputTokens: reportedTokens(100), cacheWriteInputTokens: reportedTokens(1) });
    expect(
      estimate(written, { priceRecords: [record({ cacheWriteInputUsdPerMTok: null })] }).status,
    ).toBe("unpriced");
  });

  it("is unpriced above a record's prompt-size tier, and priced at it", () => {
    const tiered = [record({ maxInputTokens: 100 })];
    expect(estimate(u, { priceRecords: tiered }).status).toBe("estimated");
    const over = usage({ inputTokens: reportedTokens(101) });
    expect(estimate(over, { priceRecords: tiered }).status).toBe("unpriced");
  });

  it.each(["1e-3", "-1", ".5", "1.", "01.5", "0.1234567891", "", " 2"])(
    "prices nothing from a malformed rate %j",
    (rate) => {
      expect(estimate(u, { priceRecords: [record({ inputUsdPerMTok: rate })] }).status).toBe("unpriced");
    },
  );

  it("decides usage before pricing — no record is consulted for missing usage", () => {
    expect(estimate(AI_USAGE_NOT_RETURNED, { providerModel: "model-y" }).status).toBe("usage_unavailable");
  });
});

describe("prices that change over time", () => {
  const u = usage({ inputTokens: reportedTokens(1_000_000), outputTokens: reportedTokens(1_000_000) });
  const book = [
    record({ id: "acme/model-x@2026-09-13", validUntil: "2027-01-01T00:00:00Z" }),
    record({
      id: "acme/model-x@2027-01-01",
      validFrom: "2027-01-01T00:00:00Z",
      inputUsdPerMTok: "4",
      outputUsdPerMTok: "20",
    }),
  ];

  it("uses the record in effect at the event's instant", () => {
    expect(estimate(u, { priceRecords: book, at: new Date("2026-12-31T23:59:59Z") })).toMatchObject({
      amountUsd: "12.000000000000000",
      prices: { recordId: "acme/model-x@2026-09-13" },
    });
    expect(estimate(u, { priceRecords: book, at: new Date("2027-01-01T00:00:00Z") })).toMatchObject({
      amountUsd: "24.000000000000000",
      prices: { recordId: "acme/model-x@2027-01-01" },
    });
  });

  it("leaves an earlier estimate's snapshot untouched when a later record is added", () => {
    const at = new Date("2026-10-01T00:00:00Z");
    const before = estimate(u, { priceRecords: [book[0]], at });
    const after = estimate(u, { priceRecords: book, at });
    expect(after).toEqual(before);
  });

  it("prices the shipped Gemini 3.6 Flash change on each side and not inside the timezone gap", () => {
    const gemini = usage({ inputTokens: reportedTokens(1_000_000), outputTokens: reportedTokens(1_000_000) });
    const at = (iso: string) =>
      estimateAiListPriceCost({
        provider: "google",
        providerModel: "gemini-3.6-flash",
        at: new Date(iso),
        attempts: 1,
        usage: gemini,
      });
    expect(at("2026-10-01T00:00:00Z").amountUsd).toBe("4.500000000000000"); // 0.75 + 3.75
    expect(at("2026-12-31T12:00:00Z").status).toBe("unpriced");
    expect(at("2027-02-01T00:00:00Z").amountUsd).toBe("9.000000000000000"); // 1.50 + 7.50
  });
});

describe("lower bounds", () => {
  const u = usage({ inputTokens: reportedTokens(100), outputTokens: reportedTokens(10) });

  it("is a lower bound when more than one provider attempt happened", () => {
    const e = estimate(u, { attempts: 2 });
    expect(e.status).toBe("estimated_lower_bound");
    expect(e.lowerBoundReasons).toEqual(["multiple_attempts"]);
    // The amount itself is still exact for the usage that was reported.
    expect(e.amountUsd).toBe(estimate(u).amountUsd);
  });

  it("is a lower bound when the provider reported unmodeled billable usage", () => {
    const e = estimate(usage({ inputTokens: reportedTokens(100) }, true));
    expect(e.status).toBe("estimated_lower_bound");
    expect(e.lowerBoundReasons).toEqual(["unmodeled_usage"]);
  });

  it("names both reasons when both hold", () => {
    expect(estimate(usage({}, true), { attempts: 3 }).lowerBoundReasons).toEqual([
      "multiple_attempts",
      "unmodeled_usage",
    ]);
  });
});

describe("exact decimal arithmetic", () => {
  it("has no floating-point drift where floats do", () => {
    // 3 x $0.1/M is 3e-7 exactly; in binary floating point it is not.
    expect((3 * 0.1) / 1_000_000).not.toBe(3e-7);
    const e = estimate(usage({ inputTokens: reportedTokens(3) }), {
      priceRecords: [record({ inputUsdPerMTok: "0.1" })],
    });
    expect(e.amountUsd).toBe("0.000000300000000");
  });

  it("represents the smallest rate on a single token", () => {
    const e = estimate(usage({ inputTokens: reportedTokens(1) }), {
      priceRecords: [record({ inputUsdPerMTok: "0.000000001" })],
    });
    expect(e.amountUsd).toBe("0.000000000000001");
  });

  it("stays exact at the largest accepted usage and a nine-decimal rate", () => {
    const e = estimate(
      usage({ inputTokens: reportedTokens(100_000_000), outputTokens: reportedTokens(100_000_000) }),
      { priceRecords: [record({ inputUsdPerMTok: "999.999999999", outputUsdPerMTok: "0.000000003" })] },
    );
    // 1e8 x 999.999999999 / 1e6 = 99,999.9999999 and 1e8 x 3e-9 / 1e6 = 3e-7:
    // the sum carries across every digit and is still exact.
    expect(e.amountUsd).toBe("100000.000000200000000");
  });

  it("always formats exactly fifteen decimals", () => {
    expect(AI_COST_AMOUNT_DECIMALS).toBe(15);
    expect(formatFemtoUsd(0n)).toBe("0.000000000000000");
    expect(formatFemtoUsd(1n)).toBe("0.000000000000001");
    expect(formatFemtoUsd(1234567890123456789n)).toBe("1234.567890123456789");
    expect(() => formatFemtoUsd(-1n)).toThrow(RangeError);
  });

  it("parses rates into exact integer nano-dollars per million tokens", () => {
    expect(parseRateNanoUsdPerMTok("0.075")).toBe(75_000_000n);
    expect(parseRateNanoUsdPerMTok("1.50")).toBe(1_500_000_000n);
    expect(parseRateNanoUsdPerMTok("9")).toBe(9_000_000_000n);
    expect(parseRateNanoUsdPerMTok("0.000000001")).toBe(1n);
    for (const bad of ["01.5", ".5", "1.", "-1", "1e3", "0.1234567890", "NaN", "Infinity"]) {
      expect(parseRateNanoUsdPerMTok(bad)).toBeNull();
    }
  });
});

describe("free tier is not a price", () => {
  it("prices a shipped Gemini request above zero — the estimate never reads account status", () => {
    const e = estimateAiListPriceCost({
      provider: "google",
      providerModel: "gemini-3.5-flash",
      at: AT,
      attempts: 1,
      usage: usage({
        inputTokens: reportedTokens(2000),
        outputTokens: reportedTokens(300),
        cacheWriteInputTokens: AI_USAGE_NOT_APPLICABLE,
      }),
    });
    // 2,000 x $1.50/M + 300 x $9.00/M
    expect(e).toMatchObject({ status: "estimated", amountUsd: "0.005700000000000" });
    expect(e.prices?.recordId).toBe("google/gemini-3.5-flash@2026-09-13");
  });
});

describe("the staged paid providers — AI-MULTI-PROVIDER-001E", () => {
  it("selects the Claude Sonnet 5 record and prices it exactly", () => {
    const e = estimateAiListPriceCost({
      provider: "anthropic",
      providerModel: "claude-sonnet-5",
      at: AT,
      attempts: 1,
      usage: usage({
        inputTokens: reportedTokens(3000),
        outputTokens: reportedTokens(500),
        providerTotalTokens: AI_USAGE_NOT_APPLICABLE,
      }),
    });
    // 3,000 x $2.00/M + 500 x $10.00/M = $0.006 + $0.005
    expect(e).toMatchObject({ status: "estimated", amountUsd: "0.011000000000000" });
    expect(e.prices?.recordId).toBe("anthropic/claude-sonnet-5@2026-09-17");
    expect(e.prices?.outputUsdPerMTok).toBe("10.00");
  });

  it("selects the GPT-5.6 Terra record and prices it exactly", () => {
    const e = estimateAiListPriceCost({
      provider: "openai",
      providerModel: "gpt-5.6-terra",
      at: AT,
      attempts: 1,
      usage: usage({
        inputTokens: reportedTokens(3000),
        outputTokens: reportedTokens(500),
      }),
    });
    // 3,000 x $2.00/M + 500 x $12.00/M = $0.006 + $0.006
    expect(e).toMatchObject({ status: "estimated", amountUsd: "0.012000000000000" });
    expect(e.prices?.recordId).toBe("openai/gpt-5.6-terra@2026-09-17");
    // Same input rate, different output rate: the two records are not one
    // record wearing two names.
    expect(e.prices?.outputUsdPerMTok).toBe("12.00");
  });

  it("refuses to price ANY positive Anthropic cache write, at any rate", () => {
    // The ambiguity this record exists to refuse. Anthropic's 5-minute write is
    // $2.50/MTok and its 1-hour write $4.00/MTok; `cache_creation_input_tokens`
    // is the sum of both, so a single number cannot be priced without knowing a
    // split the response does not always report. One token is enough.
    const e = estimateAiListPriceCost({
      provider: "anthropic",
      providerModel: "claude-sonnet-5",
      at: AT,
      attempts: 1,
      usage: usage({
        inputTokens: reportedTokens(3000),
        cacheWriteInputTokens: reportedTokens(1),
        outputTokens: reportedTokens(500),
        providerTotalTokens: AI_USAGE_NOT_APPLICABLE,
      }),
    });
    expect(e.status).toBe("unpriced");
    expect(e.amountUsd).toBeNull();
    expect(e.prices).toBeNull();
  });

  it("does not let a missing cache-creation breakdown become a confident estimate", () => {
    // The specific trap: `readAnthropicUnmodeledUsage` raises `unmodeledUsage`
    // from the per-TTL `cache_creation` object, which Anthropic only sometimes
    // sends. A response with cache-write tokens but no breakdown therefore
    // arrives here with unmodeled=false — and must STILL not be priced, which
    // is what the null rate guarantees and a $2.50 rate would not.
    const e = estimateAiListPriceCost({
      provider: "anthropic",
      providerModel: "claude-sonnet-5",
      at: AT,
      attempts: 1,
      usage: usage(
        {
          inputTokens: reportedTokens(5000),
          cacheWriteInputTokens: reportedTokens(2000),
          outputTokens: reportedTokens(400),
          providerTotalTokens: AI_USAGE_NOT_APPLICABLE,
        },
        false,
      ),
    });
    expect(e.status).toBe("unpriced");
  });

  it("prices an Anthropic cache READ, which has only one rate", () => {
    const e = estimateAiListPriceCost({
      provider: "anthropic",
      providerModel: "claude-sonnet-5",
      at: AT,
      attempts: 1,
      usage: usage({
        inputTokens: reportedTokens(3000),
        cachedInputTokens: reportedTokens(1000),
        outputTokens: reportedTokens(500),
        providerTotalTokens: AI_USAGE_NOT_APPLICABLE,
      }),
    });
    // 2,000 uncached x $2.00/M + 1,000 cached x $0.20/M + 500 x $10.00/M
    expect(e).toMatchObject({ status: "estimated", amountUsd: "0.009200000000000" });
  });

  it("prices an OpenAI cache write, which has exactly one rate", () => {
    const e = estimateAiListPriceCost({
      provider: "openai",
      providerModel: "gpt-5.6-terra",
      at: AT,
      attempts: 1,
      usage: usage({
        inputTokens: reportedTokens(4000),
        cachedInputTokens: reportedTokens(1000),
        cacheWriteInputTokens: reportedTokens(1000),
        outputTokens: reportedTokens(200),
      }),
    });
    // 2,000 uncached x $2.00/M + 1,000 x $0.20/M + 1,000 x $2.50/M + 200 x $12.00/M
    expect(e).toMatchObject({ status: "estimated", amountUsd: "0.009100000000000" });
  });

  it("leaves a long-context Terra request unpriced rather than using the short-context rate", () => {
    const e = estimateAiListPriceCost({
      provider: "openai",
      providerModel: "gpt-5.6-terra",
      at: AT,
      attempts: 1,
      usage: usage({
        inputTokens: reportedTokens(272_001),
        outputTokens: reportedTokens(500),
      }),
    });
    expect(e.status).toBe("unpriced");
    expect(e.amountUsd).toBeNull();
  });

  it("prices a Terra request of exactly the threshold — the tier boundary is inclusive", () => {
    // `maxInputTokens` is compared with `>`, matching OpenAI's "exceeding 272K".
    // Asserted as a pair with the test above so neither an off-by-one that
    // over-prices nor one that under-serves can pass.
    const e = estimateAiListPriceCost({
      provider: "openai",
      providerModel: "gpt-5.6-terra",
      at: AT,
      attempts: 1,
      usage: usage({
        inputTokens: reportedTokens(272_000),
        outputTokens: reportedTokens(0),
      }),
    });
    expect(e.status).toBe("estimated");
    expect(e.amountUsd).toBe("0.544000000000000");
  });

  it("never adds reasoning tokens to output for either paid model", () => {
    // Reasoning is a SUBSET of output on both providers, and both records price
    // output once. The same request priced with and without a reported
    // reasoning count must cost exactly the same.
    for (const [provider, model] of [
      ["anthropic", "claude-sonnet-5"],
      ["openai", "gpt-5.6-terra"],
    ]) {
      const base = {
        provider,
        providerModel: model,
        at: AT,
        attempts: 1,
      };
      const without = estimateAiListPriceCost({
        ...base,
        usage: usage({ inputTokens: reportedTokens(1000), outputTokens: reportedTokens(800) }),
      });
      const with_ = estimateAiListPriceCost({
        ...base,
        usage: usage({
          inputTokens: reportedTokens(1000),
          outputTokens: reportedTokens(800),
          reasoningOutputTokens: reportedTokens(600),
        }),
      });
      expect(without.status).toBe("estimated");
      expect(with_.amountUsd).toBe(without.amountUsd);
    }
  });

  it("degrades a paid request with unmodeled billable work to a lower bound", () => {
    // An unpriceable dimension must never silently complete an estimate. With
    // no cache write in play the arithmetic is exact, but `unmodeledUsage` says
    // the true cost may be higher, so the status says so too.
    const e = estimateAiListPriceCost({
      provider: "anthropic",
      providerModel: "claude-sonnet-5",
      at: AT,
      attempts: 1,
      usage: usage(
        {
          inputTokens: reportedTokens(3000),
          outputTokens: reportedTokens(500),
          providerTotalTokens: AI_USAGE_NOT_APPLICABLE,
        },
        true,
      ),
    });
    expect(e.status).toBe("estimated_lower_bound");
    expect(e.lowerBoundReasons).toContain("unmodeled_usage");
    expect(e.amountUsd).toBe("0.011000000000000");
  });

  it("reports no usage as usage_unavailable for a paid model, never as zero", () => {
    for (const [provider, model] of [
      ["anthropic", "claude-sonnet-5"],
      ["openai", "gpt-5.6-terra"],
    ]) {
      const e = estimateAiListPriceCost({
        provider,
        providerModel: model,
        at: AT,
        attempts: 1,
        usage: AI_USAGE_NOT_RETURNED,
      });
      expect(e.status).toBe("usage_unavailable");
      expect(e.amountUsd).toBeNull();
    }
  });

  it("refuses an incomplete paid report rather than assuming an unreported dimension is zero", () => {
    // OpenAI caches implicitly, so an omitted `cache_write_tokens` is genuinely
    // unknown rather than genuinely none.
    const e = estimateAiListPriceCost({
      provider: "openai",
      providerModel: "gpt-5.6-terra",
      at: AT,
      attempts: 1,
      usage: usage({
        inputTokens: reportedTokens(3000),
        cacheWriteInputTokens: AI_USAGE_UNREPORTED,
        outputTokens: reportedTokens(500),
      }),
    });
    expect(e.status).toBe("usage_incomplete");
    expect(e.amountUsd).toBeNull();
  });
});

describe("the staged replacements — AI-MODEL-CATALOG-REFRESH-001A", () => {
  // The shipped book, not injected records: this describe is about which rates
  // PaperLume will actually apply to the three staged provider models, and that
  // the two models they will eventually replace still price by their own.

  it("selects the Claude Sonnet 5.5 record and prices it exactly", () => {
    const e = estimateAiListPriceCost({
      provider: "anthropic",
      providerModel: "claude-sonnet-5-5",
      at: AT,
      attempts: 1,
      usage: usage({ inputTokens: reportedTokens(3000), outputTokens: reportedTokens(500) }),
    });
    // 3,000 x $2.00/M + 500 x $10.00/M = $0.006 + $0.005
    expect(e).toMatchObject({ status: "estimated", amountUsd: "0.011000000000000" });
    expect(e.prices?.recordId).toBe("anthropic/claude-sonnet-5-5@2026-09-30");
  });

  it("keeps Sonnet 5 and Sonnet 5.5 on their own records despite identical rates", () => {
    // The two Sonnet records publish the same five numbers, so an amount
    // cannot tell them apart — the record id can. A lookup that fell back from
    // one model string to the other would show up here and nowhere else.
    const u = usage({ inputTokens: reportedTokens(3000), outputTokens: reportedTokens(500) });
    const old = estimateAiListPriceCost({
      provider: "anthropic",
      providerModel: "claude-sonnet-5",
      at: AT,
      attempts: 1,
      usage: u,
    });
    const next = estimateAiListPriceCost({
      provider: "anthropic",
      providerModel: "claude-sonnet-5-5",
      at: AT,
      attempts: 1,
      usage: u,
    });
    expect(old.amountUsd).toBe(next.amountUsd);
    expect(old.prices?.recordId).toBe("anthropic/claude-sonnet-5@2026-09-17");
    expect(next.prices?.recordId).toBe("anthropic/claude-sonnet-5-5@2026-09-30");
  });

  it("selects the Claude Opus 5.5 record and prices it exactly", () => {
    const e = estimateAiListPriceCost({
      provider: "anthropic",
      providerModel: "claude-opus-5-5",
      at: AT,
      attempts: 1,
      usage: usage({ inputTokens: reportedTokens(3000), outputTokens: reportedTokens(500) }),
    });
    // 3,000 x $4.00/M + 500 x $20.00/M = $0.012 + $0.010
    expect(e).toMatchObject({ status: "estimated", amountUsd: "0.022000000000000" });
    expect(e.prices?.recordId).toBe("anthropic/claude-opus-5-5@2026-09-30");
  });

  it("prices an Opus 5.5 cache read at the published 0.05x rate, not the usual 0.1x", () => {
    const e = estimateAiListPriceCost({
      provider: "anthropic",
      providerModel: "claude-opus-5-5",
      at: AT,
      attempts: 1,
      usage: usage({
        inputTokens: reportedTokens(3000),
        cachedInputTokens: reportedTokens(1000),
        outputTokens: reportedTokens(500),
      }),
    });
    // 2,000 x $4.00/M + 1,000 x $0.20/M + 500 x $20.00/M
    //   = $0.008 + $0.0002 + $0.010. A 0.1x rate ($0.40) would give $0.0184.
    expect(e).toMatchObject({ status: "estimated", amountUsd: "0.018200000000000" });
  });

  it("refuses to price any positive cache write on either Claude 5.5 model", () => {
    // Two published cache-write rates, one summed usage field — the same
    // ambiguity as Sonnet 5, so the same refusal.
    for (const model of ["claude-sonnet-5-5", "claude-opus-5-5"]) {
      const e = estimateAiListPriceCost({
        provider: "anthropic",
        providerModel: model,
        at: AT,
        attempts: 1,
        usage: usage({
          inputTokens: reportedTokens(3000),
          cacheWriteInputTokens: reportedTokens(1),
          outputTokens: reportedTokens(500),
        }),
      });
      expect(e.status).toBe("unpriced");
      expect(e.amountUsd).toBeNull();
    }
  });

  it("selects the GPT-6.1 Sol record and prices it exactly", () => {
    const e = estimateAiListPriceCost({
      provider: "openai",
      providerModel: "gpt-6.1-sol",
      at: AT,
      attempts: 1,
      usage: usage({ inputTokens: reportedTokens(3000), outputTokens: reportedTokens(500) }),
    });
    // 3,000 x $2.00/M + 500 x $10.00/M = $0.006 + $0.005
    expect(e).toMatchObject({ status: "estimated", amountUsd: "0.011000000000000" });
    expect(e.prices?.recordId).toBe("openai/gpt-6.1-sol@2026-09-30");
  });

  it("prices Sol's cache read and cache write at Sol's own rates", () => {
    const e = estimateAiListPriceCost({
      provider: "openai",
      providerModel: "gpt-6.1-sol",
      at: AT,
      attempts: 1,
      usage: usage({
        inputTokens: reportedTokens(4000),
        cachedInputTokens: reportedTokens(1000),
        cacheWriteInputTokens: reportedTokens(1000),
        outputTokens: reportedTokens(200),
      }),
    });
    // 2,000 x $2.00/M + 1,000 x $0.10/M + 1,000 x $2.50/M + 200 x $10.00/M
    //   = $0.004 + $0.0001 + $0.0025 + $0.002. Terra's rates would give $0.0091.
    expect(e).toMatchObject({ status: "estimated", amountUsd: "0.008600000000000" });
  });

  it("prices a Sol request of exactly the 272K threshold — the boundary is inclusive", () => {
    const e = estimateAiListPriceCost({
      provider: "openai",
      providerModel: "gpt-6.1-sol",
      at: AT,
      attempts: 1,
      usage: usage({ inputTokens: reportedTokens(272_000), outputTokens: reportedTokens(0) }),
    });
    expect(e.status).toBe("estimated");
    expect(e.amountUsd).toBe("0.544000000000000");
  });

  it("leaves a long-context Sol request unpriced rather than using the short-context rates", () => {
    // Above 272K Sol's page applies 2x input AND cache rates and 1.5x output to
    // the whole request. Priced at the short-context record every class would
    // be understated, so the estimate refuses — for uncached input alone and
    // with cached and cache-write subsets present.
    for (const dims of [
      { inputTokens: reportedTokens(272_001), outputTokens: reportedTokens(500) },
      {
        inputTokens: reportedTokens(300_000),
        cachedInputTokens: reportedTokens(100_000),
        cacheWriteInputTokens: reportedTokens(50_000),
        outputTokens: reportedTokens(500),
      },
    ]) {
      const e = estimateAiListPriceCost({
        provider: "openai",
        providerModel: "gpt-6.1-sol",
        at: AT,
        attempts: 1,
        usage: usage(dims),
      });
      expect(e.status).toBe("unpriced");
      expect(e.amountUsd).toBeNull();
      expect(e.prices).toBeNull();
    }
  });

  it("never adds reasoning tokens to output for any staged model", () => {
    for (const [provider, model] of [
      ["anthropic", "claude-sonnet-5-5"],
      ["anthropic", "claude-opus-5-5"],
      ["openai", "gpt-6.1-sol"],
    ]) {
      const base = { provider, providerModel: model, at: AT, attempts: 1 };
      const without = estimateAiListPriceCost({
        ...base,
        usage: usage({ inputTokens: reportedTokens(1000), outputTokens: reportedTokens(800) }),
      });
      const with_ = estimateAiListPriceCost({
        ...base,
        usage: usage({
          inputTokens: reportedTokens(1000),
          outputTokens: reportedTokens(800),
          reasoningOutputTokens: reportedTokens(600),
        }),
      });
      expect(without.status).toBe("estimated");
      expect(with_.amountUsd).toBe(without.amountUsd);
    }
  });

  it("is unpriced for a staged model before its rates were verified", () => {
    const before = new Date("2026-09-29T23:59:59Z");
    for (const [provider, model] of [
      ["anthropic", "claude-sonnet-5-5"],
      ["anthropic", "claude-opus-5-5"],
      ["openai", "gpt-6.1-sol"],
    ]) {
      const e = estimateAiListPriceCost({
        provider,
        providerModel: model,
        at: before,
        attempts: 1,
        usage: usage({ inputTokens: reportedTokens(1000), outputTokens: reportedTokens(100) }),
      });
      expect(e.status).toBe("unpriced");
    }
  });
});

describe("GPT-6.2 Sol — AI-MODEL-CATALOG-REFRESH-002A", () => {
  // The shipped book again: which rates PaperLume will actually apply to the
  // staged model, and where it stops applying them.
  const NOW = new Date("2026-12-17T00:00:00Z");
  const sol62 = (u: AiProviderUsage, overrides: { at?: Date; model?: string } = {}) =>
    estimateAiListPriceCost({
      provider: "openai",
      providerModel: overrides.model ?? "gpt-6.2-sol",
      at: overrides.at ?? NOW,
      attempts: 1,
      usage: u,
    });

  it("prices uncached input and output at its own record", () => {
    const e = sol62(usage({ inputTokens: reportedTokens(3000), outputTokens: reportedTokens(500) }));
    // 3,000 x $2.00/M + 500 x $10.00/M = $0.006 + $0.005
    expect(e).toMatchObject({ status: "estimated", amountUsd: "0.011000000000000" });
    // GPT-6.1 Sol would give the same amount, so the record id is what proves
    // the staged model is not being priced by the model it replaces.
    expect(e.prices?.recordId).toBe("openai/gpt-6.2-sol@2026-12-16");
    expect(
      sol62(usage({ inputTokens: reportedTokens(3000), outputTokens: reportedTokens(500) }), {
        model: "gpt-6.1-sol",
      }).prices?.recordId,
    ).toBe("openai/gpt-6.1-sol@2026-09-30");
  });

  it("prices cache reads and 30-minute cache writes at their own rates", () => {
    const e = sol62(
      usage({
        inputTokens: reportedTokens(4000),
        cachedInputTokens: reportedTokens(1000),
        cacheWriteInputTokens: reportedTokens(1000),
        outputTokens: reportedTokens(200),
      }),
    );
    // 2,000 x $2.00/M + 1,000 x $0.10/M + 1,000 x $2.50/M + 200 x $10.00/M
    expect(e).toMatchObject({ status: "estimated", amountUsd: "0.008600000000000" });
  });

  it("prices a request that used nothing at exactly zero, and a missing report at nothing", () => {
    expect(sol62(usage({}))).toMatchObject({ status: "estimated", amountUsd: "0.000000000000000" });
    expect(sol62(AI_USAGE_NOT_RETURNED)).toMatchObject({ status: "usage_unavailable", amountUsd: null });
  });

  it("refuses an impossible or incomplete report instead of estimating from part of it", () => {
    expect(sol62(AI_USAGE_INVALID)).toMatchObject({ status: "usage_unavailable", amountUsd: null });
    // More cached than total input is impossible, so the report is rejected whole.
    expect(
      finalizeReportedUsage(
        {
          inputTokens: reportedTokens(10),
          cachedInputTokens: reportedTokens(11),
          cacheWriteInputTokens: reportedTokens(0),
          outputTokens: reportedTokens(1),
          reasoningOutputTokens: reportedTokens(0),
          providerTotalTokens: reportedTokens(11),
        },
        false,
      ),
    ).toEqual(AI_USAGE_INVALID);
    expect(
      sol62(usage({ inputTokens: reportedTokens(3000), cacheWriteInputTokens: AI_USAGE_UNREPORTED })),
    ).toMatchObject({ status: "usage_incomplete", amountUsd: null });
  });

  it.each([
    [271_999, "0.543998000000000"],
    [272_000, "0.544000000000000"],
  ])("prices %d input tokens at the short-context rate", (inputTokens, amountUsd) => {
    expect(sol62(usage({ inputTokens: reportedTokens(inputTokens) }))).toMatchObject({
      status: "estimated",
      amountUsd,
    });
  });

  it("gives no estimate one token above the threshold, whatever the request was made of", () => {
    // The published long-context rates ($4.00 / $0.20 / $15.00) apply to the
    // FULL request and this book does not hold them. At 272,001 the short rates
    // would report $0.544002 where the list price is $1.088004, so `unpriced`
    // is the only honest answer — with or without cached tokens and output.
    for (const dims of [
      { inputTokens: reportedTokens(272_001) },
      { inputTokens: reportedTokens(272_001), outputTokens: reportedTokens(8192) },
      {
        inputTokens: reportedTokens(400_000),
        cachedInputTokens: reportedTokens(399_000),
        outputTokens: reportedTokens(500),
      },
    ]) {
      expect(sol62(usage(dims))).toEqual({
        status: "unpriced",
        amountUsd: null,
        prices: null,
        lowerBoundReasons: [],
      });
    }
  });

  it("does not charge reasoning tokens a second time", () => {
    const dims = { inputTokens: reportedTokens(1000), outputTokens: reportedTokens(800) };
    expect(sol62(usage({ ...dims, reasoningOutputTokens: reportedTokens(600) })).amountUsd).toBe(
      sol62(usage(dims)).amountUsd,
    );
  });

  it("prices neither an unknown sibling nor a call from before the rates were read", () => {
    const u = usage({ inputTokens: reportedTokens(1000), outputTokens: reportedTokens(100) });
    expect(sol62(u, { model: "gpt-6.2-astra" }).status).toBe("unpriced");
    expect(sol62(u, { at: new Date("2026-12-15T23:59:59.999Z") }).status).toBe("unpriced");
  });
});

describe("the Claude Sonnet 5.5 cache-read cut — AI-MODEL-CATALOG-REFRESH-002A", () => {
  const BEFORE = "2026-10-06T09:59:59.999Z";
  const UNDATED = "2026-10-07T12:00:00Z";
  const AFTER = "2026-10-08T12:00:00Z";
  const NOW = "2026-12-17T00:00:00Z";
  const claude = (model: string, iso: string, dims: Partial<AiUsageDimensions>) =>
    estimateAiListPriceCost({
      provider: "anthropic",
      providerModel: model,
      at: new Date(iso),
      attempts: 1,
      usage: usage(dims),
    });
  const UNCACHED = { inputTokens: reportedTokens(11_030), outputTokens: reportedTokens(1_000) };
  const CACHED = { ...UNCACHED, cachedInputTokens: reportedTokens(10_000) };

  it("leaves an ordinary uncached estimate exactly what it was, at every instant", () => {
    // 11,030 x $2.00/M + 1,000 x $10.00/M — before, during and after the cut.
    for (const iso of ["2026-09-30T00:00:00Z", BEFORE, UNDATED, AFTER, NOW]) {
      expect(claude("claude-sonnet-5-5", iso, UNCACHED)).toMatchObject({
        status: "estimated",
        amountUsd: "0.032060000000000",
      });
    }
  });

  it("prices cache reads at $0.20 before the cut and $0.10 after it", () => {
    // 1,030 x $2.00/M + 10,000 x the cache rate + 1,000 x $10.00/M
    expect(claude("claude-sonnet-5-5", BEFORE, CACHED)).toMatchObject({
      status: "estimated",
      amountUsd: "0.014060000000000",
      prices: { recordId: "anthropic/claude-sonnet-5-5@2026-09-30", cachedInputUsdPerMTok: "0.20" },
    });
    for (const iso of [AFTER, NOW]) {
      expect(claude("claude-sonnet-5-5", iso, CACHED)).toMatchObject({
        status: "estimated",
        amountUsd: "0.013060000000000",
        prices: { recordId: "anthropic/claude-sonnet-5-5@2026-10-07", cachedInputUsdPerMTok: "0.10" },
      });
    }
  });

  it("refuses to choose between the two cache rates in the undated hours", () => {
    expect(claude("claude-sonnet-5-5", UNDATED, CACHED)).toMatchObject({ status: "unpriced", amountUsd: null });
  });

  it("still refuses any positive cache write, before and after", () => {
    for (const iso of [BEFORE, UNDATED, NOW]) {
      expect(
        claude("claude-sonnet-5-5", iso, { ...UNCACHED, cacheWriteInputTokens: reportedTokens(1) }).status,
      ).toBe("unpriced");
    }
  });

  it("does not move a Claude Opus 5.5 cache-read estimate", () => {
    // 1,030 x $4.00/M + 10,000 x $0.20/M + 1,000 x $20.00/M
    for (const iso of [BEFORE, UNDATED, NOW]) {
      expect(claude("claude-opus-5-5", iso, CACHED)).toMatchObject({
        status: "estimated",
        amountUsd: "0.026120000000000",
      });
    }
  });
});

describe("Claude Sonnet 5.6 and Claude Opus 5.6 — ANTHROPIC-MODEL-UPGRADE-001B", () => {
  // The shipped book: which rates PaperLume will apply to the two staged
  // models, and that the 5.5 models they will replace still price by their own.
  const STAGED_AT = new Date("2026-12-24T00:00:00Z");
  const price = (providerModel: string, u: AiProviderUsage, at = STAGED_AT) =>
    estimateAiListPriceCost({ provider: "anthropic", providerModel, at, attempts: 1, usage: u });
  const PLAIN = usage({ inputTokens: reportedTokens(3000), outputTokens: reportedTokens(500) });

  it.each([
    // 3,000 x $2.00/M + 500 x $10.00/M = $0.006 + $0.005
    ["claude-sonnet-5-6", "0.011000000000000"],
    // 3,000 x $4.00/M + 500 x $20.00/M = $0.012 + $0.010
    ["claude-opus-5-6", "0.022000000000000"],
  ])("selects the %s record and prices it exactly", (model, amount) => {
    const e = price(model, PLAIN);
    expect(e).toMatchObject({ status: "estimated", amountUsd: amount, lowerBoundReasons: [] });
    expect(e.prices).toMatchObject({ recordId: `anthropic/${model}@2026-12-23`, cacheWriteInputUsdPerMTok: null });
  });

  it("keeps each 5.6 model and its 5.5 predecessor on their own records despite identical rates", () => {
    for (const [old, next] of [
      ["claude-sonnet-5-5", "claude-sonnet-5-6"],
      ["claude-opus-5-5", "claude-opus-5-6"],
    ]) {
      const a = price(old, PLAIN);
      const b = price(next, PLAIN);
      expect(a.amountUsd).toBe(b.amountUsd);
      expect(a.prices?.recordId).not.toBe(b.prices?.recordId);
      expect(b.prices?.recordId).toBe(`anthropic/${next}@2026-12-23`);
    }
  });

  it("never adds thinking tokens to output — they are already inside it", () => {
    // 1,000 input, 600 output of which 400 were thinking:
    // 1,000 x $4.00/M + 600 x $20.00/M = $0.004 + $0.012. Adding the 400 again
    // would give $0.020.
    const e = price(
      "claude-opus-5-6",
      usage({
        inputTokens: reportedTokens(1000),
        outputTokens: reportedTokens(600),
        reasoningOutputTokens: reportedTokens(400),
      }),
    );
    expect(e).toMatchObject({ status: "estimated", amountUsd: "0.016000000000000" });
  });

  it.each([
    // 2,000 x $2.00/M + 1,000 x $0.10/M + 500 x $10.00/M
    ["claude-sonnet-5-6", "0.009100000000000"],
    // 2,000 x $4.00/M + 1,000 x $0.20/M + 500 x $20.00/M
    ["claude-opus-5-6", "0.018200000000000"],
  ])("prices a %s cache read at the published 0.05x rate", (model, amount) => {
    const e = price(
      model,
      usage({
        inputTokens: reportedTokens(3000),
        cachedInputTokens: reportedTokens(1000),
        outputTokens: reportedTokens(500),
      }),
    );
    expect(e).toMatchObject({ status: "estimated", amountUsd: amount });
  });

  it("refuses to price any positive cache write on either 5.6 model", () => {
    for (const model of ["claude-sonnet-5-6", "claude-opus-5-6"]) {
      const e = price(
        model,
        usage({ inputTokens: reportedTokens(3000), cacheWriteInputTokens: reportedTokens(1), outputTokens: reportedTokens(500) }),
      );
      expect(e).toMatchObject({ status: "unpriced", amountUsd: null });
    }
  });

  it("is a lower bound, never exact, when the usage carries unmodeled work such as a non-global geography", () => {
    for (const model of ["claude-sonnet-5-6", "claude-opus-5-6"]) {
      const flagged = usage({ inputTokens: reportedTokens(3000), outputTokens: reportedTokens(500) }, true);
      const e = price(model, flagged);
      expect(e.status).toBe("estimated_lower_bound");
      expect(e.lowerBoundReasons).toEqual(["unmodeled_usage"]);
      // The amount is the global-rate figure: what is known, not a guess at 1.1x.
      expect(e.amountUsd).toBe(price(model, PLAIN).amountUsd);
    }
  });

  it("is unpriced before the day the rates were read, and priced from its first instant", () => {
    for (const model of ["claude-sonnet-5-6", "claude-opus-5-6"]) {
      expect(price(model, PLAIN, new Date("2026-12-22T23:59:59.999Z"))).toMatchObject({
        status: "unpriced",
        amountUsd: null,
      });
      expect(price(model, PLAIN, new Date("2026-12-23T00:00:00Z")).status).toBe("estimated");
    }
  });

  it("reports missing usage as unavailable, never as zero", () => {
    const e = estimateAiListPriceCost({
      provider: "anthropic",
      providerModel: "claude-opus-5-6",
      at: STAGED_AT,
      attempts: 1,
      usage: AI_USAGE_NOT_RETURNED,
    });
    expect(e).toMatchObject({ status: "usage_unavailable", amountUsd: null });
  });
});

describe("Gemini Helium and Gemini Hydrogen — GEMINI-MODEL-UPGRADE-001A", () => {
  // After both records' validFrom (2026-12-24T00:00:00Z).
  const AFTER = new Date("2026-12-26T00:00:00Z");
  const gemini4 = (providerModel: string, u: AiProviderUsage, at: Date = AFTER) =>
    estimateAiListPriceCost({ provider: "google", providerModel, at, attempts: 1, usage: u });

  it("prices a Helium Analyze the size of the Flash ones in Production", () => {
    // 520 x $1.50/M + 68 x $7.50/M = $0.00078 + $0.00051
    const e = gemini4(
      "gemini-helium",
      usage({
        inputTokens: reportedTokens(520),
        cachedInputTokens: reportedTokens(0),
        cacheWriteInputTokens: AI_USAGE_NOT_APPLICABLE,
        outputTokens: reportedTokens(68),
        reasoningOutputTokens: reportedTokens(0),
      }),
    );
    expect(e).toMatchObject({ status: "estimated", amountUsd: "0.001290000000000" });
    expect(e.prices?.recordId).toBe("google/gemini-helium@2026-12-24");
  });

  it("prices cached input once, at the cache rate, and thinking as output", () => {
    // uncached 904 x $1.50/M + cached 4,096 x $0.075/M + 1,200 x $7.50/M
    // = $0.001356 + $0.0003072 + $0.009
    const e = gemini4(
      "gemini-4-hydrogen",
      usage({
        inputTokens: reportedTokens(5000),
        cachedInputTokens: reportedTokens(4096),
        cacheWriteInputTokens: AI_USAGE_NOT_APPLICABLE,
        outputTokens: reportedTokens(1200),
        reasoningOutputTokens: reportedTokens(900),
      }),
    );
    expect(e).toMatchObject({ status: "estimated", amountUsd: "0.010663200000000" });
    expect(e.prices?.recordId).toBe("google/gemini-4-hydrogen@2026-12-24");
  });

  it("bounds a request that reaches the Automatic ceiling at a quarter of a dollar", () => {
    // 600 x $1.50/M + 32,768 x $7.50/M = $0.0009 + $0.24576
    const e = gemini4(
      "gemini-helium",
      usage({
        inputTokens: reportedTokens(600),
        cacheWriteInputTokens: AI_USAGE_NOT_APPLICABLE,
        outputTokens: reportedTokens(32768),
      }),
    );
    expect(e).toMatchObject({ status: "estimated", amountUsd: "0.246660000000000" });
  });

  it("marks the estimate a lower bound when Google reports a count PaperLume does not model", () => {
    const e = gemini4(
      "gemini-helium",
      usage({ inputTokens: reportedTokens(520), outputTokens: reportedTokens(68), cacheWriteInputTokens: AI_USAGE_NOT_APPLICABLE }, true),
    );
    expect(e.status).toBe("estimated_lower_bound");
    expect(e.lowerBoundReasons).toEqual(["unmodeled_usage"]);
  });

  it("prices nothing before the day the rates were read", () => {
    const e = gemini4(
      "gemini-helium",
      usage({ inputTokens: reportedTokens(520), outputTokens: reportedTokens(68), cacheWriteInputTokens: AI_USAGE_NOT_APPLICABLE }),
      new Date("2026-12-23T23:59:59Z"),
    );
    expect(e).toMatchObject({ status: "unpriced", amountUsd: null });
  });

  it("never prices the model id Google's pages do not have", () => {
    const e = gemini4(
      "gemini-4-helium",
      usage({ inputTokens: reportedTokens(520), outputTokens: reportedTokens(68), cacheWriteInputTokens: AI_USAGE_NOT_APPLICABLE }),
    );
    expect(e).toMatchObject({ status: "unpriced", amountUsd: null });
  });

  // An outcome Google does not bill as the usage it reports (a blocked prompt;
  // a stop other than STOP, MAX_TOKENS or CONTINUATION). The adapter marks the
  // usage; the estimate must then give no amount at all — never the amount the
  // tokens would have cost, which Google's billing FAQ says was not charged.
  const unbilled = (u: AiProviderUsage): AiProviderUsage => {
    if (u.kind !== "reported") throw new Error("fixture usage must be reported");
    return { ...u, notBilledAsReported: true };
  };
  const blockedPrompt = () =>
    usage({
      inputTokens: reportedTokens(520),
      cachedInputTokens: reportedTokens(0),
      cacheWriteInputTokens: AI_USAGE_NOT_APPLICABLE,
      outputTokens: reportedTokens(0),
      reasoningOutputTokens: reportedTokens(0),
    });

  it.each([["gemini-helium"], ["gemini-4-hydrogen"]])(
    "gives no amount for %s's outcome Google does not bill as reported — and the unflagged control is priced",
    (model) => {
      expect(gemini4(model, unbilled(blockedPrompt()))).toEqual({
        status: "unpriced",
        amountUsd: null,
        prices: null,
        lowerBoundReasons: [],
      });
      // The same tokens, billed as reported: 520 x $1.50/M.
      expect(gemini4(model, blockedPrompt())).toMatchObject({ status: "estimated", amountUsd: "0.000780000000000" });
    },
  );

  it("is unpriced, not a lower bound, when the unbilled outcome also carried unmodeled usage or took two attempts", () => {
    const flagged = unbilled(
      usage({ inputTokens: reportedTokens(520), outputTokens: reportedTokens(68), cacheWriteInputTokens: AI_USAGE_NOT_APPLICABLE }, true),
    );
    expect(gemini4("gemini-helium", flagged)).toMatchObject({ status: "unpriced", amountUsd: null, lowerBoundReasons: [] });
    expect(
      estimateAiListPriceCost({ provider: "google", providerModel: "gemini-helium", at: AFTER, attempts: 2, usage: unbilled(blockedPrompt()) }),
    ).toMatchObject({ status: "unpriced", amountUsd: null, lowerBoundReasons: [] });
  });

  it("decides the usage before the billing: an incomplete report stays usage_incomplete", () => {
    const incomplete = unbilled(
      usage({ inputTokens: reportedTokens(520), outputTokens: AI_USAGE_UNREPORTED, cacheWriteInputTokens: AI_USAGE_NOT_APPLICABLE }),
    );
    expect(gemini4("gemini-helium", incomplete)).toMatchObject({ status: "usage_incomplete", amountUsd: null });
  });

  it("is a rule of the estimate, not of Google: any flagged report has no amount", () => {
    const flagged = unbilled(usage({ inputTokens: reportedTokens(1000), outputTokens: reportedTokens(1000) }));
    expect(estimate(flagged)).toMatchObject({ status: "unpriced", amountUsd: null, prices: null });
    expect(estimate(usage({ inputTokens: reportedTokens(1000), outputTokens: reportedTokens(1000) }))).toMatchObject({
      status: "estimated",
    });
  });
});
