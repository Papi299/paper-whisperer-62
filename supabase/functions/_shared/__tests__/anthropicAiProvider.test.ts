// @vitest-environment node
//
// Node, not jsdom: the adapter runs in Deno and uses the platform web APIs Deno
// provides (`Response`, `AbortSignal.timeout`). jsdom does not implement all of
// them, so under the project's default environment these assertions would be
// measuring jsdom rather than this module.
//
// AI-MULTI-PROVIDER-001B — the Anthropic (Claude Messages API) provider adapter.
//
// This is the ONE module allowed to know Anthropic, so this suite is where the
// wire contract is pinned: the exact URL, the exact method, the exact headers,
// the exact request envelope, the exact structured-output vocabulary, and the
// exact reading of the response envelope. It is also where the boundary is
// enforced in the other direction — nothing provider-shaped may come back out.
//
// TWO things this suite exists to keep true, beyond the protocol:
//
//   * Registry membership is NOT this suite's concern. The module is imported
//     DIRECTLY so the Anthropic protocol can be pinned in isolation, and
//     `aiProviderRegistry.test.ts` owns the separate question of which
//     providers are registered. Every assertion below is written to hold
//     regardless of whether `anthropic` is in the registry on any given day,
//     so a registration change can never quietly weaken the wire contract.
//   * Reading `content[0]` is wrong. Claude Sonnet 5 runs adaptive thinking by
//     DEFAULT, and PaperLume's reasoning policy can ask for thinking on top of
//     that, so a `thinking` block may precede the first `text` block in any
//     response. Extraction must therefore SEARCH the content array for the
//     text block rather than assume its position, and the tests below pin that
//     response shape whichever reasoning configuration produced it.
//
// No network: `fetchImpl` is injected everywhere, and one test proves the
// adapter never reaches for a global `fetch`. No real API key exists, is
// needed, or is used.
import { describe, it, expect, vi } from "vitest";
import {
  ANTHROPIC_AI_PROVIDER,
  ANTHROPIC_AI_PROVIDER_ADAPTER,
  ANTHROPIC_MESSAGES_URL,
  ANTHROPIC_PROVIDER_ATTEMPTS,
  ANTHROPIC_PROVIDER_TIMEOUT_MS,
  ANTHROPIC_REASONING_LEVELS,
  ANTHROPIC_VERSION,
  boundedAnthropicRefusalCategory,
  boundedAnthropicStopReason,
  buildAnthropicRequestBody,
  buildAnthropicRequestInit,
  extractAnthropicFinalText,
  extractAnthropicText,
  type AnthropicAiProviderModel,
} from "../anthropicAiProvider.ts";
import { GEMINI_PROVIDER_TIMEOUT_MS } from "../geminiTransport.ts";
import type {
  AiCallPolicy,
  AiGenerationRequest,
  AiProviderCallDeps,
} from "../aiProvider.ts";
import type { AnthropicReasoningLevel } from "../anthropicAiProvider.ts";

// Sentinels: if any of these ever reaches a log line or a returned result, the
// assertion fails on the literal string rather than on a shape.
const API_KEY = "SENTINEL-ANTHROPIC-API-KEY";
const SYSTEM_INSTRUCTION = "SENTINEL-SYSTEM-INSTRUCTION: you are a test.";
const USER_CONTENT = "SENTINEL-USER-CONTENT: a paper title and abstract.";
const SCHEMA_NAME = "SENTINEL-SCHEMA-NAME";
const SCHEMA_PROPERTY = "SENTINEL_SCHEMA_PROPERTY";

// Typed as an Anthropic model: the adapter accepts nothing wider (C39).
const MODEL: AnthropicAiProviderModel = {
  provider: ANTHROPIC_AI_PROVIDER,
  providerModel: "claude-sonnet-5",
};

const REQUEST: AiGenerationRequest = {
  systemInstruction: SYSTEM_INSTRUCTION,
  userContent: USER_CONTENT,
  responseFormat: "json",
  jsonSchema: {
    name: SCHEMA_NAME,
    schema: {
      type: "object",
      properties: { [SCHEMA_PROPERTY]: { type: "string" } },
      required: [SCHEMA_PROPERTY],
      additionalProperties: false,
    },
  },
};

interface Harness {
  deps: AiProviderCallDeps;
  fetchImpl: ReturnType<typeof vi.fn>;
  warns: string[];
  sleeps: number[];
  signalTimeouts: number[];
}

function makeHarness(outcomes: Array<Response | Error>): Harness {
  const warns: string[] = [];
  const sleeps: number[] = [];
  const signalTimeouts: number[] = [];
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
      sleep: async (ms: number) => {
        sleeps.push(ms);
      },
      createTimeoutSignal: (ms: number) => {
        signalTimeouts.push(ms);
        return new AbortController().signal;
      },
      logger: { warn: (m: string) => warns.push(m) },
    },
    fetchImpl,
    warns,
    sleeps,
    signalTimeouts,
  };
}

