// @vitest-environment node
//
// AI-MULTI-PROVIDER-001D — the shipped list-price book and its lookup.
//
// The book is data, so these tests are its schema: every record obeys the rules
// the module header states, the seeded set is exactly what was verified, and no
// record can make a lookup ambiguous.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  AI_LIST_PRICE_BASIS,
  AI_LIST_PRICE_RECORDS,
  findAiListPriceRecord,
  type AiListPriceRecord,
} from "../aiPriceBook.ts";
import { parseRateNanoUsdPerMTok } from "../aiCostEstimate.ts";

const MIGRATION = readFileSync(
  fileURLToPath(
    new URL("../../../migrations/20260913120000_add_ai_provider_usage_telemetry.sql", import.meta.url),
  ),
  "utf8",
);

// The exact pattern the table's `price_record_shape` CHECK uses.
const PRICE_RECORD_ID_SQL_PATTERN =
  "^[a-z][a-z0-9_-]{0,31}/[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}@[0-9]{4}-[0-9]{2}-[0-9]{2}$";

function rates(r: AiListPriceRecord): Array<string | null> {
  return [r.inputUsdPerMTok, r.cachedInputUsdPerMTok, r.cacheWriteInputUsdPerMTok, r.outputUsdPerMTok];
}

describe("every shipped record", () => {
  it.each(AI_LIST_PRICE_RECORDS.map((r) => [r.id, r] as const))("%s obeys the book's rules", (_id, r) => {
    expect(r.id.startsWith(`${r.provider}/${r.providerModel}@`)).toBe(true);
    expect(r.id).toMatch(new RegExp(PRICE_RECORD_ID_SQL_PATTERN));
    expect(Number.isNaN(Date.parse(r.validFrom))).toBe(false);
    if (r.validUntil !== null) expect(Date.parse(r.validUntil)).toBeGreaterThan(Date.parse(r.validFrom));
    for (const rate of rates(r)) {
      if (rate === null) continue;
      const nano = parseRateNanoUsdPerMTok(rate);
      expect(nano).not.toBeNull();
      // Within the table's rate CHECK, with a wide margin.
      expect(nano! <= 1_000n * 1_000_000_000n).toBe(true);
    }
    expect(r.sourceUrl).toMatch(/^https:\/\//);
    expect(r.verifiedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Object.isFrozen(r)).toBe(true);
  });

  it("has a unique id — an id is never reused", () => {
    const ids = AI_LIST_PRICE_RECORDS.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("never overlaps another record for the same model", () => {
    const byModel = new Map<string, AiListPriceRecord[]>();
    for (const r of AI_LIST_PRICE_RECORDS) {
      const key = `${r.provider}/${r.providerModel}`;
      byModel.set(key, [...(byModel.get(key) ?? []), r]);
    }
    for (const records of byModel.values()) {
      const sorted = [...records].sort((a, b) => Date.parse(a.validFrom) - Date.parse(b.validFrom));
      for (let i = 1; i < sorted.length; i++) {
        const previousEnd = sorted[i - 1].validUntil;
        expect(previousEnd).not.toBeNull();
        expect(Date.parse(previousEnd!)).toBeLessThanOrEqual(Date.parse(sorted[i].validFrom));
      }
    }
  });

  it("matches the id shape the database enforces", () => {
    expect(MIGRATION).toContain(`'${PRICE_RECORD_ID_SQL_PATTERN}'`);
  });

  it("states one basis for every rate", () => {
    expect(AI_LIST_PRICE_BASIS).toBe("provider_standard_paid_tier_list_price");
  });
});

describe("the seeded set is exactly what was verified", () => {
  it("prices the four Gemini models, the retired paid models, the live ones and the staged Claude 5.6 pair", () => {
    expect(AI_LIST_PRICE_RECORDS.map((r) => r.id)).toEqual([
      "google/gemini-3.5-flash@2026-09-13",
      "google/gemini-3.6-flash@2026-09-13",
      "google/gemini-3.6-flash@2027-01-01",
      "google/gemini-3.7-flash@2026-09-13",
      "google/gemini-3.7-flash@2027-01-01",
      "google/gemini-3.8-flash@2026-09-13",
      "google/gemini-3.8-flash@2027-01-01",
      "anthropic/claude-sonnet-5@2026-09-17",
      "openai/gpt-5.6-terra@2026-09-17",
      // AI-MODEL-CATALOG-REFRESH-001A — appended, not substituted. The two
      // records above outlived their models' retirement: history is never
      // removed from the book.
      "anthropic/claude-sonnet-5-5@2026-09-30",
      "anthropic/claude-opus-5-5@2026-09-30",
      "openai/gpt-6.1-sol@2026-09-30",
      // AI-MODEL-CATALOG-REFRESH-002A — the Sonnet 5.5 cache-read cut, and the
      // staged replacement for GPT-6.1 Sol, whose own record stays.
      "anthropic/claude-sonnet-5-5@2026-10-06",
      "anthropic/claude-sonnet-5-5@2026-10-07",
      "openai/gpt-6.2-sol@2026-12-16",
      // ANTHROPIC-MODEL-UPGRADE-001B — the staged replacements for both 5.5
      // models, whose records stay.
      "anthropic/claude-sonnet-5-6@2026-12-23",
      "anthropic/claude-opus-5-6@2026-12-23",
      // GEMINI-MODEL-UPGRADE-001A — the staged replacements for the four Flash
      // models, whose records stay.
      "google/gemini-helium@2026-12-24",
      "google/gemini-4-hydrogen@2026-12-24",
    ]);
  });

  it("prices exactly one record per paid model whose rates never changed — no duplicate and no second tier", () => {
    // The uniqueness and non-overlap suites above run over the whole book, so
    // this is the narrower claim they cannot make: each of these models got ONE
    // record, so a lookup at any instant is never a choice between two rates.
    // Claude Sonnet 5.5 is the one paid model whose published price has moved;
    // its three consecutive records have their own describe below.
    for (const [provider, model, verifiedOn] of [
      ["anthropic", "claude-sonnet-5", "2026-09-17"],
      ["openai", "gpt-5.6-terra", "2026-09-17"],
      ["anthropic", "claude-opus-5-5", "2026-09-30"],
      ["openai", "gpt-6.1-sol", "2026-09-30"],
      ["openai", "gpt-6.2-sol", "2026-12-16"],
      ["anthropic", "claude-sonnet-5-6", "2026-12-23"],
      ["anthropic", "claude-opus-5-6", "2026-12-23"],
      ["google", "gemini-helium", "2026-12-24"],
      ["google", "gemini-4-hydrogen", "2026-12-24"],
    ]) {
      const matches = AI_LIST_PRICE_RECORDS.filter(
        (r) => r.provider === provider && r.providerModel === model,
      );
      expect(matches).toHaveLength(1);
      expect(matches[0].validUntil).toBeNull();
      expect(matches[0].verifiedOn).toBe(verifiedOn);
      expect(matches[0].validFrom).toBe(`${verifiedOn}T00:00:00Z`);
    }
  });

  it("still resolves both current paid models after the replacements were added", () => {
    // Staging must not strand a model users can still select: a later instant
    // than every new record's validFrom still finds each old record, unchanged.
    const at = new Date("2026-10-15T00:00:00Z");
    expect(findAiListPriceRecord("anthropic", "claude-sonnet-5", at)?.id).toBe(
      "anthropic/claude-sonnet-5@2026-09-17",
    );
    expect(findAiListPriceRecord("openai", "gpt-5.6-terra", at)?.id).toBe(
      "openai/gpt-5.6-terra@2026-09-17",
    );
  });

  it("carries Google's published Gemini Helium and Gemini Hydrogen rates, read 2026-12-24", () => {
    for (const model of ["gemini-helium", "gemini-4-hydrogen"]) {
      const records = AI_LIST_PRICE_RECORDS.filter((r) => r.provider === "google" && r.providerModel === model);
      // One flat rate: no prompt-size tier and no dated change on Google's page.
      expect(records).toHaveLength(1);
      expect(records[0]).toEqual({
        id: `google/${model}@2026-12-24`,
        provider: "google",
        providerModel: model,
        validFrom: "2026-12-24T00:00:00Z",
        validUntil: null,
        inputUsdPerMTok: "1.50",
        cachedInputUsdPerMTok: "0.075",
        cacheWriteInputUsdPerMTok: null,
        outputUsdPerMTok: "7.50",
        maxInputTokens: null,
        sourceUrl: "https://ai.google.dev/gemini-api/docs/pricing",
        verifiedOn: "2026-12-24",
      });
      expect(Object.isFrozen(records[0])).toBe(true);
      // Never before the day it was read, and still in force after the
      // 2027-01-01 Flash change and the 2027-01-12 cache-write change.
      expect(findAiListPriceRecord("google", model, new Date("2026-12-23T23:59:59.999Z"))).toBeNull();
      for (const iso of ["2026-12-24T00:00:00Z", "2027-01-02T00:00:00Z", "2027-02-01T00:00:00Z"]) {
        expect(findAiListPriceRecord("google", model, new Date(iso))?.id).toBe(`google/${model}@2026-12-24`);
      }
    }
    // `gemini-4-helium` is in none of Google's pages and is not priced.
    expect(AI_LIST_PRICE_RECORDS.some((r) => r.providerModel === "gemini-4-helium")).toBe(false);
  });

  it("keeps every Flash record in force: retiring a model does not edit its price history", () => {
    const at = new Date("2027-02-01T00:00:00Z");
    for (const model of ["gemini-3.5-flash", "gemini-3.6-flash", "gemini-3.7-flash", "gemini-3.8-flash"]) {
      expect(findAiListPriceRecord("google", model, at)).not.toBeNull();
    }
  });

  it("carries Google's published rates, read 2026-09-13", () => {
    const at = (model: string, iso: string) => findAiListPriceRecord("google", model, new Date(iso));
    expect(at("gemini-3.5-flash", "2026-10-01T00:00:00Z")).toMatchObject({
      inputUsdPerMTok: "1.50",
      cachedInputUsdPerMTok: "0.15",
      outputUsdPerMTok: "9.00",
    });
    for (const model of ["gemini-3.6-flash", "gemini-3.7-flash", "gemini-3.8-flash"]) {
      expect(at(model, "2026-10-01T00:00:00Z")).toMatchObject({
        inputUsdPerMTok: "0.75",
        cachedInputUsdPerMTok: "0.075",
        outputUsdPerMTok: "3.75",
      });
      expect(at(model, "2027-02-01T00:00:00Z")).toMatchObject({
        inputUsdPerMTok: "1.50",
        cachedInputUsdPerMTok: "0.15",
        outputUsdPerMTok: "7.50",
      });
    }
    // Scoped to the Google records: the book now holds paid-provider records
    // read from other pages on another day. The claim itself is unweakened —
    // every Google record still has to carry Google's page and Google's date.
    // GEMINI-MODEL-UPGRADE-001A added two Google records read on another day;
    // the seven Flash records are still exactly the 2026-09-13 reading.
    const googleRecords = AI_LIST_PRICE_RECORDS.filter((r) => r.provider === "google");
    expect(googleRecords).toHaveLength(9);
    const flashRecords = googleRecords.filter((r) => r.providerModel.includes("flash"));
    expect(flashRecords).toHaveLength(7);
    for (const r of flashRecords) {
      expect(r.verifiedOn).toBe("2026-09-13");
    }
    for (const r of googleRecords) {
      expect(r.sourceUrl).toBe("https://ai.google.dev/gemini-api/docs/pricing");
      // Google's usage has no cache-write dimension; there is no rate to hold.
      expect(r.cacheWriteInputUsdPerMTok).toBeNull();
      // No prompt-size tier is published for these models.
      expect(r.maxInputTokens).toBeNull();
    }
  });

  it("carries Anthropic's published Claude Sonnet 5 rates, read 2026-09-17", () => {
    const record = findAiListPriceRecord(
      "anthropic",
      "claude-sonnet-5",
      new Date("2026-10-01T00:00:00Z"),
    );
    expect(record).toMatchObject({
      id: "anthropic/claude-sonnet-5@2026-09-17",
      inputUsdPerMTok: "2.00",
      // Cache hits and refreshes: one rate whatever the write's TTL was.
      cachedInputUsdPerMTok: "0.20",
      outputUsdPerMTok: "10.00",
      sourceUrl: "https://platform.claude.com/docs/en/about-claude/pricing",
    });
    // THE decision this record turns on. Anthropic publishes $2.50 for a
    // 5-minute cache write and $4.00 for a 1-hour one; the adapter maps the
    // FLAT `cache_creation_input_tokens` sum into one dimension, and the
    // per-bucket breakdown that would split them is only conditionally present.
    // One field cannot hold two rates honestly, so it holds neither.
    expect(record!.cacheWriteInputUsdPerMTok).toBeNull();
    // Anthropic prices the full 1M context window at standard rates.
    expect(record!.maxInputTokens).toBeNull();
  });

  it("carries OpenAI's published GPT-5.6 Terra rates, read 2026-09-17", () => {
    const record = findAiListPriceRecord(
      "openai",
      "gpt-5.6-terra",
      new Date("2026-10-01T00:00:00Z"),
    );
    expect(record).toMatchObject({
      id: "openai/gpt-5.6-terra@2026-09-17",
      inputUsdPerMTok: "2.00",
      cachedInputUsdPerMTok: "0.20",
      // OpenAI publishes ONE cache-write rate — 1.25x uncached input — and the
      // Responses API reports the dimension in its own field, so unlike
      // Anthropic this one can be priced truthfully.
      cacheWriteInputUsdPerMTok: "2.50",
      outputUsdPerMTok: "12.00",
      sourceUrl: "https://developers.openai.com/api/docs/models/gpt-5.6-terra",
    });
    // The documented long-context threshold: above 272K input tokens OpenAI
    // applies 2x input AND 1.5x output to the whole request, which this
    // four-rate shape cannot express.
    expect(record!.maxInputTokens).toBe(272_000);
  });

  it("gives the two paid models different rates — neither was copied from the other", () => {
    // They happen to share an input and a cached-input rate, which is exactly
    // the coincidence that would hide a copy-paste. Output and cache-write are
    // where they differ, so those are what this pins.
    const sonnet = findAiListPriceRecord(
      "anthropic",
      "claude-sonnet-5",
      new Date("2026-10-01T00:00:00Z"),
    )!;
    const terra = findAiListPriceRecord(
      "openai",
      "gpt-5.6-terra",
      new Date("2026-10-01T00:00:00Z"),
    )!;
    expect(sonnet.outputUsdPerMTok).not.toBe(terra.outputUsdPerMTok);
    expect(sonnet.cacheWriteInputUsdPerMTok).not.toBe(terra.cacheWriteInputUsdPerMTok);
    expect(sonnet.maxInputTokens).not.toBe(terra.maxInputTokens);
    expect(sonnet.sourceUrl).not.toBe(terra.sourceUrl);
  });

  it("is unpriced for either paid model before its rates were verified", () => {
    // A record never predates the day somebody read the page it cites.
    const before = new Date("2026-09-16T23:59:59Z");
    expect(findAiListPriceRecord("anthropic", "claude-sonnet-5", before)).toBeNull();
    expect(findAiListPriceRecord("openai", "gpt-5.6-terra", before)).toBeNull();
  });

  it("carries Anthropic's published Claude Sonnet 5.5 rates, read 2026-09-30", () => {
    const record = findAiListPriceRecord(
      "anthropic",
      "claude-sonnet-5-5",
      new Date("2026-10-01T00:00:00Z"),
    );
    expect(record).toMatchObject({
      id: "anthropic/claude-sonnet-5-5@2026-09-30",
      inputUsdPerMTok: "2.00",
      cachedInputUsdPerMTok: "0.20",
      outputUsdPerMTok: "10.00",
      sourceUrl: "https://platform.claude.com/docs/en/about-claude/pricing",
      verifiedOn: "2026-09-30",
    });
    // Anthropic still publishes two cache-write rates ($2.50 for 5 minutes, $4
    // for 1 hour) against one summed usage field, so the record holds neither.
    expect(record!.cacheWriteInputUsdPerMTok).toBeNull();
    expect(record!.maxInputTokens).toBeNull();
  });

  it("carries Anthropic's published Claude Opus 5.5 rates, read 2026-09-30", () => {
    const record = findAiListPriceRecord(
      "anthropic",
      "claude-opus-5-5",
      new Date("2026-10-01T00:00:00Z"),
    );
    expect(record).toMatchObject({
      id: "anthropic/claude-opus-5-5@2026-09-30",
      inputUsdPerMTok: "4.00",
      // 0.05x base input, per Anthropic's Opus 5.5 footnote — not the usual 0.1x.
      cachedInputUsdPerMTok: "0.20",
      outputUsdPerMTok: "20.00",
      sourceUrl: "https://platform.claude.com/docs/en/about-claude/pricing",
      verifiedOn: "2026-09-30",
    });
    // $5 (5m) and $8 (1h) cache writes: two rates, one field — neither held.
    expect(record!.cacheWriteInputUsdPerMTok).toBeNull();
    expect(record!.maxInputTokens).toBeNull();
  });

  it("carries OpenAI's published GPT-6.1 Sol rates, read 2026-09-30", () => {
    const record = findAiListPriceRecord("openai", "gpt-6.1-sol", new Date("2026-10-01T00:00:00Z"));
    expect(record).toMatchObject({
      id: "openai/gpt-6.1-sol@2026-09-30",
      inputUsdPerMTok: "2.00",
      cachedInputUsdPerMTok: "0.10",
      cacheWriteInputUsdPerMTok: "2.50",
      outputUsdPerMTok: "10.00",
      sourceUrl: "https://developers.openai.com/api/docs/models/gpt-6.1-sol",
      verifiedOn: "2026-09-30",
    });
    // The same published 272K standard-tier boundary as Terra: above it the
    // whole request moves to 2x input and cache rates and 1.5x output.
    expect(record!.maxInputTokens).toBe(272_000);
  });

  it("gives each replacement its own rates — none was copied from the model it replaces", () => {
    const at = new Date("2026-10-01T00:00:00Z");
    const terra = findAiListPriceRecord("openai", "gpt-5.6-terra", at)!;
    const sol = findAiListPriceRecord("openai", "gpt-6.1-sol", at)!;
    // Terra and Sol share input and cache-write rates; cached input and output
    // are where OpenAI's pages differ, so those are what this pins.
    expect(sol.cachedInputUsdPerMTok).not.toBe(terra.cachedInputUsdPerMTok);
    expect(sol.outputUsdPerMTok).not.toBe(terra.outputUsdPerMTok);
    expect(sol.sourceUrl).not.toBe(terra.sourceUrl);

    const sonnet5 = findAiListPriceRecord("anthropic", "claude-sonnet-5", at)!;
    const sonnet55 = findAiListPriceRecord("anthropic", "claude-sonnet-5-5", at)!;
    const opus55 = findAiListPriceRecord("anthropic", "claude-opus-5-5", at)!;
    // Sonnet 5.5 publishes the same numbers as Sonnet 5, so the two records
    // differ in identity and provenance rather than in rates.
    expect(sonnet55.id).not.toBe(sonnet5.id);
    expect(sonnet55.verifiedOn).not.toBe(sonnet5.verifiedOn);
    expect(opus55.inputUsdPerMTok).not.toBe(sonnet55.inputUsdPerMTok);
    expect(opus55.outputUsdPerMTok).not.toBe(sonnet55.outputUsdPerMTok);
  });

  it("is unpriced for each staged replacement before its rates were verified", () => {
    const before = new Date("2026-09-29T23:59:59Z");
    expect(findAiListPriceRecord("anthropic", "claude-sonnet-5-5", before)).toBeNull();
    expect(findAiListPriceRecord("anthropic", "claude-opus-5-5", before)).toBeNull();
    expect(findAiListPriceRecord("openai", "gpt-6.1-sol", before)).toBeNull();
  });

  it("prices no paid model PaperLume did not stage", () => {
    // The catalog is the allowlist, and the book must not quietly imply a
    // wider one: a sibling model of either provider has no record here.
    const at = new Date("2026-10-01T00:00:00Z");
    expect(findAiListPriceRecord("anthropic", "claude-opus-5", at)).toBeNull();
    expect(findAiListPriceRecord("anthropic", "claude-sonnet-4-6", at)).toBeNull();
    expect(findAiListPriceRecord("openai", "gpt-5.6", at)).toBeNull();
    expect(findAiListPriceRecord("openai", "gpt-5.6-terra-mini", at)).toBeNull();
    // Near-misses of the three staged strings: exact matching means none of
    // these borrows a staged model's rates.
    for (const [provider, model] of [
      ["anthropic", "claude-sonnet-5.5"],
      ["anthropic", "claude-sonnet-5-5-latest"],
      ["anthropic", "claude-opus-5-5-fast"],
      ["anthropic", "Claude-Opus-5-5"],
      ["openai", "gpt-6.1"],
      ["openai", "gpt-6.1-sol-mini"],
      ["openai", "gpt-6-sol"],
      ["anthropic", "gpt-6.1-sol"],
      ["openai", "claude-opus-5-5"],
    ]) {
      expect(findAiListPriceRecord(provider, model, at)).toBeNull();
    }
  });

  it("carries OpenAI's published GPT-6.2 Sol rates, read 2026-12-16", () => {
    const record = findAiListPriceRecord("openai", "gpt-6.2-sol", new Date("2026-12-17T00:00:00Z"));
    // The whole record: GPT-6.2 Sol publishes GPT-6.1 Sol's short-context
    // numbers, so only identity and provenance tell the two apart.
    expect(record).toEqual({
      id: "openai/gpt-6.2-sol@2026-12-16",
      provider: "openai",
      providerModel: "gpt-6.2-sol",
      validFrom: "2026-12-16T00:00:00Z",
      validUntil: null,
      inputUsdPerMTok: "2.00",
      cachedInputUsdPerMTok: "0.10",
      // The 30-minute rate. The 12-hour one ($5.00) has to be asked for, and the
      // adapter suite pins a body that never asks.
      cacheWriteInputUsdPerMTok: "2.50",
      outputUsdPerMTok: "10.00",
      // Above it the page bills the full request at $4.00 / $0.20 / $15.00.
      maxInputTokens: 272_000,
      sourceUrl: "https://developers.openai.com/api/docs/models/gpt-6.2-sol",
      verifiedOn: "2026-12-16",
    });
  });

  it("keeps GPT-6.1 Sol's record beside its staged replacement's, each answering only for itself", () => {
    const at = new Date("2026-12-17T00:00:00Z");
    expect(findAiListPriceRecord("openai", "gpt-6.1-sol", at)?.id).toBe("openai/gpt-6.1-sol@2026-09-30");
    expect(findAiListPriceRecord("openai", "gpt-6.2-sol", at)?.id).toBe("openai/gpt-6.2-sol@2026-12-16");
    // Nothing is claimed about GPT-6.2 Sol before its page was read.
    expect(findAiListPriceRecord("openai", "gpt-6.2-sol", new Date("2026-12-15T23:59:59.999Z"))).toBeNull();
    // Near-misses of the staged string, and its sibling, borrow nothing.
    for (const [provider, model] of [
      ["openai", "gpt-6.2"],
      ["openai", "gpt-6.2-astra"],
      ["openai", "gpt-6.2-sol-mini"],
      ["openai", "GPT-6.2-Sol"],
      ["openai", "gpt-6.2-sol "],
      ["openai", "openai/gpt-6.2-sol"],
      ["anthropic", "gpt-6.2-sol"],
    ]) {
      expect(findAiListPriceRecord(provider, model, at)).toBeNull();
    }
  });

  it("never records a free tier as a zero price", () => {
    for (const r of AI_LIST_PRICE_RECORDS) {
      expect(parseRateNanoUsdPerMTok(r.inputUsdPerMTok)).toBeGreaterThan(0n);
      expect(parseRateNanoUsdPerMTok(r.outputUsdPerMTok)).toBeGreaterThan(0n);
    }
  });

  it("leaves the undated 2026→2027 switch unpriced rather than guessing a timezone", () => {
    for (const model of ["gemini-3.6-flash", "gemini-3.7-flash", "gemini-3.8-flash"]) {
      const records = AI_LIST_PRICE_RECORDS.filter((r) => r.providerModel === model);
      expect(records.map((r) => [r.validFrom, r.validUntil])).toEqual([
        ["2026-09-13T00:00:00Z", "2026-12-31T10:00:00Z"],
        ["2027-01-01T12:00:00Z", null],
      ]);
    }
  });
});

describe("the 2026-10-07 Claude Sonnet 5.5 cache-read cut — AI-MODEL-CATALOG-REFRESH-002A", () => {
  const at = (iso: string) => findAiListPriceRecord("anthropic", "claude-sonnet-5-5", new Date(iso));

  it("keeps the superseded record exactly as it was published, closed and not edited", () => {
    // Written out in full: telemetry already stores this id and these rates, so
    // an edit to any of them would make the book disagree with its own history.
    expect(at("2026-10-01T00:00:00Z")).toEqual({
      id: "anthropic/claude-sonnet-5-5@2026-09-30",
      provider: "anthropic",
      providerModel: "claude-sonnet-5-5",
      validFrom: "2026-09-30T00:00:00Z",
      validUntil: "2026-10-06T10:00:00Z",
      inputUsdPerMTok: "2.00",
      cachedInputUsdPerMTok: "0.20",
      cacheWriteInputUsdPerMTok: null,
      outputUsdPerMTok: "10.00",
      maxInputTokens: null,
      sourceUrl: "https://platform.claude.com/docs/en/about-claude/pricing",
      verifiedOn: "2026-09-30",
    });
  });

  it("prices cache reads at $0.10 afterwards, and changes nothing else", () => {
    const before = at("2026-10-01T00:00:00Z")!;
    const after = at("2026-12-17T00:00:00Z")!;
    expect(after).toEqual({
      ...before,
      id: "anthropic/claude-sonnet-5-5@2026-10-07",
      validFrom: "2026-10-08T12:00:00Z",
      validUntil: null,
      cachedInputUsdPerMTok: "0.10",
      verifiedOn: "2026-12-16",
    });
  });

  it("knows every rate but the cache read during the hours Anthropic did not date", () => {
    const before = at("2026-10-01T00:00:00Z")!;
    expect(at("2026-10-07T12:00:00Z")).toEqual({
      ...before,
      id: "anthropic/claude-sonnet-5-5@2026-10-06",
      validFrom: "2026-10-06T10:00:00Z",
      validUntil: "2026-10-08T12:00:00Z",
      cachedInputUsdPerMTok: null,
      verifiedOn: "2026-12-16",
    });
  });

  it("switches at the first instant it can be October 7 anywhere and the first it no longer is", () => {
    // UTC+14 reaches October 7 at 2026-10-06T10:00Z; UTC−12 leaves it at
    // 2026-10-08T12:00Z. Each edge is checked to the millisecond, both sides.
    expect(at("2026-10-06T09:59:59.999Z")?.id).toBe("anthropic/claude-sonnet-5-5@2026-09-30");
    expect(at("2026-10-06T10:00:00Z")?.id).toBe("anthropic/claude-sonnet-5-5@2026-10-06");
    expect(at("2026-10-08T11:59:59.999Z")?.id).toBe("anthropic/claude-sonnet-5-5@2026-10-06");
    expect(at("2026-10-08T12:00:00Z")?.id).toBe("anthropic/claude-sonnet-5-5@2026-10-07");
  });

  it("leaves no instant since verification without exactly one record", () => {
    const records = AI_LIST_PRICE_RECORDS.filter((r) => r.providerModel === "claude-sonnet-5-5");
    expect(records.map((r) => [r.validFrom, r.validUntil])).toEqual([
      ["2026-09-30T00:00:00Z", "2026-10-06T10:00:00Z"],
      ["2026-10-06T10:00:00Z", "2026-10-08T12:00:00Z"],
      ["2026-10-08T12:00:00Z", null],
    ]);
  });

  it("does not touch Claude Opus 5.5, whose cache-read rate is still $0.20", () => {
    for (const iso of ["2026-10-01T00:00:00Z", "2026-10-07T12:00:00Z", "2026-12-17T00:00:00Z"]) {
      expect(findAiListPriceRecord("anthropic", "claude-opus-5-5", new Date(iso))).toMatchObject({
        id: "anthropic/claude-opus-5-5@2026-09-30",
        cachedInputUsdPerMTok: "0.20",
        validUntil: null,
      });
    }
  });
});

describe("Claude Sonnet 5.6 and Claude Opus 5.6 — ANTHROPIC-MODEL-UPGRADE-001B", () => {
  const PRICING = "https://platform.claude.com/docs/en/about-claude/pricing";

  it.each([
    ["claude-sonnet-5-6", "2.00", "0.10", "10.00"],
    ["claude-opus-5-6", "4.00", "0.20", "20.00"],
  ])("carries Anthropic's published %s rates, read 2026-12-23, as the whole record", (model, input, cached, output) => {
    expect(findAiListPriceRecord("anthropic", model, new Date("2026-12-24T00:00:00Z"))).toEqual({
      id: `anthropic/${model}@2026-12-23`,
      provider: "anthropic",
      providerModel: model,
      validFrom: "2026-12-23T00:00:00Z",
      validUntil: null,
      inputUsdPerMTok: input,
      // 0.05x base input, per the table's footnote for both 5.6 models.
      cachedInputUsdPerMTok: cached,
      // Two published cache-write rates (5 minutes and 1 hour), one summed usage
      // field: the record holds neither, so a positive cache write is unpriced.
      cacheWriteInputUsdPerMTok: null,
      outputUsdPerMTok: output,
      // The full 1M context window is priced at standard rates.
      maxInputTokens: null,
      sourceUrl: PRICING,
      verifiedOn: "2026-12-23",
    });
  });

  it("claims nothing before the day the page was read, and starts exactly at that day", () => {
    for (const model of ["claude-sonnet-5-6", "claude-opus-5-6"]) {
      expect(findAiListPriceRecord("anthropic", model, new Date("2026-12-22T23:59:59.999Z"))).toBeNull();
      expect(findAiListPriceRecord("anthropic", model, new Date("2026-12-23T00:00:00Z"))?.id).toBe(
        `anthropic/${model}@2026-12-23`,
      );
      // Open-ended: a later instant still finds the same record.
      expect(findAiListPriceRecord("anthropic", model, new Date("2027-12-31T23:59:59Z"))?.id).toBe(
        `anthropic/${model}@2026-12-23`,
      );
    }
  });

  it("leaves every 5.5 record exactly as it was, and each model answers only for itself", () => {
    const at = new Date("2026-12-24T00:00:00Z");
    // The live 5.5 models keep their own open records while the 5.6 pair is staged.
    expect(findAiListPriceRecord("anthropic", "claude-sonnet-5-5", at)).toMatchObject({
      id: "anthropic/claude-sonnet-5-5@2026-10-07",
      validFrom: "2026-10-08T12:00:00Z",
      validUntil: null,
      cachedInputUsdPerMTok: "0.10",
      verifiedOn: "2026-12-16",
    });
    expect(findAiListPriceRecord("anthropic", "claude-opus-5-5", at)).toEqual({
      id: "anthropic/claude-opus-5-5@2026-09-30",
      provider: "anthropic",
      providerModel: "claude-opus-5-5",
      validFrom: "2026-09-30T00:00:00Z",
      validUntil: null,
      inputUsdPerMTok: "4.00",
      cachedInputUsdPerMTok: "0.20",
      cacheWriteInputUsdPerMTok: null,
      outputUsdPerMTok: "20.00",
      maxInputTokens: null,
      sourceUrl: PRICING,
      verifiedOn: "2026-09-30",
    });
    expect(
      AI_LIST_PRICE_RECORDS.filter((r) => r.providerModel.endsWith("-5-5")).map((r) => [r.id, r.validUntil]),
    ).toEqual([
      ["anthropic/claude-sonnet-5-5@2026-09-30", "2026-10-06T10:00:00Z"],
      ["anthropic/claude-opus-5-5@2026-09-30", null],
      ["anthropic/claude-sonnet-5-5@2026-10-06", "2026-10-08T12:00:00Z"],
      ["anthropic/claude-sonnet-5-5@2026-10-07", null],
    ]);
  });

  it("borrows nothing for a near-miss of either staged string", () => {
    const at = new Date("2026-12-24T00:00:00Z");
    for (const [provider, model] of [
      ["anthropic", "claude-sonnet-5.6"],
      ["anthropic", "claude-sonnet-5-6-latest"],
      ["anthropic", "claude-opus-5-6-fast"],
      ["anthropic", "Claude-Opus-5-6"],
      ["anthropic", "claude-opus-5-6 "],
      ["anthropic", "anthropic/claude-opus-5-6"],
      ["anthropic", "claude-haiku-5-6"],
      ["openai", "claude-sonnet-5-6"],
      ["google", "claude-opus-5-6"],
    ]) {
      expect(findAiListPriceRecord(provider, model, at)).toBeNull();
    }
  });
});

describe("findAiListPriceRecord", () => {
  it("matches the exact provider and model only — no alias, prefix or case folding", () => {
    const at = new Date("2026-10-01T00:00:00Z");
    expect(findAiListPriceRecord("google", "gemini-3.5-flash", at)?.id).toBe("google/gemini-3.5-flash@2026-09-13");
    for (const model of ["gemini-flash-latest", "gemini-3.5", "Gemini-3.5-Flash", "gemini-3.5-flash ", "models/gemini-3.5-flash"]) {
      expect(findAiListPriceRecord("google", model, at)).toBeNull();
    }
    expect(findAiListPriceRecord("anthropic", "gemini-3.5-flash", at)).toBeNull();
  });

  it("treats validFrom as inclusive and validUntil as exclusive", () => {
    expect(findAiListPriceRecord("google", "gemini-3.6-flash", new Date("2026-09-13T00:00:00Z"))?.id).toBe(
      "google/gemini-3.6-flash@2026-09-13",
    );
    expect(findAiListPriceRecord("google", "gemini-3.6-flash", new Date("2026-12-31T09:59:59.999Z"))?.id).toBe(
      "google/gemini-3.6-flash@2026-09-13",
    );
    expect(findAiListPriceRecord("google", "gemini-3.6-flash", new Date("2026-12-31T10:00:00Z"))).toBeNull();
    expect(findAiListPriceRecord("google", "gemini-3.6-flash", new Date("2027-01-01T12:00:00Z"))?.id).toBe(
      "google/gemini-3.6-flash@2027-01-01",
    );
  });

  it("returns nothing before verification and for an invalid instant", () => {
    expect(findAiListPriceRecord("google", "gemini-3.5-flash", new Date("2026-09-12T23:59:59Z"))).toBeNull();
    expect(findAiListPriceRecord("google", "gemini-3.5-flash", new Date(Number.NaN))).toBeNull();
  });
});

describe("the price book decides nothing", () => {
  it("is imported by the cost estimate and by no routing, selection or credential module", () => {
    const dir = fileURLToPath(new URL("../", import.meta.url));
    for (const file of [
      "aiModelSelection.ts",
      "aiProviderRegistry.ts",
      "aiProviderCredentials.ts",
      "aiReasoningPolicy.ts",
      "googleAiProvider.ts",
      "anthropicAiProvider.ts",
      "openAiProvider.ts",
    ]) {
      expect(readFileSync(`${dir}${file}`, "utf8")).not.toContain("aiPriceBook");
    }
  });
});
