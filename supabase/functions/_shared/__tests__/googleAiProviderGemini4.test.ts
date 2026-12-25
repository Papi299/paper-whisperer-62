// @vitest-environment node
//
// Node, not jsdom: the adapter runs in Deno and uses the platform web APIs Deno
// provides (`Request`, `Response`, `AbortSignal.timeout` through the transport).
//
// GEMINI-MODEL-UPGRADE-001A — the Gemini 4 wire protocol, for Gemini Helium
// (`gemini-helium`) and Gemini Hydrogen (`gemini-4-hydrogen`).
//
// `googleAiProvider.test.ts` pins the protocol every OTHER Gemini model keeps.
// This suite pins what the two new models get instead, each claim against what
// Google's own pages said on 2026-12-24:
//
//   * the request: the legacy body plus exactly `generationConfig.maxOutputTokens`
//     and a top-level `cacheControl: { mode: "OFF" }` — still no schema, no
//     sampling parameter, no `thinkingBudget`;
//   * the levels: Helium may be sent `minimal` … `xhigh`, Hydrogen `low` …
//     `xhigh` and never `minimal`;
//   * the answer: read only from a candidate whose `finishReason` is `STOP`,
//     as every non-thought text part of it joined in order;
//   * the failures: a truncated, stopped or blocked generation is
//     `incomplete_response`, logged with a bounded reason and never retried —
//     and a block reason wins over any candidate that came with it;
//   * the usage: a count this reader does not know marks the report as
//     carrying unmodeled usage, so the estimate cannot claim to be exact;
//   * the billing: an outcome Google does not bill as the usage it reports (a
//     blocked prompt, a stop other than STOP, MAX_TOKENS or CONTINUATION) is
//     marked, so no list-price amount is computed from its tokens.
//
// No network: `fetchImpl` is injected everywhere.
import { describe, it, expect, vi } from "vitest";
import {
  boundedGeminiBlockReason,
  boundedGeminiFinishReason,
  buildGeminiRequestBody,
  buildGeminiRequestInit,
  gemini4BilledAsReported,
  GOOGLE_AI_PROVIDER,
  GOOGLE_AI_PROVIDER_ADAPTER,
  readGemini4Answer,
  readGeminiUsage,
  type GoogleAiProviderModel,
  type GoogleReasoningLevel,
} from "../googleAiProvider.ts";
import {
  GEMINI_4_PROTOCOL_MODEL_LEVELS,
  GEMINI_4_PROTOCOL_MODELS,
  GEMINI_LEGACY_PROTOCOL_LEVELS,
  geminiModelAcceptsLevel,
  usesGemini4Protocol,
} from "../geminiModel.ts";
import type { AiCallPolicy, AiGenerationRequest, AiProviderCallDeps } from "../aiProvider.ts";

const API_KEY = "SENTINEL-GEMINI-API-KEY";
const SYSTEM_INSTRUCTION = "SENTINEL-SYSTEM-INSTRUCTION: you are a test.";
const USER_CONTENT = "SENTINEL-USER-CONTENT: a paper title and abstract.";
const SCHEMA_SENTINEL = "SENTINEL-JSON-SCHEMA-PROPERTY";
const THOUGHT_SENTINEL = "SENTINEL-MODEL-THOUGHT-TEXT";
const FINISH_MESSAGE_SENTINEL = "SENTINEL-FINISH-MESSAGE-PROSE";

const HELIUM: GoogleAiProviderModel = { provider: GOOGLE_AI_PROVIDER, providerModel: "gemini-helium" };
const HYDROGEN: GoogleAiProviderModel = { provider: GOOGLE_AI_PROVIDER, providerModel: "gemini-4-hydrogen" };
const BOTH = [
  ["gemini-helium", HELIUM],
  ["gemini-4-hydrogen", HYDROGEN],
] as const;

const REQUEST: AiGenerationRequest = {
  systemInstruction: SYSTEM_INSTRUCTION,
  userContent: USER_CONTENT,
  responseFormat: "json",
  jsonSchema: {
    name: "SENTINEL-JSON-SCHEMA-NAME",
    schema: {
      type: "object",
      properties: { [SCHEMA_SENTINEL]: { type: "string" } },
      required: [SCHEMA_SENTINEL],
      additionalProperties: false,
    },
  },
};

const policy = (
  level: GoogleReasoningLevel | null,
  maxOutputTokens = 32768,
): AiCallPolicy<GoogleReasoningLevel> => ({
  reasoning: level === null ? { kind: "provider_default" } : { kind: "level", level },
  maxOutputTokens,
});

interface Harness {
  deps: AiProviderCallDeps;
  fetchImpl: ReturnType<typeof vi.fn>;
  warns: string[];
}

function makeHarness(outcomes: Array<Response | Error>): Harness {
  const warns: string[] = [];
  const queue = [...outcomes];
  const fetchImpl = vi.fn(async () => {
    const next = queue.shift();
    if (next === undefined) throw new Error("no provider outcome configured");
    if (next instanceof Error) throw next;
    return next.clone();
  });
  return {
    deps: {
      apiKey: API_KEY,
      label: "test-op",
      fetchImpl: fetchImpl as unknown as AiProviderCallDeps["fetchImpl"],
      sleep: async () => {},
      createTimeoutSignal: () => new AbortController().signal,
      logger: { warn: (m: string) => warns.push(m) },
    },
    fetchImpl,
    warns,
  };
}