/** An Anthropic Messages success envelope carrying the given content blocks. */
function anthropicOk(
  content: unknown[],
  stopReason: string | null = "end_turn",
): Response {
  const body: Record<string, unknown> = {
    id: "msg_sentinel",
    type: "message",
    role: "assistant",
    model: "claude-sonnet-5",
    content,
    usage: { input_tokens: 10, output_tokens: 20 },
  };
  if (stopReason !== null) body.stop_reason = stopReason;
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

const textBlock = (text: string) => ({ type: "text", text });

// AI-MULTI-PROVIDER-001D. Every result carries `usage`. A failure that produced no
// readable body — and any envelope without a usage block — carries this: unknown,
// never zero.
const NO_USAGE = { kind: "unavailable", reason: "not_returned" } as const;

// What `anthropicOk`'s usage block ({ input_tokens: 10, output_tokens: 20 })
// reports. It sends no cache counts, so the input TOTAL is unreported rather than
// guessed — Anthropic's total is the sum of three fields — while output is known.
const FIXTURE_USAGE = {
  kind: "reported",
  dimensions: {
    inputTokens: { state: "unreported" },
    cachedInputTokens: { state: "unreported" },
    cacheWriteInputTokens: { state: "unreported" },
    outputTokens: { state: "reported", tokens: 20 },
    reasoningOutputTokens: { state: "unreported" },
    providerTotalTokens: { state: "not_applicable" },
  },
  unmodeledUsage: false,
} as const;

/**
 * The default call policy for these tests — AI-MULTI-PROVIDER-001C.
 *
 * `high` is deliberately NOT the default here even though it is Anthropic's:
 * `medium` is used so that a request asserted while sending an explicit level
 * cannot be confused with one asserted while sending nothing. Every reasoning
 * assertion names its level, and the provider-default case is exercised on its
 * own.
 *
 * 4096 is Analyze's approved ceiling; the Suggest ceiling is exercised beside it.
 */
const POLICY: AiCallPolicy<AnthropicReasoningLevel> = {
  reasoning: { kind: "level", level: "medium" },
  maxOutputTokens: 4096,
};

const PROVIDER_DEFAULT_POLICY: AiCallPolicy<AnthropicReasoningLevel> = {
  reasoning: { kind: "provider_default" },
  maxOutputTokens: 4096,
};

const generate = (
  harness: Harness,
  request: AiGenerationRequest = REQUEST,
  model = MODEL,
  policy: AiCallPolicy<AnthropicReasoningLevel> = POLICY,
) => ANTHROPIC_AI_PROVIDER_ADAPTER.generate(model, request, policy, harness.deps);

async function captureRequest(
  request: AiGenerationRequest = REQUEST,
  model = MODEL,
  policy: AiCallPolicy<AnthropicReasoningLevel> = POLICY,
) {
  const harness = makeHarness([anthropicOk([textBlock("{}")])]);
  const result = await generate(harness, request, model, policy);
  const [url, init] = harness.fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
  return { url, init, body: JSON.parse(String(init.body)), raw: String(init.body), result, harness };
}

// ── 1. Provider identity ──────────────────────────────────────────────────

describe("the provider this adapter implements", () => {
  it("names anthropic, and is not the Google adapter wearing a label", () => {
    expect(ANTHROPIC_AI_PROVIDER).toBe("anthropic");
    expect(ANTHROPIC_AI_PROVIDER_ADAPTER.provider).toBe("anthropic");
  });

  it("accepts any Anthropic model string the catalog might one day authorize", async () => {
    // Deliberately NOT hard-coded to claude-sonnet-5: `ai_model_catalog` is the
    // model allowlist (C33/C35/C39), and a TypeScript list here would be a
    // second authorization surface that could disagree with the database.
    for (const providerModel of [
      "claude-sonnet-5",
      "claude-opus-5",
      "claude-haiku-4-5",
      "claude-future-unheard-of",
    ]) {
      const { body } = await captureRequest(REQUEST, {
        provider: ANTHROPIC_AI_PROVIDER,
        providerModel,
      });
      expect(body.model).toBe(providerModel);
    }
  });

  it("puts the model in the BODY, never in the URL", async () => {
    // Unlike Gemini, Anthropic's endpoint is constant. A model in the path
    // would be a different protocol.
    const { url } = await captureRequest();
    expect(url).toBe(ANTHROPIC_MESSAGES_URL);
    expect(url).not.toContain("claude");
  });
});

// ── 2. The wire contract ──────────────────────────────────────────────────

describe("the request that reaches Anthropic", () => {
  it("POSTs to the documented Messages endpoint", async () => {
    const { url, init } = await captureRequest();
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(init.method).toBe("POST");
  });

  it("sends exactly three headers: JSON content type, the key, and the API version", async () => {
    const { init } = await captureRequest();
    expect(init.headers).toEqual({
      "Content-Type": "application/json",
      "x-api-key": API_KEY,
      "anthropic-version": ANTHROPIC_VERSION,
    });
    expect(ANTHROPIC_VERSION).toBe("2023-06-01");
  });

  it("sends no beta header — current structured outputs require none", async () => {
    const { init } = await captureRequest();
    expect(Object.keys(init.headers as Record<string, string>)).not.toContain("anthropic-beta");
  });

  it("carries the credential ONLY in x-api-key", async () => {
    const { url, raw, init } = await captureRequest();
    const headers = init.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe(API_KEY);
    expect(url).not.toContain(API_KEY);
    expect(raw).not.toContain(API_KEY);
    // Not an OpenAI-shaped Authorization header, and not a query parameter.
    expect(headers).not.toHaveProperty("Authorization");
    expect(headers).not.toHaveProperty("authorization");
  });

  it("sends the system instruction top-level and the user content as one message", async () => {
    const { body } = await captureRequest();
    expect(body.system).toBe(SYSTEM_INSTRUCTION);
    expect(body.messages).toEqual([{ role: "user", content: USER_CONTENT }]);
  });

  it("sends exactly one message — no prefill, no assistant turn", async () => {
    // Sonnet 5 returns 400 for an assistant prefill, and structured outputs are
    // the documented replacement for prefill-as-JSON-coercion.
    const { body } = await captureRequest();
    expect(body.messages).toHaveLength(1);
    expect(JSON.stringify(body.messages)).not.toContain("assistant");
  });

  it("translates the operation's schema into output_config.format", async () => {
    const { body } = await captureRequest();
    // `effort` sits beside `format` since AI-MULTI-PROVIDER-001C; this test owns
    // the format half, and the sibling relationship has its own test below.
    expect((body.output_config as Record<string, unknown>).format).toEqual({
      type: "json_schema",
      schema: REQUEST.jsonSchema.schema,
    });
  });

  it("passes the operation's schema through verbatim, and drops its name", async () => {
    // Anthropic's format takes no name; OpenAI's requires one. The adapter
    // translates rather than invents, so the name simply does not appear.
    const { body, raw } = await captureRequest();
    const format = (body.output_config as Record<string, unknown>).format as Record<
      string,
      unknown
    >;
    expect(format.schema).toEqual(REQUEST.jsonSchema.schema);
    expect(JSON.stringify(format.schema)).toContain(SCHEMA_PROPERTY);
    expect(format).not.toHaveProperty("name");
    expect(raw).not.toContain(SCHEMA_NAME);
  });

  it("sends the OPERATION's output ceiling, which Anthropic requires", async () => {
    // AI-MULTI-PROVIDER-001C replaced the 001B flat adapter constant with a
    // number the caller supplies. The adapter names no ceiling of its own, so
    // it cannot have an opinion about which Edge Function called it.
    const { body } = await captureRequest();
    expect(body.max_tokens).toBe(4096);
    for (const maxOutputTokens of [4096, 8192]) {
      const built = buildAnthropicRequestBody(MODEL, REQUEST, {
        reasoning: { kind: "level", level: "medium" },
        maxOutputTokens,
      });
      expect(built.max_tokens).toBe(maxOutputTokens);
    }
  });

  it("pins the whole envelope: these six keys and no others", async () => {
    const { body } = await captureRequest();
    expect(Object.keys(body).sort()).toEqual([
      "max_tokens",
      "messages",
      "model",
      "output_config",
      "system",
      // AI-MULTI-PROVIDER-001C: PaperLume's explicit thinking configuration.
      "thinking",
    ]);
  });

  it.each([
    // Sonnet 5 returns 400 for a non-default sampling parameter, and PaperLume
    // sets none anywhere.
    "temperature",
    "top_p",
    "top_k",
    // Not an agent call.
    "tools",
    "tool_choice",
    // Prompt caching is deliberately out of 001B's scope.
    "cache_control",
    // No user-identifying field of any kind.
    "metadata",
    "user",
    "user_id",
    // Not a streaming or tiered call.
    "stream",
    "service_tier",
    "stop_sequences",
  ])("never sends %s", async (key) => {
    const { body } = await captureRequest();
    expect(body).not.toHaveProperty(key);
  });

  it("never sends a manual thinking budget", async () => {
    // `thinking: {type: "enabled", budget_tokens: N}` is a documented 400 on
    // Sonnet 5, and a token budget would be a second, drifting expression of a
    // policy the catalog already states in words.
    const { raw } = await captureRequest();
    for (const term of ["budget_tokens", '"enabled"', "interleaved"]) {
      expect(raw).not.toContain(term);
    }
  });

  it("builds the same body through the exported helper as it sends", async () => {
    const { body } = await captureRequest();
    expect(buildAnthropicRequestBody(MODEL, REQUEST, POLICY)).toEqual(body);
    expect(String(buildAnthropicRequestInit(MODEL, REQUEST, POLICY, API_KEY).body)).toBe(
      JSON.stringify(body),
    );
  });

  // ── PaperLume's explicit reasoning mapping — AI-MULTI-PROVIDER-001C (C41) ──

  it("declares exactly the six levels Anthropic can express, in its order", () => {
    expect(ANTHROPIC_AI_PROVIDER_ADAPTER.reasoningLevels).toEqual([
      "off",
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ]);
    expect(ANTHROPIC_REASONING_LEVELS).toEqual(ANTHROPIC_AI_PROVIDER_ADAPTER.reasoningLevels);
  });

  it("refuses the two canonical levels Anthropic does not have", () => {
    // `minimal` is Google's and `none` is OpenAI's. Both are real canonical
    // values and neither is an Anthropic effort — sending either would be a 400.
    expect(ANTHROPIC_AI_PROVIDER_ADAPTER.supportsReasoningLevel("minimal")).toBe(false);
    expect(ANTHROPIC_AI_PROVIDER_ADAPTER.supportsReasoningLevel("none")).toBe(false);
    for (const level of ["off", "low", "medium", "high", "xhigh", "max"] as const) {
      expect(ANTHROPIC_AI_PROVIDER_ADAPTER.supportsReasoningLevel(level)).toBe(true);
    }
  });

  it("maps `off` to DISABLED thinking at the lowest effort", async () => {
    // Two controls, both stated. Disabling thinking without lowering effort
    // would turn thinking off while silently keeping Anthropic's `high` default
    // output policy — the opposite of what a user choosing "Off" asked for. The
    // lowest effort is also the safe pairing: Anthropic documents disabled
    // thinking at `xhigh`/`max` as a 400 on Claude Opus 5 and later models.
    const { body } = await captureRequest(REQUEST, MODEL, {
      reasoning: { kind: "level", level: "off" },
      maxOutputTokens: 4096,
    });
    expect(body.thinking).toEqual({ type: "disabled" });
    expect((body.output_config as Record<string, unknown>).effort).toBe("low");
  });

  it.each([
    ["low"],
    ["medium"],
    ["high"],
    ["xhigh"],
    ["max"],
  ] as const)("maps `%s` to ADAPTIVE thinking at that exact effort", async (level) => {
    const { body } = await captureRequest(REQUEST, MODEL, {
      reasoning: { kind: "level", level },
      maxOutputTokens: 4096,
    });
    expect(body.thinking).toEqual({ type: "adaptive" });
    expect((body.output_config as Record<string, unknown>).effort).toBe(level);
  });

  it("states `thinking` explicitly even where it matches Sonnet 5's default", async () => {
    // The whole of C41 in one assertion. Sonnet 5 runs adaptive thinking by
    // default, so omitting the key would produce the same behaviour TODAY — and
    // would make PaperLume's product policy a function of Anthropic's release
    // notes the day that default moves.
    const { body } = await captureRequest(REQUEST, MODEL, {
      reasoning: { kind: "level", level: "high" },
      maxOutputTokens: 4096,
    });
    expect(body).toHaveProperty("thinking");
    expect(body.thinking).toEqual({ type: "adaptive" });
    expect((body.output_config as Record<string, unknown>).effort).toBe("high");
  });

  it("keeps the structured-output format ALONGSIDE effort, never overwritten", async () => {
    // `output_config` carries both. Setting effort by replacing the object
    // would silently drop structured output, and the operations' parsers would
    // then be the only thing between a prose answer and the user.
    for (const level of ["off", "low", "medium", "high", "xhigh", "max"] as const) {
      const { body } = await captureRequest(REQUEST, MODEL, {
        reasoning: { kind: "level", level },
        maxOutputTokens: 4096,
      });
      const outputConfig = body.output_config as Record<string, unknown>;
      expect(Object.keys(outputConfig).sort()).toEqual(["effort", "format"]);
      expect(outputConfig.format).toEqual({
        type: "json_schema",
        schema: REQUEST.jsonSchema.schema,
      });
    }
  });

  it("sends NEITHER thinking NOR effort on the provider-default fallback", async () => {
    // The fail-open path for unusable policy metadata. The output contract and
    // the safety ceiling still go — neither of them is reasoning policy.
    const { body, raw } = await captureRequest(REQUEST, MODEL, PROVIDER_DEFAULT_POLICY);
    expect(body).not.toHaveProperty("thinking");
    expect(body.output_config).toEqual({
      format: { type: "json_schema", schema: REQUEST.jsonSchema.schema },
    });
    expect(raw).not.toContain("effort");
    expect(raw).not.toContain("adaptive");
    expect(body.max_tokens).toBe(4096);
  });

  it("adds no sampling, cache, tool or identity field at any reasoning level", async () => {
    for (const level of ["off", "low", "medium", "high", "xhigh", "max"] as const) {
      const { body } = await captureRequest(REQUEST, MODEL, {
        reasoning: { kind: "level", level },
        maxOutputTokens: 8192,
      });
      for (const key of [
        "temperature",
        "top_p",
        "top_k",
        "tools",
        "tool_choice",
        "cache_control",
        "metadata",
        "user",
        "user_id",
        "stream",
        "service_tier",
      ]) {
        expect(body).not.toHaveProperty(key);
      }
      expect(body.max_tokens).toBe(8192);
    }
  });

  it("uses only the injected fetch, never a global one", async () => {
    const globalFetch = vi.spyOn(globalThis, "fetch");
    const harness = makeHarness([anthropicOk([textBlock("{}")])]);
    await generate(harness);
    expect(globalFetch).not.toHaveBeenCalled();
    expect(harness.fetchImpl).toHaveBeenCalledTimes(1);
    globalFetch.mockRestore();
  });
});

// ── 3. Transport policy ───────────────────────────────────────────────────

describe("this adapter's own transport policy", () => {
  it("makes exactly ONE attempt and never sleeps a backoff", async () => {
    const harness = makeHarness([
      new Response("busy", { status: 429, headers: { "Retry-After": "1" } }),
    ]);
    const result = await generate(harness);
    expect(harness.fetchImpl).toHaveBeenCalledTimes(1);
    expect(harness.sleeps).toEqual([]);
    expect(result).toEqual({ ok: false, kind: "http", status: 429, attempts: 1, usage: NO_USAGE });
    expect(ANTHROPIC_PROVIDER_ATTEMPTS).toBe(1);
  });

  it("applies its OWN timeout, not the Gemini transport's", async () => {
    const harness = makeHarness([anthropicOk([textBlock("{}")])]);
    await generate(harness);
    expect(harness.signalTimeouts).toEqual([ANTHROPIC_PROVIDER_TIMEOUT_MS]);
    expect(ANTHROPIC_PROVIDER_TIMEOUT_MS).toBe(60_000);
    // C39: a second provider's transport constants are not inherited, and C46's
    // permanent 90 s / zero-retry Gemini policy is explicitly Gemini-specific.
    expect(ANTHROPIC_PROVIDER_TIMEOUT_MS).not.toBe(GEMINI_PROVIDER_TIMEOUT_MS);
  });

  it("passes the timeout signal to fetch", async () => {
    const harness = makeHarness([anthropicOk([textBlock("{}")])]);
    await generate(harness);
    const [, init] = harness.fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.signal).toBeDefined();
  });

  it("stays inside the documented Supabase Edge request envelope", () => {
    // One attempt at the ceiling above is the worst case, and it must leave
    // room inside the 150 s hosted-function limit.
    expect(ANTHROPIC_PROVIDER_TIMEOUT_MS * ANTHROPIC_PROVIDER_ATTEMPTS).toBeLessThan(150_000);
  });
});