const json = (payload: unknown): Response =>
  new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });

/** A finished Gemini 4 candidate whose parts are `parts`. */
const finished = (parts: unknown[], extra: Record<string, unknown> = {}) => ({
  candidates: [{ content: { role: "model", parts }, finishReason: "STOP", ...extra }],
});

const USAGE = {
  promptTokenCount: 520,
  candidatesTokenCount: 70,
  thoughtsTokenCount: 30,
  totalTokenCount: 620,
};

const NO_USAGE = { kind: "unavailable", reason: "not_returned" } as const;

const run = (
  harness: Harness,
  model: GoogleAiProviderModel = HELIUM,
  p: AiCallPolicy<GoogleReasoningLevel> = policy("minimal"),
) => GOOGLE_AI_PROVIDER_ADAPTER.generate(model, REQUEST, p, harness.deps);

// ── 1. Which models get the protocol ───────────────────────────────────────

describe("the Gemini 4 protocol is opt-in, by exact model string", () => {
  it("covers exactly Gemini Helium and Gemini Hydrogen", () => {
    expect([...GEMINI_4_PROTOCOL_MODELS].sort()).toEqual(["gemini-4-hydrogen", "gemini-helium"]);
    expect(Object.keys(GEMINI_4_PROTOCOL_MODEL_LEVELS).sort()).toEqual([
      "gemini-4-hydrogen",
      "gemini-helium",
    ]);
  });

  it.each([
    ["gemini-helium", true],
    ["gemini-4-hydrogen", true],
    // `gemini-4-helium` is in none of Google's pages; it must never be treated
    // as Helium.
    ["gemini-4-helium", false],
    ["gemini-hydrogen", false],
    ["Gemini-Helium", false],
    ["gemini-helium ", false],
    [" gemini-helium", false],
    ["models/gemini-helium", false],
    ["gemini-helium-latest", false],
    ["gemini-3.5-flash", false],
    ["gemini-3.8-flash", false],
    ["gemini-flash-latest", false],
    ["", false],
  ])("usesGemini4Protocol(%j) is %s", (model, expected) => {
    expect(usesGemini4Protocol(model)).toBe(expected);
  });

  it("does not treat inherited object keys as models", () => {
    for (const key of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      expect(usesGemini4Protocol(key)).toBe(false);
      expect(geminiModelAcceptsLevel(key, "xhigh")).toBe(false);
    }
  });
});

// ── 2. Which levels each model may be sent ─────────────────────────────────

describe("the levels each Gemini 4 model may be sent", () => {
  it("lists Google's published levels, in Google's order", () => {
    expect(GEMINI_4_PROTOCOL_MODEL_LEVELS["gemini-helium"]).toEqual([
      "minimal",
      "low",
      "medium",
      "high",
      "xhigh",
    ]);
    expect(GEMINI_4_PROTOCOL_MODEL_LEVELS["gemini-4-hydrogen"]).toEqual(["low", "medium", "high", "xhigh"]);
    expect(GEMINI_LEGACY_PROTOCOL_LEVELS).toEqual(["minimal", "low", "medium", "high"]);
  });

  it("never lets Gemini Hydrogen be sent `minimal`", () => {
    expect(geminiModelAcceptsLevel("gemini-4-hydrogen", "minimal")).toBe(false);
    expect(GOOGLE_AI_PROVIDER_ADAPTER.supportsReasoningLevelForModel?.("gemini-4-hydrogen", "minimal")).toBe(
      false,
    );
  });

  it("lets both models be sent `xhigh`", () => {
    for (const [model] of BOTH) {
      expect(GOOGLE_AI_PROVIDER_ADAPTER.supportsReasoningLevelForModel?.(model, "xhigh")).toBe(true);
    }
  });

  it("never lets either model be sent a level Google does not have", () => {
    for (const [model] of BOTH) {
      for (const level of ["off", "none", "max", "automatic", "", "MINIMAL", "XHIGH"]) {
        expect(geminiModelAcceptsLevel(model, level)).toBe(false);
      }
    }
  });

  it("accepts exactly the listed levels for every model, as a full matrix", () => {
    const all = ["minimal", "off", "none", "low", "medium", "high", "xhigh", "max"];
    const expected: Record<string, string[]> = {
      "gemini-helium": ["minimal", "low", "medium", "high", "xhigh"],
      "gemini-4-hydrogen": ["low", "medium", "high", "xhigh"],
      "gemini-3.5-flash": ["minimal", "low", "medium", "high"],
      "gemini-3.8-flash": ["minimal", "low", "medium", "high"],
      "gemini-flash-latest": ["minimal", "low", "medium", "high"],
    };
    for (const [model, levels] of Object.entries(expected)) {
      expect(all.filter((level) => geminiModelAcceptsLevel(model, level))).toEqual(levels);
    }
  });

  it("cannot be widened at run time", () => {
    expect(Object.isFrozen(GEMINI_4_PROTOCOL_MODEL_LEVELS)).toBe(true);
    expect(Object.isFrozen(GEMINI_4_PROTOCOL_MODEL_LEVELS["gemini-helium"])).toBe(true);
    expect(Object.isFrozen(GEMINI_4_PROTOCOL_MODEL_LEVELS["gemini-4-hydrogen"])).toBe(true);
    expect(Object.isFrozen(GEMINI_LEGACY_PROTOCOL_LEVELS)).toBe(true);
  });
});

// ── 3. The request ─────────────────────────────────────────────────────────

describe("the request a Gemini 4 model receives", () => {
  it.each(BOTH)("serializes the %s envelope byte for byte", (_name, model) => {
    expect(buildGeminiRequestInit(model, REQUEST, policy("medium", 32768), API_KEY).body).toBe(
      `{"system_instruction":{"parts":[{"text":${JSON.stringify(SYSTEM_INSTRUCTION)}}]},` +
        `"contents":[{"parts":[{"text":${JSON.stringify(USER_CONTENT)}}]}],` +
        `"generationConfig":{"responseMimeType":"application/json","maxOutputTokens":32768,` +
        `"thinkingConfig":{"thinkingLevel":"medium"}},` +
        `"cacheControl":{"mode":"OFF"}}`,
    );
  });

  it.each(BOTH)("is the legacy %s body plus exactly the ceiling and cache control", (_name, model) => {
    // The whole claim, measured: remove the two added fields and the bytes are
    // the bytes a Flash model is sent for the same request and level.
    const legacy = String(
      buildGeminiRequestInit({ provider: GOOGLE_AI_PROVIDER, providerModel: "gemini-3.8-flash" }, REQUEST, policy("high"), API_KEY)
        .body,
    );
    const gemini4 = String(buildGeminiRequestInit(model, REQUEST, policy("high", 65536), API_KEY).body);
    expect(gemini4.replace('"maxOutputTokens":65536,', "").replace(',"cacheControl":{"mode":"OFF"}', "")).toBe(
      legacy,
    );
  });

  it.each([1, 4096, 32768, 65536])("sends the policy's ceiling, %d, as maxOutputTokens", (ceiling) => {
    for (const [, model] of BOTH) {
      const body = buildGeminiRequestBody(model, REQUEST, policy("low", ceiling));
      expect((body.generationConfig as Record<string, unknown>).maxOutputTokens).toBe(ceiling);
    }
  });

  it.each(BOTH)("keeps the ceiling and cache control on the %s provider-default path", (_name, model) => {
    const body = buildGeminiRequestBody(model, REQUEST, policy(null, 65536));
    expect(body).toEqual({
      system_instruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
      contents: [{ parts: [{ text: USER_CONTENT }] }],
      generationConfig: { responseMimeType: "application/json", maxOutputTokens: 65536 },
      cacheControl: { mode: "OFF" },
    });
    expect(JSON.stringify(body)).not.toContain("thinking");
  });

  it("sends Helium `minimal` and both models `xhigh` at thinkingConfig.thinkingLevel, lowercase", () => {
    const cases: Array<[GoogleAiProviderModel, GoogleReasoningLevel]> = [
      [HELIUM, "minimal"],
      [HELIUM, "xhigh"],
      [HYDROGEN, "low"],
      [HYDROGEN, "xhigh"],
    ];
    for (const [model, level] of cases) {
      const raw = String(buildGeminiRequestInit(model, REQUEST, policy(level), API_KEY).body);
      expect(raw).toContain(`"thinkingConfig":{"thinkingLevel":"${level}"}`);
    }
  });

  it.each(BOTH)("still sends %s no schema, no sampling override and no budget", (_name, model) => {
    const body = buildGeminiRequestBody(model, REQUEST, policy("medium"));
    const raw = JSON.stringify(body);
    expect(raw).not.toContain(SCHEMA_SENTINEL);
    expect(raw).not.toContain("SENTINEL-JSON-SCHEMA-NAME");
    const generationConfig = body.generationConfig as Record<string, unknown>;
    expect(Object.keys(generationConfig)).toEqual(["responseMimeType", "maxOutputTokens", "thinkingConfig"]);
    for (const key of [
      "responseSchema",
      "response_schema",
      "responseJsonSchema",
      "responseFormat",
      "temperature",
      "topP",
      "topK",
      "candidateCount",
      "thinkingBudget",
      "includeThoughts",
    ]) {
      expect(raw).not.toContain(`"${key}"`);
    }
    // Top level: the three historical keys plus cacheControl, and nothing that
    // changes logging, tier or continuation.
    expect(Object.keys(body)).toEqual(["system_instruction", "contents", "generationConfig", "cacheControl"]);
    for (const key of ["store", "serviceTier", "service_tier", "continuationToken", "labels", "cachedContent"]) {
      expect(body).not.toHaveProperty(key);
    }
  });

  it.each(BOTH)("POSTs %s to its own generateContent URL with the same two headers", async (name, model) => {
    const harness = makeHarness([json(finished([{ text: "{}" }]))]);
    await run(harness, model, policy("medium"));
    const [url, init] = harness.fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://generativelanguage.googleapis.com/v1beta/models/${name}:generateContent`);
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ "Content-Type": "application/json", "x-goog-api-key": API_KEY });
    expect(String(init.body)).not.toContain(API_KEY);
  });
});