// ── 4. Reading the response ───────────────────────────────────────────────

describe("extracting the generated text", () => {
  it("returns the text of a single text block", async () => {
    const harness = makeHarness([anthropicOk([textBlock('{"tldr":"x"}')])]);
    expect(await generate(harness)).toEqual({ ok: true, text: '{"tldr":"x"}', attempts: 1, usage: FIXTURE_USAGE });
  });

  it("concatenates multiple text blocks in the order returned", async () => {
    const harness = makeHarness([
      anthropicOk([textBlock('{"a":'), textBlock('1,"b":'), textBlock("2}")]),
    ]);
    expect(await generate(harness)).toEqual({
      ok: true,
      text: '{"a":1,"b":2}',
      attempts: 1,
      usage: FIXTURE_USAGE,
    });
  });

  it("ignores a thinking block BEFORE the text — Sonnet 5's default shape", async () => {
    const harness = makeHarness([
      anthropicOk([
        { type: "thinking", thinking: "LEAKED-REASONING", signature: "sig" },
        textBlock('{"ok":true}'),
      ]),
    ]);
    const result = await generate(harness);
    expect(result).toEqual({ ok: true, text: '{"ok":true}', attempts: 1, usage: FIXTURE_USAGE });
    expect(JSON.stringify(result)).not.toContain("LEAKED-REASONING");
  });

  it("ignores a thinking block AFTER the text too", async () => {
    const harness = makeHarness([
      anthropicOk([
        textBlock('{"ok":true}'),
        { type: "thinking", thinking: "LEAKED-REASONING", signature: "sig" },
      ]),
    ]);
    const result = await generate(harness);
    expect(result).toEqual({ ok: true, text: '{"ok":true}', attempts: 1, usage: FIXTURE_USAGE });
    expect(JSON.stringify(result)).not.toContain("LEAKED-REASONING");
  });

  it("ignores thinking blocks interleaved between text blocks", async () => {
    const harness = makeHarness([
      anthropicOk([
        { type: "thinking", thinking: "LEAKED-A", signature: "s" },
        textBlock('{"a":'),
        { type: "redacted_thinking", data: "LEAKED-B" },
        textBlock("1}"),
      ]),
    ]);
    const result = await generate(harness);
    expect(result).toEqual({ ok: true, text: '{"a":1}', attempts: 1, usage: FIXTURE_USAGE });
    expect(JSON.stringify(result)).not.toContain("LEAKED-");
  });

  it("ignores every other block kind, including ones that do not exist yet", async () => {
    const harness = makeHarness([
      anthropicOk([
        { type: "tool_use", id: "t", name: "n", input: { LEAKED: 1 } },
        { type: "some_future_block", text: "LEAKED-FUTURE" },
        textBlock("real"),
      ]),
    ]);
    const result = await generate(harness);
    // The future block carries a `text` field and is STILL ignored: the filter
    // is on `type`, not on the presence of a text-shaped property.
    expect(result).toEqual({ ok: true, text: "real", attempts: 1, usage: FIXTURE_USAGE });
    expect(JSON.stringify(result)).not.toContain("LEAKED");
  });

  it("returns the text exactly as sent — no trimming, unwrapping or repair", async () => {
    const raw = '  ```json\n{"tldr":"x"}\n```  ';
    const harness = makeHarness([anthropicOk([textBlock(raw)])]);
    expect(await generate(harness)).toEqual({ ok: true, text: raw, attempts: 1, usage: FIXTURE_USAGE });
  });

  it("hands back whitespace-only text rather than judging it empty", async () => {
    // Same contract as the Google adapter: whether a blank answer is usable is
    // the operation's judgement, not the adapter's.
    const harness = makeHarness([anthropicOk([textBlock("   ")])]);
    expect(await generate(harness)).toEqual({ ok: true, text: "   ", attempts: 1, usage: FIXTURE_USAGE });
  });

  it("reads the envelope structurally, through the exported helper", () => {
    expect(extractAnthropicText({ content: [textBlock("a"), textBlock("b")] })).toBe("ab");
    expect(extractAnthropicText({ content: [textBlock("")] })).toBeNull();
    expect(extractAnthropicText({ content: [] })).toBeNull();
    expect(extractAnthropicText({ content: [{ type: "text", text: 42 }] })).toBeNull();
    // Not an envelope at all.
    expect(extractAnthropicText({})).toBeUndefined();
    expect(extractAnthropicText({ content: "not an array" })).toBeUndefined();
    expect(extractAnthropicText(null)).toBeUndefined();
    expect(extractAnthropicText([])).toBeUndefined();
    expect(extractAnthropicText("string")).toBeUndefined();
  });
});