// ── 4. Reading the answer ──────────────────────────────────────────────────

describe("reading a Gemini 4 answer", () => {
  it("returns the text of a finished candidate", async () => {
    const harness = makeHarness([json({ ...finished([{ text: '{"tldr":"x"}' }]), usageMetadata: USAGE })]);
    const result = await run(harness);
    expect(result).toMatchObject({ ok: true, text: '{"tldr":"x"}', attempts: 1 });
    expect(harness.warns).toEqual([]);
  });

  it("joins every non-thought text part in order — not the first, not the last", () => {
    expect(readGemini4Answer(finished([{ text: '{"a":' }, { text: "1" }, { text: "}" }]))).toEqual({
      kind: "text",
      text: '{"a":1}',
    });
  });

  it("sets aside every part marked as a thought, so no reasoning reaches the answer", async () => {
    const payload = finished([
      { text: THOUGHT_SENTINEL, thought: true },
      { text: '{"tldr":"x"}' },
      { text: `${THOUGHT_SENTINEL}-2`, thought: true },
    ]);
    expect(readGemini4Answer(payload)).toEqual({ kind: "text", text: '{"tldr":"x"}' });
    const harness = makeHarness([json(payload)]);
    const result = await run(harness);
    expect(JSON.stringify(result)).not.toContain(THOUGHT_SENTINEL);
    expect(harness.warns.join("\n")).not.toContain(THOUGHT_SENTINEL);
  });

  it("fails closed on a `thought` flag that is not plainly false", () => {
    for (const flag of [true, "true", 1, null, {}, "false"]) {
      expect(readGemini4Answer(finished([{ text: THOUGHT_SENTINEL, thought: flag }, { text: "A" }]))).toEqual({
        kind: "text",
        text: "A",
      });
    }
    // An explicit `false` is an answer part.
    expect(readGemini4Answer(finished([{ text: "A", thought: false }]))).toEqual({ kind: "text", text: "A" });
  });

  it("reads past a thought signature wherever Google puts it", () => {
    // On the last part, beside its text.
    expect(readGemini4Answer(finished([{ text: "A" }, { text: "B", thoughtSignature: "c2ln" }]))).toEqual({
      kind: "text",
      text: "AB",
    });
    // On a part of its own with empty text.
    expect(readGemini4Answer(finished([{ text: "A" }, { text: "", thoughtSignature: "c2ln" }]))).toEqual({
      kind: "text",
      text: "A",
    });
    // On a part with no text at all.
    expect(readGemini4Answer(finished([{ thoughtSignature: "c2ln" }, { text: "A" }]))).toEqual({
      kind: "text",
      text: "A",
    });
  });

  it("reads only the first candidate", () => {
    expect(
      readGemini4Answer({
        candidates: [
          { content: { parts: [{ text: "first" }] }, finishReason: "STOP" },
          { content: { parts: [{ text: "second" }] }, finishReason: "STOP" },
        ],
      }),
    ).toEqual({ kind: "text", text: "first" });
  });

  it("returns whitespace-only text as sent, for the operation to judge", () => {
    expect(readGemini4Answer(finished([{ text: "  " }]))).toEqual({ kind: "text", text: "  " });
  });

  it.each([
    ["a non-object payload", "nope"],
    ["a null payload", null],
    ["a missing candidate list", {}],
    ["an empty candidate list", { candidates: [] }],
    ["a non-object candidate", { candidates: ["x"] }],
    ["a finished candidate with no content", { candidates: [{ finishReason: "STOP" }] }],
    ["a finished candidate with no parts", { candidates: [{ finishReason: "STOP", content: {} }] }],
    ["a finished candidate with only thoughts", finished([{ text: THOUGHT_SENTINEL, thought: true }])],
    ["a finished candidate with only empty text", finished([{ text: "" }, { thoughtSignature: "c2ln" }])],
    ["a finished candidate with non-string text", finished([{ text: 5 }])],
    ["an empty promptFeedback", { promptFeedback: {} }],
  ])("reports %s as empty", (_label, payload) => {
    expect(readGemini4Answer(payload)).toEqual({ kind: "empty" });
  });
});

// ── 5. A generation that did not finish ────────────────────────────────────