// ── 5. Failure normalization ──────────────────────────────────────────────

describe("normalizing provider failures", () => {
  it.each([400, 401, 403, 404, 413, 429, 500, 503, 529])(
    "reports HTTP %s as kind=http with the status and nothing else",
    async (status) => {
      const harness = makeHarness([
        new Response(JSON.stringify({ error: { message: "PROVIDER-ERROR-BODY" } }), { status }),
      ]);
      const result = await generate(harness);
      expect(result).toEqual({ ok: false, kind: "http", status, attempts: 1, usage: NO_USAGE });
      expect(JSON.stringify(result)).not.toContain("PROVIDER-ERROR-BODY");
    },
  );

  it("normalizes a network failure", async () => {
    const harness = makeHarness([new TypeError("fetch failed for https://api.anthropic.com")]);
    expect(await generate(harness)).toEqual({ ok: false, kind: "network", attempts: 1, usage: NO_USAGE });
  });

  it("normalizes a timeout, and keeps it distinct from a network failure", async () => {
    const aborted = new AbortController();
    aborted.abort();
    const timeoutError = Object.assign(new Error("aborted"), { name: "TimeoutError" });
    const harness = makeHarness([timeoutError]);
    expect(await generate(harness)).toEqual({ ok: false, kind: "timeout", attempts: 1, usage: NO_USAGE });
  });

  it("treats an AbortError raised on OUR aborted signal as a timeout", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = vi.fn(async () => {
      throw Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
    });
    const result = await ANTHROPIC_AI_PROVIDER_ADAPTER.generate(MODEL, REQUEST, POLICY, {
      apiKey: API_KEY,
      label: "test-op",
      fetchImpl: fetchImpl as unknown as AiProviderCallDeps["fetchImpl"],
      sleep: async () => {},
      createTimeoutSignal: () => controller.signal,
    });
    expect(result).toEqual({ ok: false, kind: "timeout", attempts: 1, usage: NO_USAGE });
  });

  it("reports a 2xx whose body is not JSON as unreadable, not as empty", async () => {
    const harness = makeHarness([
      new Response("<html>PROVIDER-HTML-BODY</html>", { status: 200 }),
    ]);
    const result = await generate(harness);
    expect(result).toEqual({ ok: false, kind: "unreadable_response", attempts: 1, usage: NO_USAGE });
    expect(JSON.stringify(result)).not.toContain("PROVIDER-HTML-BODY");
  });

  it.each([
    ["a JSON array", JSON.stringify([{ type: "text", text: "x" }])],
    ["a JSON string", JSON.stringify("just a string")],
    ["a JSON null", "null"],
    ["an object with no content", JSON.stringify({ stop_reason: "end_turn" })],
    ["content that is not an array", JSON.stringify({ content: { type: "text" } })],
  ])("reports %s as unreadable rather than empty", async (_label, body) => {
    const harness = makeHarness([
      new Response(body, { status: 200, headers: { "Content-Type": "application/json" } }),
    ]);
    expect(await generate(harness)).toEqual({
      ok: false,
      kind: "unreadable_response",
      attempts: 1,
      usage: NO_USAGE,
    });
  });

  it("reports a missing or non-string stop_reason as unreadable", async () => {
    for (const stopReason of [null, 42 as unknown as string]) {
      const harness = makeHarness([
        stopReason === null
          ? anthropicOk([textBlock("x")], null)
          : new Response(JSON.stringify({ content: [textBlock("x")], stop_reason: 42 }), {
              status: 200,
            }),
      ]);
      expect(await generate(harness)).toEqual({
        ok: false,
        kind: "unreadable_response",
        attempts: 1,
        usage: NO_USAGE,
      });
    }
  });

  it("reports an empty content array as empty", async () => {
    const harness = makeHarness([anthropicOk([])]);
    expect(await generate(harness)).toEqual({ ok: false, kind: "empty", attempts: 1, usage: FIXTURE_USAGE });
  });

  it("reports content with no TEXT block as empty", async () => {
    const harness = makeHarness([
      anthropicOk([{ type: "thinking", thinking: "only reasoning", signature: "s" }]),
    ]);
    expect(await generate(harness)).toEqual({ ok: false, kind: "empty", attempts: 1, usage: FIXTURE_USAGE });
  });

  it("reports an empty-string text block as empty", async () => {
    const harness = makeHarness([anthropicOk([textBlock("")])]);
    expect(await generate(harness)).toEqual({ ok: false, kind: "empty", attempts: 1, usage: FIXTURE_USAGE });
  });

  it("never throws, whatever the provider does", async () => {
    const outcomes: Array<Response | Error> = [
      new Response("nope", { status: 500 }),
      new Response("{", { status: 200 }),
      new TypeError("boom"),
      anthropicOk([]),
      anthropicOk([textBlock("x")], "max_tokens"),
    ];
    for (const outcome of outcomes) {
      const harness = makeHarness([outcome]);
      await expect(generate(harness)).resolves.toBeDefined();
    }
  });
});

// ── 6. A generation the provider itself says did not finish ───────────────

describe("a 200 whose stop_reason is not end_turn", () => {
  it.each([
    // Our own 4096 ceiling truncated the answer. With adaptive thinking on by
    // default this is a REALISTIC outcome rather than a defensive edge case:
    // thinking and answer share that one ceiling, so a long thinking pass can
    // exhaust it before any usable text exists.
    ["max_tokens"],
    // A Sonnet 5 safeguard declined. Documented as HTTP 200, not an error.
    ["refusal"],
    // Impossible for this request shape, which sends neither. Still refused
    // rather than silently accepted.
    ["stop_sequence"],
    ["tool_use"],
    ["some_future_stop_reason"],
  ])("reports stop_reason=%s as incomplete_response", async (stopReason) => {
    const harness = makeHarness([anthropicOk([textBlock('{"tldr":"trunc')], stopReason)]);
    expect(await generate(harness)).toEqual({
      ok: false,
      kind: "incomplete_response",
      attempts: 1,
      usage: FIXTURE_USAGE,
    });
  });

  it("does NOT return the truncated text as a successful answer", async () => {
    const harness = makeHarness([
      anthropicOk([textBlock('{"tldr":"a half-written ans')], "max_tokens"),
    ]);
    const result = await generate(harness);
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain("half-written");
  });

  it("does NOT report it as empty, even when there is no text at all", async () => {
    // The distinction this kind exists for: "the model answered with nothing"
    // and "the model was cut off before answering" are different diagnoses.
    const harness = makeHarness([anthropicOk([], "max_tokens")]);
    expect(await generate(harness)).toEqual({
      ok: false,
      kind: "incomplete_response",
      attempts: 1,
      usage: FIXTURE_USAGE,
    });
  });

  it("leaks no stop_reason and no refusal text across the boundary", async () => {
    const harness = makeHarness([
      new Response(
        JSON.stringify({
          content: [{ type: "text", text: "REFUSAL-PROSE-ABOUT-THE-PROMPT" }],
          stop_reason: "refusal",
          stop_details: { type: "refusal", category: "cyber", explanation: "LEAKED-EXPLANATION" },
        }),
        { status: 200 },
      ),
    ]);
    const result = await generate(harness);
    const asText = JSON.stringify(result);
    expect(asText).not.toContain("REFUSAL-PROSE-ABOUT-THE-PROMPT");
    expect(asText).not.toContain("LEAKED-EXPLANATION");
    expect(asText).not.toContain("refusal");
    expect(asText).not.toContain("cyber");
  });
});

// ── 7. The privacy boundary ───────────────────────────────────────────────

describe("nothing provider-shaped or sensitive escapes", () => {
  const SENSITIVE = [
    API_KEY,
    SYSTEM_INSTRUCTION,
    USER_CONTENT,
    "SENTINEL",
    "api.anthropic.com",
    "x-api-key",
    "anthropic-version",
    "PROVIDER-ERROR-BODY",
  ];

  it("returns no provider body, header, URL or envelope on failure", async () => {
    const outcomes: Array<Response | Error> = [
      new Response(JSON.stringify({ error: { message: "PROVIDER-ERROR-BODY" } }), {
        status: 429,
        headers: { "retry-after": "30", "request-id": "req_LEAKED" },
      }),
      new Response("PROVIDER-ERROR-BODY", { status: 500 }),
      new Response("PROVIDER-ERROR-BODY", { status: 200 }),
      anthropicOk([]),
      anthropicOk([textBlock("x")], "max_tokens"),
      new TypeError(`failed to reach https://api.anthropic.com with ${API_KEY}`),
    ];
    for (const outcome of outcomes) {
      const harness = makeHarness([outcome]);
      const result = await generate(harness);
      expect(result.ok).toBe(false);
      const asText = JSON.stringify(result);
      for (const secret of SENSITIVE) expect(asText).not.toContain(secret);
      expect(asText).not.toContain("req_LEAKED");
      expect(asText).not.toContain("retry-after");
      // The bounded shape, and nothing else. `usage` joined it in
      // AI-MULTI-PROVIDER-001D, as the sanitized provider-neutral vocabulary —
      // never Anthropic's own usage object (asserted by `aiProviderUsage.test.ts`).
      expect(Object.keys(result).sort().join(",")).toMatch(
        /^(attempts,kind,ok,usage|attempts,kind,ok,status,usage)$/,
      );
    }
  });

  it("leaks nothing through a Project or Tag name in the prompt", async () => {
    // The Suggest payload is the operation's serialized taxonomy, so it is the
    // realistic carrier of user data into this module.
    const taxonomy = JSON.stringify({
      paper: { title: "PRIVATE-PAPER-TITLE", abstract: "PRIVATE-ABSTRACT" },
      existingProjects: [{ ref: "P1", name: "PRIVATE-PROJECT-NAME", alreadySelected: false }],
      existingTags: [{ ref: "T1", name: "PRIVATE-TAG-NAME", alreadySelected: false }],
    });
    const request: AiGenerationRequest = { ...REQUEST, userContent: taxonomy };
    const harness = makeHarness([new Response("nope", { status: 500 })]);
    const result = await generate(harness, request);
    const everythingReturned = JSON.stringify(result) + harness.warns.join("|");
    for (const secret of [
      "PRIVATE-PAPER-TITLE",
      "PRIVATE-ABSTRACT",
      "PRIVATE-PROJECT-NAME",
      "PRIVATE-TAG-NAME",
    ]) {
      expect(everythingReturned).not.toContain(secret);
    }
  });

  it("logs no key, prompt, paper content, URL or provider body", async () => {
    const outcomes: Array<Response | Error> = [
      new Response(JSON.stringify({ error: "PROVIDER-ERROR-BODY" }), { status: 429 }),
      new Response("PROVIDER-ERROR-BODY", { status: 500 }),
      new TypeError(`https://api.anthropic.com ${API_KEY}`),
    ];
    for (const outcome of outcomes) {
      const harness = makeHarness([outcome]);
      await generate(harness);
      for (const line of harness.warns) {
        for (const secret of SENSITIVE) expect(line).not.toContain(secret);
        // Bounded: a label, a coarse cause, a status, an attempt count.
        expect(line).toMatch(/^test-op provider_[a-z_]+(=\d+)? attempt=1 retry=0$/);
      }
    }
  });

  it("is silent when no logger is supplied", async () => {
    const fetchImpl = vi.fn(async () => new Response("x", { status: 500 }));
    const result = await ANTHROPIC_AI_PROVIDER_ADAPTER.generate(MODEL, REQUEST, POLICY, {
      apiKey: API_KEY,
      label: "test-op",
      fetchImpl: fetchImpl as unknown as AiProviderCallDeps["fetchImpl"],
      sleep: async () => {},
      createTimeoutSignal: () => new AbortController().signal,
    });
    expect(result.ok).toBe(false);
  });

  it("keeps operation semantics out: it returns text, never a parsed product shape", async () => {
    const harness = makeHarness([
      anthropicOk([textBlock('{"tldr":"t","studyType":"s","statisticalMethods":"m"}')]),
    ]);
    const result = await generate(harness);
    expect(result).toEqual({
      ok: true,
      text: '{"tldr":"t","studyType":"s","statisticalMethods":"m"}',
      attempts: 1,
      usage: FIXTURE_USAGE,
    });
    expect(result).not.toHaveProperty("tldr");
    expect(result).not.toHaveProperty("suggestions");
  });
});