describe("a Gemini 4 generation that did not finish", () => {
  it.each([
    ["MAX_TOKENS"],
    ["SAFETY"],
    ["RECITATION"],
    ["PROHIBITED_CONTENT"],
    ["SPII"],
    ["BLOCKLIST"],
    ["MALFORMED_FUNCTION_CALL"],
    ["MALFORMED_RESPONSE"],
    ["CONTINUATION"],
    ["OTHER"],
    ["LANGUAGE"],
    ["FINISH_REASON_UNSPECIFIED"],
  ])("reports finishReason %s as incomplete_response, never retried", async (reason) => {
    // Text attached on purpose: a truncated answer must not reach the parser.
    const harness = makeHarness([
      json({
        candidates: [
          {
            content: { parts: [{ text: '{"tldr":"half' }] },
            finishReason: reason,
            finishMessage: FINISH_MESSAGE_SENTINEL,
          },
        ],
        usageMetadata: USAGE,
      }),
    ]);
    const result = await run(harness);
    expect(result).toMatchObject({ ok: false, kind: "incomplete_response", attempts: 1 });
    expect(harness.fetchImpl).toHaveBeenCalledTimes(1);
    expect(harness.warns).toEqual([
      `test-op provider_incomplete_response finish_reason=${reason} attempt=1 retry=0`,
    ]);
    expect(JSON.stringify(result)).not.toContain("half");
  });

  it("keeps the usage of a truncated generation: its thinking was billed", async () => {
    const harness = makeHarness([
      json({
        candidates: [{ content: { parts: [{ text: "x" }] }, finishReason: "MAX_TOKENS" }],
        usageMetadata: { promptTokenCount: 600, candidatesTokenCount: 2, thoughtsTokenCount: 32766, totalTokenCount: 33368 },
      }),
    ]);
    const result = await run(harness);
    expect(result.usage).toMatchObject({
      kind: "reported",
      unmodeledUsage: false,
      dimensions: {
        inputTokens: { state: "reported", tokens: 600 },
        outputTokens: { state: "reported", tokens: 32768 },
        reasoningOutputTokens: { state: "reported", tokens: 32766 },
      },
    });
  });

  it("reports an ABSENT finishReason as incomplete: Google says the model has not stopped", async () => {
    const harness = makeHarness([json({ candidates: [{ content: { parts: [{ text: "{}" }] } }] })]);
    expect(await run(harness)).toMatchObject({ ok: false, kind: "incomplete_response" });
    expect(harness.warns).toEqual(["test-op provider_incomplete_response finish_reason=absent attempt=1 retry=0"]);
  });

  it.each([
    ["an undocumented string", "NEW_REASON_FROM_2027"],
    ["prose", "the model stopped because of SENTINEL"],
    ["a lowercase stop", "stop"],
    ["a number", 1],
    ["an object", { reason: "STOP" }],
  ])("logs %s as `unlisted`, never as itself", async (_label, value) => {
    const harness = makeHarness([json({ candidates: [{ content: { parts: [{ text: "{}" }] }, finishReason: value }] })]);
    expect(await run(harness)).toMatchObject({ ok: false, kind: "incomplete_response" });
    expect(harness.warns).toEqual(["test-op provider_incomplete_response finish_reason=unlisted attempt=1 retry=0"]);
  });

  it.each([["SAFETY"], ["OTHER"], ["BLOCKLIST"], ["PROHIBITED_CONTENT"], ["IMAGE_SAFETY"], ["BLOCK_REASON_UNSPECIFIED"]])(
    "reports a prompt blocked for %s as incomplete_response",
    async (reason) => {
      const harness = makeHarness([
        json({ promptFeedback: { blockReason: reason, safetyRatings: [] }, usageMetadata: { promptTokenCount: 9, totalTokenCount: 9 } }),
      ]);
      const result = await run(harness);
      expect(result).toMatchObject({ ok: false, kind: "incomplete_response", attempts: 1 });
      expect(harness.warns).toEqual([`test-op provider_incomplete_response block_reason=${reason} attempt=1 retry=0`]);
    },
  );

  it("reports a blocked prompt with an empty candidate list the same way", () => {
    expect(readGemini4Answer({ candidates: [], promptFeedback: { blockReason: "SAFETY" } })).toEqual({
      kind: "incomplete",
      detail: "block_reason=SAFETY",
    });
  });

  it("does not read a candidate that came with a block reason, even one that says STOP", () => {
    // Google documents no candidates for a blocked prompt. If one ever arrived
    // beside the block reason, it would be an answer to a prompt Google says it
    // blocked — so the block reason wins, before any text is looked at.
    const payload = {
      ...finished([{ text: '{"tldr":"SENTINEL-ANSWER-TO-A-BLOCKED-PROMPT"}' }]),
      promptFeedback: { blockReason: "SAFETY" },
    };
    expect(readGemini4Answer(payload)).toEqual({ kind: "incomplete", detail: "block_reason=SAFETY" });
  });

  it.each(BOTH)("fails %s's STOP candidate that came with a block reason, never retried", async (_name, model) => {
    const harness = makeHarness([
      json({
        ...finished([{ text: '{"tldr":"SENTINEL-ANSWER-TO-A-BLOCKED-PROMPT"}' }]),
        promptFeedback: { blockReason: "PROHIBITED_CONTENT" },
        usageMetadata: USAGE,
      }),
    ]);
    const result = await run(harness, model, policy("low"));
    expect(result).toMatchObject({ ok: false, kind: "incomplete_response", attempts: 1 });
    expect(harness.fetchImpl).toHaveBeenCalledTimes(1);
    expect(harness.warns).toEqual([
      "test-op provider_incomplete_response block_reason=PROHIBITED_CONTENT attempt=1 retry=0",
    ]);
    expect(JSON.stringify(result)).not.toContain("SENTINEL-ANSWER");
  });

  it.each([
    ["no block reason", { safetyRatings: [] }],
    ["a null block reason", { blockReason: null, safetyRatings: [] }],
  ])("still reads a finished answer whose promptFeedback has %s", (_label, promptFeedback) => {
    expect(readGemini4Answer({ ...finished([{ text: "{}" }]), promptFeedback })).toEqual({ kind: "text", text: "{}" });
  });

  it("bounds an unknown block reason", () => {
    expect(readGemini4Answer({ promptFeedback: { blockReason: "SENTINEL prose" } })).toEqual({
      kind: "incomplete",
      detail: "block_reason=unlisted",
    });
  });

  it("bounds every reason the log may print", () => {
    expect(boundedGeminiFinishReason(undefined)).toBe("absent");
    expect(boundedGeminiFinishReason(null)).toBe("absent");
    expect(boundedGeminiFinishReason("STOP")).toBe("unlisted");
    expect(boundedGeminiFinishReason("MAX_TOKENS")).toBe("MAX_TOKENS");
    expect(boundedGeminiBlockReason("SAFETY")).toBe("SAFETY");
    expect(boundedGeminiBlockReason(undefined)).toBe("unlisted");
    expect(boundedGeminiBlockReason({})).toBe("unlisted");
  });

  it("is silent when no logger is supplied", async () => {
    const harness = makeHarness([json({ candidates: [{ finishReason: "MAX_TOKENS" }] })]);
    const deps = { ...harness.deps, logger: undefined };
    const result = await GOOGLE_AI_PROVIDER_ADAPTER.generate(HELIUM, REQUEST, policy("minimal"), deps);
    expect(result).toMatchObject({ ok: false, kind: "incomplete_response" });
  });

  it("logs no key, prompt, answer, thought or Google prose", async () => {
    const harness = makeHarness([
      json({
        candidates: [
          {
            content: { parts: [{ text: THOUGHT_SENTINEL, thought: true }, { text: "partial answer" }] },
            finishReason: "SAFETY",
            finishMessage: FINISH_MESSAGE_SENTINEL,
            safetyRatings: [{ category: "HARM_CATEGORY_DANGEROUS_CONTENT", probability: "HIGH" }],
          },
        ],
      }),
    ]);
    await run(harness);
    const logged = harness.warns.join("\n");
    for (const secret of [API_KEY, SYSTEM_INSTRUCTION, USER_CONTENT, THOUGHT_SENTINEL, FINISH_MESSAGE_SENTINEL, "partial answer", "HARM_CATEGORY", "generativelanguage"]) {
      expect(logged).not.toContain(secret);
    }
  });
});