// ── AI-MODEL-CATALOG-REFRESH-001A — the staged Claude 5.5 models ────────────
//
// Claude Sonnet 5.5 and Claude Opus 5.5 reject `thinking: {type: "disabled"}`
// at every effort level (Opus 5.5's thinking is always on; Sonnet 5.5's lowest
// setting is the Sonnet-only `between_tools` mode instead). Their catalog rows
// therefore list only `low … max`, and this adapter keeps `off` in its
// PROVIDER vocabulary solely because Claude Sonnet 5 — still selectable while
// the replacements are staged — legitimately uses it. The per-model authority
// is the catalog row; what this block pins is the exact body each staged level
// produces for each staged model, so no level the rows list can ever become a
// disabled or `between_tools` request.
describe("the staged Claude 5.5 models — AI-MODEL-CATALOG-REFRESH-001A", () => {
  const STAGED_CLAUDE = ["claude-sonnet-5-5", "claude-opus-5-5"] as const;
  const STAGED_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;

  it("still declares `off` at the provider level, for Claude Sonnet 5 only", () => {
    // Removing it now would break the model users can still select. Narrowing
    // this vocabulary is a Phase-D decision, taken after Sonnet 5 is retired.
    expect(ANTHROPIC_AI_PROVIDER_ADAPTER.supportsReasoningLevel("off")).toBe(true);
  });

  for (const providerModel of STAGED_CLAUDE) {
    it.each(STAGED_LEVELS.flatMap((level) => [[level, 4096], [level, 8192]] as const))(
      `${providerModel}: \`%s\` at a %d ceiling is adaptive thinking at exactly that effort`,
      async (level, maxOutputTokens) => {
        const { url, body, raw } = await captureRequest(
          REQUEST,
          { provider: ANTHROPIC_AI_PROVIDER, providerModel },
          { reasoning: { kind: "level", level }, maxOutputTokens },
        );
        expect(url).toBe(ANTHROPIC_MESSAGES_URL);
        // The WHOLE body, so nothing else can ride along at any level.
        expect(body).toEqual({
          model: providerModel,
          max_tokens: maxOutputTokens,
          system: SYSTEM_INSTRUCTION,
          messages: [{ role: "user", content: USER_CONTENT }],
          output_config: {
            format: { type: "json_schema", schema: REQUEST.jsonSchema.schema },
            effort: level,
          },
          thinking: { type: "adaptive" },
        });
        expect(raw).not.toContain("disabled");
        expect(raw).not.toContain("between_tools");
        expect(raw).not.toContain("budget_tokens");
      },
    );
  }

  it("reads a 5.5-shaped response: progress-update thinking first, answer text only", async () => {
    // On both 5.5 models every response can open with `thinking` blocks —
    // empty at the default `display: "omitted"`, or carrying progress text —
    // before the `text` block. None of it is the answer.
    const harness = makeHarness([
      anthropicOk([
        { type: "thinking", thinking: "", signature: "sig-1" },
        { type: "thinking", thinking: "SENTINEL-PROGRESS-UPDATE", signature: "sig-2" },
        textBlock('{"ok":true}'),
      ]),
    ]);
    const result = await generate(harness, REQUEST, {
      provider: ANTHROPIC_AI_PROVIDER,
      providerModel: "claude-opus-5-5",
    });
    expect(result).toMatchObject({ ok: true, text: '{"ok":true}', attempts: 1 });
    expect(JSON.stringify(result)).not.toContain("SENTINEL-PROGRESS-UPDATE");
  });

  it("treats a 5.5 refusal as an incomplete response, never as an answer", async () => {
    // Both 5.5 models decline in more categories than Sonnet 5. A refusal is a
    // 200 whose stop_reason is not `end_turn`, so it fails closed here.
    const harness = makeHarness([anthropicOk([textBlock("SENTINEL-REFUSAL-TEXT")], "refusal")]);
    const result = await generate(harness, REQUEST, {
      provider: ANTHROPIC_AI_PROVIDER,
      providerModel: "claude-sonnet-5-5",
    });
    expect(result).toMatchObject({ ok: false, kind: "incomplete_response", attempts: 1 });
    expect(JSON.stringify(result)).not.toContain("SENTINEL-REFUSAL-TEXT");
  });
});