// ── 6. Failures that never reached a body are unchanged ────────────────────

describe("transport failures on a Gemini 4 model", () => {
  it.each([400, 429, 503])("carries the status of an HTTP %d, with no usage", async (status) => {
    const harness = makeHarness([new Response("provider error body", { status })]);
    expect(await run(harness, HYDROGEN, policy("low"))).toEqual({
      ok: false,
      kind: "http",
      status,
      attempts: 1,
      usage: NO_USAGE,
    });
  });

  it("reports a 2xx that is not JSON as unreadable", async () => {
    const harness = makeHarness([new Response("<html>", { status: 200 })]);
    expect(await run(harness, HYDROGEN, policy("low"))).toMatchObject({ ok: false, kind: "unreadable_response" });
  });
});

// ── 7. Usage ───────────────────────────────────────────────────────────────

describe("reading Gemini 4 usage", () => {
  it("counts thinking as output, and cached tokens as a subset of input", () => {
    const usage = readGeminiUsage(
      {
        usageMetadata: {
          promptTokenCount: 5000,
          cachedContentTokenCount: 4096,
          candidatesTokenCount: 300,
          thoughtsTokenCount: 900,
          totalTokenCount: 6200,
          promptTokensDetails: [{ modality: "TEXT", tokenCount: 5000 }],
          serviceTier: "standard",
        },
      },
      { flagUnlistedCounts: true },
    );
    expect(usage).toMatchObject({
      kind: "reported",
      unmodeledUsage: false,
      dimensions: {
        inputTokens: { state: "reported", tokens: 5000 },
        cachedInputTokens: { state: "reported", tokens: 4096 },
        outputTokens: { state: "reported", tokens: 1200 },
        reasoningOutputTokens: { state: "reported", tokens: 900 },
        providerTotalTokens: { state: "reported", tokens: 6200 },
      },
    });
  });

  it.each([
    ["a number", 120],
    ["an int64 string", "120"],
    ["a negative number", -1],
  ])("marks an unlisted nonzero count (%s) as unmodeled usage", (_label, value) => {
    const usage = readGeminiUsage({ usageMetadata: { ...USAGE, cacheWriteTokenCount: value } }, { flagUnlistedCounts: true });
    expect(usage).toMatchObject({ kind: "reported", unmodeledUsage: true });
  });

  it.each([
    ["zero", 0],
    ["a zero string", "0"],
    ["a word", "standard"],
    ["an array", [{ modality: "TEXT", tokenCount: 7 }]],
    ["an object", { tokenCount: 7 }],
    ["a boolean", true],
    ["null", null],
  ])("does not flag an unlisted member that is %s", (_label, value) => {
    const usage = readGeminiUsage({ usageMetadata: { ...USAGE, somethingNew: value } }, { flagUnlistedCounts: true });
    expect(usage).toMatchObject({ kind: "reported", unmodeledUsage: false });
  });

  it("flags through the adapter for a Gemini 4 model, and not for a Flash model", async () => {
    const payload = { ...finished([{ text: "{}" }]), usageMetadata: { ...USAGE, cacheWriteTokenCount: 4096 } };
    const gemini4 = await run(makeHarness([json(payload)]), HELIUM);
    expect(gemini4.usage).toMatchObject({ kind: "reported", unmodeledUsage: true });
    const flash = await run(makeHarness([json(payload)]), { provider: GOOGLE_AI_PROVIDER, providerModel: "gemini-3.8-flash" }, policy("low"));
    expect(flash.usage).toMatchObject({ kind: "reported", unmodeledUsage: false });
  });
});