// ── ANTHROPIC-MODEL-UPGRADE-001B — the staged Claude 5.6 models ─────────────
//
// Claude Sonnet 5.6 and Claude Opus 5.6 take the same request as the 5.5 models:
// adaptive thinking only, effort `low` … `max`, structured output through
// `output_config.format`. What is new is on the response side. A schema mismatch
// can end with `stop_reason: "schema_enforcement_failed"`, and Anthropic says to
// read JSON from the LAST `text` block because an earlier one can hold
// unfinished JSON. This block pins both, and pins that the models users can
// select today keep the joined reading they have always had.
describe("the staged Claude 5.6 models — ANTHROPIC-MODEL-UPGRADE-001B", () => {
  const CLAUDE_56 = ["claude-sonnet-5-6", "claude-opus-5-6"] as const;
  const LEVELS_56 = ["low", "medium", "high", "xhigh", "max"] as const;
  const model = (providerModel: string): AnthropicAiProviderModel => ({
    provider: ANTHROPIC_AI_PROVIDER,
    providerModel,
  });
  const read = (providerModel: string, content: unknown[], stopReason: string | null = "end_turn") =>
    generate(makeHarness([anthropicOk(content, stopReason)]), REQUEST, model(providerModel));

  for (const providerModel of CLAUDE_56) {
    it.each(LEVELS_56.flatMap((level) => [[level, 4096], [level, 8192]] as const))(
      `${providerModel}: \`%s\` at a %d ceiling is adaptive thinking at exactly that effort`,
      async (level, maxOutputTokens) => {
        const { url, init, body, raw } = await captureRequest(REQUEST, model(providerModel), {
          reasoning: { kind: "level", level },
          maxOutputTokens,
        });
        expect(url).toBe(ANTHROPIC_MESSAGES_URL);
        expect(init.headers).toEqual({
          "Content-Type": "application/json",
          "x-api-key": API_KEY,
          "anthropic-version": "2023-06-01",
        });
        // The WHOLE body, so nothing else can ride along at any level.
        expect(body).toEqual({
          model: providerModel,
          max_tokens: maxOutputTokens,
          system: SYSTEM_INSTRUCTION,
          messages: [{ role: "user", content: USER_CONTENT }],
          output_config: {
            format: { type: "json_schema", schema: REQUEST.jsonSchema.schema },
            effort: level,
          },
          thinking: { type: "adaptive" },
        });
        for (const absent of ["disabled", "between_tools", "budget_tokens", "inference_geo", "fallbacks", "metadata"]) {
          expect(raw).not.toContain(absent);
        }
      },
    );

    it(`${providerModel}: the provider-default fallback sends neither thinking nor effort`, async () => {
      const { body } = await captureRequest(REQUEST, model(providerModel), {
        reasoning: { kind: "provider_default" },
        maxOutputTokens: 8192,
      });
      expect(body).toEqual({
        model: providerModel,
        max_tokens: 8192,
        system: SYSTEM_INSTRUCTION,
        messages: [{ role: "user", content: USER_CONTENT }],
        output_config: { format: { type: "json_schema", schema: REQUEST.jsonSchema.schema } },
      });
    });
  }

  describe("reading the answer from the last text block", () => {
    it.each(CLAUDE_56)("%s: a single text block is the answer, exactly as before", async (m) => {
      expect(await read(m, [{ type: "thinking", thinking: "", signature: "s" }, textBlock('{"tldr":"x"}')])).toEqual({
        ok: true,
        text: '{"tldr":"x"}',
        attempts: 1,
        usage: FIXTURE_USAGE,
      });
    });

    it.each(CLAUDE_56)("%s: unfinished JSON in an earlier block is never part of the answer", async (m) => {
      const result = await read(m, [
        { type: "thinking", thinking: "SENTINEL-THINKING", signature: "s1" },
        textBlock('{"tldr":"ABANDONED-PARTIAL'),
        { type: "thinking", thinking: "", signature: "s2" },
        textBlock('{"tldr":"done"}'),
      ]);
      expect(result).toEqual({ ok: true, text: '{"tldr":"done"}', attempts: 1, usage: FIXTURE_USAGE });
      expect(JSON.stringify(result)).not.toContain("ABANDONED-PARTIAL");
      expect(JSON.stringify(result)).not.toContain("SENTINEL-THINKING");
    });

    it.each(CLAUDE_56)("%s: thinking after the last text block does not move the answer", async (m) => {
      const result = await read(m, [
        textBlock('{"tldr":"first"}'),
        textBlock('{"tldr":"last"}'),
        { type: "thinking", thinking: "SENTINEL-AFTER", signature: "s" },
        { type: "some_future_block", text: "SENTINEL-FUTURE" },
      ]);
      expect(result).toMatchObject({ ok: true, text: '{"tldr":"last"}' });
      expect(JSON.stringify(result)).not.toContain("SENTINEL");
    });

    it.each(CLAUDE_56)("%s: an empty last text block is empty, even after a complete earlier one", async (m) => {
      const result = await read(m, [textBlock('{"tldr":"EARLIER-COMPLETE"}'), textBlock("")]);
      // Usage is still recorded: the generation was billed.
      expect(result).toEqual({ ok: false, kind: "empty", attempts: 1, usage: FIXTURE_USAGE });
      expect(JSON.stringify(result)).not.toContain("EARLIER-COMPLETE");
    });

    it.each(CLAUDE_56)("%s: a last text block whose text is not a string is empty", async (m) => {
      for (const text of [42, null, { value: "x" }, ["EARLIER"]]) {
        const result = await read(m, [textBlock('{"tldr":"EARLIER-COMPLETE"}'), { type: "text", text }]);
        expect(result).toEqual({ ok: false, kind: "empty", attempts: 1, usage: FIXTURE_USAGE });
        expect(JSON.stringify(result)).not.toContain("EARLIER");
      }
    });

    it.each(CLAUDE_56)("%s: no text block at all is empty", async (m) => {
      expect(await read(m, [{ type: "thinking", thinking: "x", signature: "s" }])).toEqual({
        ok: false,
        kind: "empty",
        attempts: 1,
        usage: FIXTURE_USAGE,
      });
    });

    it.each(CLAUDE_56)("%s: a malformed final answer is returned as sent, for the operation to reject", async (m) => {
      // The adapter does not judge JSON. A cut-off last block reaches the
      // operation, whose parser refuses it; the complete earlier block is
      // never substituted.
      const result = await read(m, [textBlock('{"tldr":"EARLIER-COMPLETE"}'), textBlock('{"tldr":')]);
      expect(result).toEqual({ ok: true, text: '{"tldr":', attempts: 1, usage: FIXTURE_USAGE });
      expect(() => JSON.parse('{"tldr":')).toThrow();
    });

    it("gives a model staged later the last-block reading too", async () => {
      expect(await read("claude-future-unheard-of", [textBlock('{"a":'), textBlock('{"a":1}')])).toMatchObject({
        ok: true,
        text: '{"a":1}',
      });
    });

    it.each(["claude-sonnet-5", "claude-sonnet-5-5", "claude-opus-5-5"])(
      "%s keeps the joined reading it has always had",
      async (m) => {
        expect(await read(m, [textBlock('{"a":'), { type: "thinking", thinking: "", signature: "s" }, textBlock("1}")])).toEqual({
          ok: true,
          text: '{"a":1}',
          attempts: 1,
          usage: FIXTURE_USAGE,
        });
        // And an empty last block does not hide an earlier one there, as before.
        expect(await read(m, [textBlock('{"a":1}'), textBlock("")])).toMatchObject({ ok: true, text: '{"a":1}' });
      },
    );

    it("reads the last block structurally, through the exported helper", () => {
      expect(extractAnthropicFinalText({ content: [textBlock("a"), textBlock("b")] })).toBe("b");
      expect(extractAnthropicFinalText({ content: [textBlock("a"), { type: "thinking", thinking: "t" }] })).toBe("a");
      expect(extractAnthropicFinalText({ content: [textBlock("a"), textBlock("")] })).toBeNull();
      expect(extractAnthropicFinalText({ content: [textBlock("a"), { type: "text", text: 42 }] })).toBeNull();
      expect(extractAnthropicFinalText({ content: [textBlock("a"), null, "x", 7] })).toBe("a");
      expect(extractAnthropicFinalText({ content: [] })).toBeNull();
      expect(extractAnthropicFinalText({ content: [textBlock("   ")] })).toBe("   ");
      // Not an envelope at all.
      expect(extractAnthropicFinalText({})).toBeUndefined();
      expect(extractAnthropicFinalText({ content: "not an array" })).toBeUndefined();
      expect(extractAnthropicFinalText(null)).toBeUndefined();
      expect(extractAnthropicFinalText([])).toBeUndefined();
      // The joined helper is unchanged.
      expect(extractAnthropicText({ content: [textBlock("a"), textBlock("b")] })).toBe("ab");
    });
  });

  describe("a 5.6 response that did not finish", () => {
    it.each([
      // Billed; content may be empty, or hold JSON that stops partway.
      ["schema_enforcement_failed", []],
      ["schema_enforcement_failed", [textBlock('{"tldr":"SENTINEL-PARTIAL')]],
      // The ceiling ran out, possibly while thinking.
      ["max_tokens", []],
      ["max_tokens", [{ type: "thinking", thinking: "", signature: "s" }, textBlock('{"tldr":"SENTINEL-TRUNC')]],
      ["refusal", [textBlock("SENTINEL-REFUSAL-PROSE")]],
    ])("%s is incomplete_response with its billed usage, and no text", async (stopReason, content) => {
      for (const m of CLAUDE_56) {
        const harness = makeHarness([anthropicOk(content, stopReason)]);
        const result = await generate(harness, REQUEST, model(m));
        expect(result).toEqual({ ok: false, kind: "incomplete_response", attempts: 1, usage: FIXTURE_USAGE });
        expect(JSON.stringify(result)).not.toContain("SENTINEL");
        expect(JSON.stringify(result)).not.toContain(stopReason);
        expect(harness.warns).toEqual([
          `test-op provider_incomplete_response stop_reason=${stopReason}${
            stopReason === "refusal" ? " refusal_category=null" : ""
          } attempt=1 retry=0`,
        ]);
      }
    });
  });
});