// ── 8. Whether Google bills the outcome as the usage it reports ────────────
//
// Google's billing FAQ ("Am I charged for failed, blocked, or canceled
// requests?", read 2026-12-24), for a unary request: a blocked prompt bills
// nothing; `STOP`, `MAX_TOKENS` and `CONTINUATION` bill as usual; `SAFETY`
// bills the input only; any other finish reason bills nothing — while the
// usage block can still carry the prompt's count. The tokens are kept exactly
// as reported; the flag is what stops a list-price amount being computed from
// them.

describe("whether Google bills a Gemini 4 outcome as the usage it reports", () => {
  it.each([["STOP"], ["MAX_TOKENS"], ["CONTINUATION"]])("is billed as reported for finishReason %s", (reason) => {
    expect(gemini4BilledAsReported({ candidates: [{ content: { parts: [] }, finishReason: reason }], usageMetadata: USAGE })).toBe(
      true,
    );
  });

  it.each([
    ["SAFETY", "SAFETY"],
    ["PROHIBITED_CONTENT", "PROHIBITED_CONTENT"],
    ["RECITATION", "RECITATION"],
    ["BLOCKLIST", "BLOCKLIST"],
    ["SPII", "SPII"],
    ["OTHER", "OTHER"],
    ["LANGUAGE", "LANGUAGE"],
    ["MALFORMED_FUNCTION_CALL", "MALFORMED_FUNCTION_CALL"],
    ["MALFORMED_RESPONSE", "MALFORMED_RESPONSE"],
    ["IMAGE_SAFETY", "IMAGE_SAFETY"],
    ["FINISH_REASON_UNSPECIFIED", "FINISH_REASON_UNSPECIFIED"],
    ["an undocumented string", "NEW_REASON_FROM_2027"],
    ["a lowercase stop", "stop"],
    ["a padded STOP", " STOP"],
    ["a number", 1],
    ["an object", { reason: "STOP" }],
    ["null", null],
  ])("is not billed as reported for finishReason %s", (_label, reason) => {
    expect(gemini4BilledAsReported({ candidates: [{ finishReason: reason }], usageMetadata: USAGE })).toBe(false);
  });

  it("is not billed as reported with no finishReason at all", () => {
    expect(gemini4BilledAsReported({ candidates: [{ content: { parts: [{ text: "{}" }] } }], usageMetadata: USAGE })).toBe(
      false,
    );
  });

  it("is not billed as reported for a blocked prompt — with no candidates, or beside a STOP candidate", () => {
    const usageMetadata = { promptTokenCount: 9, totalTokenCount: 9 };
    expect(gemini4BilledAsReported({ promptFeedback: { blockReason: "SAFETY" }, usageMetadata })).toBe(false);
    expect(gemini4BilledAsReported({ candidates: [], promptFeedback: { blockReason: "OTHER" }, usageMetadata })).toBe(false);
    expect(gemini4BilledAsReported({ ...finished([{ text: "{}" }]), promptFeedback: { blockReason: "SAFETY" } })).toBe(false);
    expect(gemini4BilledAsReported({ ...finished([{ text: "{}" }]), promptFeedback: { blockReason: "SENTINEL prose" } })).toBe(
      false,
    );
  });

  it("is billed as reported for a STOP candidate whose promptFeedback names no block reason", () => {
    expect(gemini4BilledAsReported({ ...finished([{ text: "{}" }]), promptFeedback: { safetyRatings: [] } })).toBe(true);
    expect(gemini4BilledAsReported({ ...finished([{ text: "{}" }]), promptFeedback: { blockReason: null } })).toBe(true);
  });

  it.each([
    ["no candidates and no block reason", { usageMetadata: USAGE }],
    ["an empty candidate list", { candidates: [], usageMetadata: USAGE }],
    ["candidates that are not a list", { candidates: { finishReason: "STOP" } }],
    ["a null first candidate", { candidates: [null] }],
    ["a string first candidate", { candidates: ["STOP"] }],
    ["an array first candidate", { candidates: [[{ finishReason: "STOP" }]] }],
  ])("is not billed as reported for %s", (_label, payload) => {
    expect(gemini4BilledAsReported(payload)).toBe(false);
  });

  it.each([[null], [undefined], ["STOP"], [42], [[]]])("is not billed as reported for a payload that is %j", (payload) => {
    expect(gemini4BilledAsReported(payload)).toBe(false);
  });

  it("reads only the first candidate, as the answer reader does", () => {
    expect(gemini4BilledAsReported({ candidates: [{ finishReason: "SAFETY" }, { finishReason: "STOP" }] })).toBe(false);
    expect(gemini4BilledAsReported({ candidates: [{ finishReason: "STOP" }, { finishReason: "SAFETY" }] })).toBe(true);
  });
});

describe("the usage a Gemini 4 generation returns, by outcome", () => {
  const levelFor = (model: GoogleAiProviderModel) => policy(model === HYDROGEN ? "low" : "minimal");

  it.each(BOTH)("leaves %s's answered generation billed as reported — no flag", async (_name, model) => {
    const result = await run(makeHarness([json({ ...finished([{ text: "{}" }]), usageMetadata: USAGE })]), model, levelFor(model));
    expect(result.ok).toBe(true);
    expect(result.usage).toMatchObject({ kind: "reported", unmodeledUsage: false });
    expect("notBilledAsReported" in result.usage).toBe(false);
  });

  it.each(BOTH)("leaves %s's truncated generation billed as reported — no flag", async (_name, model) => {
    const result = await run(
      makeHarness([json({ candidates: [{ content: { parts: [{ text: "x" }] }, finishReason: "MAX_TOKENS" }], usageMetadata: USAGE })]),
      model,
      levelFor(model),
    );
    expect(result).toMatchObject({ ok: false, kind: "incomplete_response" });
    expect("notBilledAsReported" in result.usage).toBe(false);
  });

  it.each(BOTH)("marks %s's generation stopped for SAFETY, keeping every count as reported", async (_name, model) => {
    const result = await run(
      makeHarness([json({ candidates: [{ content: { parts: [{ text: "x" }] }, finishReason: "SAFETY" }], usageMetadata: USAGE })]),
      model,
      levelFor(model),
    );
    expect(result).toMatchObject({ ok: false, kind: "incomplete_response" });
    expect(result.usage).toEqual({
      kind: "reported",
      unmodeledUsage: false,
      notBilledAsReported: true,
      dimensions: {
        inputTokens: { state: "reported", tokens: 520 },
        cachedInputTokens: { state: "reported", tokens: 0 },
        cacheWriteInputTokens: { state: "not_applicable" },
        outputTokens: { state: "reported", tokens: 100 },
        reasoningOutputTokens: { state: "reported", tokens: 30 },
        providerTotalTokens: { state: "reported", tokens: 620 },
      },
    });
    expect(Object.isFrozen(result.usage)).toBe(true);
  });

  it.each(BOTH)("marks %s's blocked prompt, keeping the prompt's count", async (_name, model) => {
    const result = await run(
      makeHarness([json({ promptFeedback: { blockReason: "PROHIBITED_CONTENT" }, usageMetadata: { promptTokenCount: 520, totalTokenCount: 520 } })]),
      model,
      levelFor(model),
    );
    expect(result).toMatchObject({
      ok: false,
      kind: "incomplete_response",
      usage: {
        kind: "reported",
        notBilledAsReported: true,
        dimensions: { inputTokens: { state: "reported", tokens: 520 }, outputTokens: { state: "reported", tokens: 0 } },
      },
    });
  });

  it.each(BOTH)("marks %s's generation with no finishReason", async (_name, model) => {
    const result = await run(
      makeHarness([json({ candidates: [{ content: { parts: [{ text: "{}" }] } }], usageMetadata: USAGE })]),
      model,
      levelFor(model),
    );
    expect(result.usage).toMatchObject({ kind: "reported", notBilledAsReported: true });
  });

  it.each(BOTH)("keeps the unmodeled-usage flag beside the billing flag on %s", async (_name, model) => {
    const result = await run(
      makeHarness([json({ candidates: [{ finishReason: "OTHER" }], usageMetadata: { ...USAGE, cacheWriteTokenCount: 4096 } })]),
      model,
      levelFor(model),
    );
    expect(result.usage).toMatchObject({ kind: "reported", unmodeledUsage: true, notBilledAsReported: true });
  });

  it.each(BOTH)("adds nothing to %s's usage when Google returned none", async (_name, model) => {
    const result = await run(makeHarness([json({ promptFeedback: { blockReason: "SAFETY" } })]), model, levelFor(model));
    expect(result).toMatchObject({ ok: false, kind: "incomplete_response" });
    expect(result.usage).toEqual(NO_USAGE);
  });

  it("leaves every Flash outcome's usage exactly as it was — no flag, blocked or stopped", async () => {
    const flash = { provider: GOOGLE_AI_PROVIDER, providerModel: "gemini-3.8-flash" } as const;
    for (const payload of [
      { promptFeedback: { blockReason: "PROHIBITED_CONTENT" }, usageMetadata: { promptTokenCount: 520, totalTokenCount: 520 } },
      { candidates: [{ content: { parts: [{ text: "x" }] }, finishReason: "SAFETY" }], usageMetadata: USAGE },
      { candidates: [{ content: { parts: [{ text: "{}" }] }, finishReason: "OTHER" }], usageMetadata: USAGE },
    ]) {
      const result = await run(makeHarness([json(payload)]), flash, policy("low"));
      expect(result.usage).toMatchObject({ kind: "reported" });
      expect("notBilledAsReported" in result.usage).toBe(false);
    }
  });
});