describe("the bounded stop-reason log — ANTHROPIC-MODEL-UPGRADE-001B", () => {
  const BOUNDED_LINE =
    /^test-op provider_incomplete_response stop_reason=(max_tokens|refusal|schema_enforcement_failed|pause_turn|stop_sequence|tool_use|model_context_window_exceeded|other)( refusal_category=(cyber|cryptanalysis|bio|frontier_llm|reasoning_extraction|general_harms|null|other))? attempt=1 retry=0$/;

  /** One 200 with this stop reason and stop_details, on a 5.6 model; returns the warn lines. */
  async function logsFor(stopReason: string, stopDetails?: unknown) {
    const body: Record<string, unknown> = {
      content: [textBlock("SENTINEL-CONTENT")],
      stop_reason: stopReason,
      usage: { input_tokens: 10, output_tokens: 20 },
    };
    if (stopDetails !== undefined) body.stop_details = stopDetails;
    const harness = makeHarness([new Response(JSON.stringify(body), { status: 200 })]);
    const result = await generate(harness, REQUEST, { provider: ANTHROPIC_AI_PROVIDER, providerModel: "claude-opus-5-6" });
    expect(result).toMatchObject({ ok: false, kind: "incomplete_response" });
    for (const line of harness.warns) {
      expect(line).toMatch(BOUNDED_LINE);
      expect(line).not.toContain("SENTINEL");
    }
    return harness.warns;
  }

  it.each([
    "max_tokens",
    "schema_enforcement_failed",
    "pause_turn",
    "stop_sequence",
    "tool_use",
    "model_context_window_exceeded",
  ])("names %s as itself", async (stopReason) => {
    expect(await logsFor(stopReason)).toEqual([
      `test-op provider_incomplete_response stop_reason=${stopReason} attempt=1 retry=0`,
    ]);
  });

  it.each([
    "server_timeout",
    "some_future_stop_reason",
    "SCHEMA_ENFORCEMENT_FAILED",
    "max_tokens ",
    "refusal\nSENTINEL-INJECTED-LINE",
    "SENTINEL user@example.com 11111111-2222-4333-8444-555555555555",
    "x".repeat(500),
    "constructor",
    "__proto__",
  ])("logs the stop reason %j as other", async (stopReason) => {
    expect(await logsFor(stopReason)).toEqual(["test-op provider_incomplete_response stop_reason=other attempt=1 retry=0"]);
  });

  it.each(["cyber", "cryptanalysis", "bio", "frontier_llm", "reasoning_extraction", "general_harms"])(
    "names the refusal category %s as itself, and never the explanation",
    async (category) => {
      const lines = await logsFor("refusal", { type: "refusal", category, explanation: "SENTINEL-EXPLANATION" });
      expect(lines).toEqual([
        `test-op provider_incomplete_response stop_reason=refusal refusal_category=${category} attempt=1 retry=0`,
      ]);
    },
  );

  it.each([
    ["no stop_details", undefined],
    ["null stop_details", null],
    ["a null category", { type: "refusal", category: null }],
    ["no category", { type: "refusal" }],
  ])("logs a refusal with %s as category null", async (_label, details) => {
    expect(await logsFor("refusal", details)).toEqual([
      "test-op provider_incomplete_response stop_reason=refusal refusal_category=null attempt=1 retry=0",
    ]);
  });

  it.each([
    ["an unknown category", { category: "novel_category" }],
    ["a category in another case", { category: "CYBER" }],
    ["a numeric category", { category: 42 }],
    ["a category naming a prototype key", { category: "__proto__" }],
    ["a category carrying text", { category: "bio SENTINEL-INJECTED" }],
    ["details that are a string", "SENTINEL-DETAILS"],
    ["details that are an array", ["cyber"]],
  ])("logs a refusal with %s as category other", async (_label, details) => {
    expect(await logsFor("refusal", details)).toEqual([
      "test-op provider_incomplete_response stop_reason=refusal refusal_category=other attempt=1 retry=0",
    ]);
  });

  it("adds no category to a reason that is not a refusal", async () => {
    expect(await logsFor("max_tokens", { type: "refusal", category: "cyber" })).toEqual([
      "test-op provider_incomplete_response stop_reason=max_tokens attempt=1 retry=0",
    ]);
  });

  it("logs nothing for a completed answer", async () => {
    const harness = makeHarness([anthropicOk([textBlock("{}")])]);
    await generate(harness, REQUEST, { provider: ANTHROPIC_AI_PROVIDER, providerModel: "claude-sonnet-5-6" });
    expect(harness.warns).toEqual([]);
  });

  it("logs the same bounded line for the models users can select today", async () => {
    for (const providerModel of ["claude-sonnet-5-5", "claude-opus-5-5"]) {
      const harness = makeHarness([anthropicOk([textBlock("SENTINEL")], "max_tokens")]);
      const result = await generate(harness, REQUEST, { provider: ANTHROPIC_AI_PROVIDER, providerModel });
      // The returned result is exactly what it was before the log line existed.
      expect(result).toEqual({ ok: false, kind: "incomplete_response", attempts: 1, usage: FIXTURE_USAGE });
      expect(harness.warns).toEqual(["test-op provider_incomplete_response stop_reason=max_tokens attempt=1 retry=0"]);
    }
  });

  it("maps values through the exported helpers the same way", () => {
    expect(boundedAnthropicStopReason("schema_enforcement_failed")).toBe("schema_enforcement_failed");
    expect(boundedAnthropicStopReason("end_turn")).toBe("other");
    expect(boundedAnthropicRefusalCategory({ stop_details: { category: "bio" } })).toBe("bio");
    expect(boundedAnthropicRefusalCategory({})).toBe("null");
    expect(boundedAnthropicRefusalCategory({ stop_details: { category: "toString" } })).toBe("other");
  });
});
