// @vitest-environment node
//
// Node, not jsdom: the shipped function uses `Request`, `Response` and
// `AbortSignal.timeout` exactly as Deno provides them.
//
// GEMINI-MODEL-UPGRADE-001A, GEMINI-HYDROGEN-ONLY-001D — analyze-paper
// EXECUTED against Gemini Hydrogen, at each step of the Hydrogen-only rollout.
//
// The same arrangement as `claude56MaxCeiling.test.ts`: the one remote import
// (`createClient`) is replaced with a fake that hands back a caller-scoped
// client for the anon key and an elevated client for the platform secret key,
// `Deno` is stubbed with `serve` and `env.get`, and the real request path runs
// end to end — auth, model selection against a catalog fixture, the reasoning
// policy, quota consumption, the real Google adapter against a stubbed `fetch`,
// parsing, telemetry and refund. Nothing is contacted.
//
// The catalog fixture can be put in either of the two states the migrations
// produce — STAGED (Flash open, Helium and Hydrogen enabled but not offered)
// and CUT OVER (Hydrogen open; Helium and Flash retired) — and `GEMINI_MODEL`
// can be set per test, because the function reads it per request. So the
// runbook's order is exercised, not just described:
//
//   1. new code deployed, GEMINI_MODEL still `gemini-3.5-flash`, catalog staged:
//      Flash traffic is sent exactly the bytes it always was, and the canary
//      reaches staged Hydrogen through an operator-written preference;
//   2. GEMINI_MODEL set to `gemini-4-hydrogen`: the system default moves, with
//      the Gemini 4 request and Hydrogen's Automatic level;
//   3. catalog cut over: a Flash preference nobody moved falls back to Hydrogen,
//      and so does a preference on the retired Helium row — Helium is never
//      called (001D abandoned it).
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";

const USER_ID = "11111111-2222-4333-8444-555555555555";
const SUPABASE_URL = "https://project.supabase.test";
const ANON_KEY = "anon-key-test";
const SECRET_KEY = "sb_secret_test_value";
const GEMINI_KEY = "SENTINEL-GEMINI-KEY";
const AUTH_HEADER = "Bearer caller-jwt";
const ANSWER = '{"tldr":"SENTINEL TLDR","studyType":"RCT","statisticalMethods":"ANOVA"}';
const THOUGHT = "SENTINEL-MODEL-THOUGHT";

type Call = { fn: string; args: Record<string, unknown> };

interface CatalogRow {
  id: string;
  provider: string;
  provider_model: string;
  enabled: boolean;
  selectable: boolean;
  reasoning_levels: readonly string[];
  auto_analyze_reasoning_level: string;
  auto_suggest_reasoning_level: string;
}

const row = (
  model: string,
  open: boolean,
  enabled: boolean,
  levels: readonly string[],
  autoAnalyze: string,
): CatalogRow => ({
  id: `google/${model}`,
  provider: "google",
  provider_model: model,
  enabled,
  selectable: open,
  reasoning_levels: levels,
  auto_analyze_reasoning_level: autoAnalyze,
  auto_suggest_reasoning_level: "medium",
});

const FLASH_A = ["minimal", "low", "medium", "high"] as const;
const FLASH_B = ["low", "medium", "high"] as const;
const HELIUM_LEVELS = ["minimal", "low", "medium", "high", "xhigh"] as const;
const HYDROGEN_LEVELS = ["low", "medium", "high", "xhigh"] as const;

/** After the staging migration: the Flash rows open, the new rows enabled but not offered. */
const STAGED: readonly CatalogRow[] = [
  row("gemini-3.5-flash", true, true, FLASH_A, "minimal"),
  row("gemini-3.6-flash", true, true, FLASH_A, "minimal"),
  row("gemini-3.7-flash", true, true, FLASH_B, "low"),
  row("gemini-3.8-flash", true, true, FLASH_B, "low"),
  row("gemini-helium", false, true, HELIUM_LEVELS, "minimal"),
  row("gemini-4-hydrogen", false, true, HYDROGEN_LEVELS, "low"),
];

/** After the cutover migration: Hydrogen open; Helium and the Flash rows retired in place. */
const CUT_OVER: readonly CatalogRow[] = [
  row("gemini-4-hydrogen", true, true, HYDROGEN_LEVELS, "low"),
  row("gemini-helium", false, false, HELIUM_LEVELS, "minimal"),
  row("gemini-3.5-flash", false, false, FLASH_A, "minimal"),
  row("gemini-3.6-flash", false, false, FLASH_A, "minimal"),
  row("gemini-3.7-flash", false, false, FLASH_B, "low"),
  row("gemini-3.8-flash", false, false, FLASH_B, "low"),
];

interface Scenario {
  catalog: readonly CatalogRow[];
  /** `null`: the caller has no saved preference. */
  modelId: string | null;
  level: string | null;
  provider: () => Response | Promise<Response>;
}

interface Recorder {
  callerRpc: Call[];
  callerViolations: string[];
  refundCalls: Call[];
  telemetryRows: Array<Record<string, unknown>>;
  providerRequests: Array<{ url: string; body: Record<string, unknown>; raw: string; headers: Record<string, string> }>;
  logs: string[];
}

const state: { scenario: Scenario; rec: Recorder } = {
  scenario: undefined as unknown as Scenario,
  rec: undefined as unknown as Recorder,
};

const freshRecorder = (): Recorder => ({
  callerRpc: [],
  callerViolations: [],
  refundCalls: [],
  telemetryRows: [],
  providerRequests: [],
  logs: [],
});

function fakeCallerClient() {
  return {
    auth: { getUser: async () => ({ data: { user: { id: USER_ID } }, error: null }) },
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const builder = {
        select: () => builder,
        eq(column: string, value: unknown) {
          filters[column] = value;
          return builder;
        },
        async maybeSingle() {
          if (table === "user_ai_preferences") {
            return {
              data:
                state.scenario.modelId === null
                  ? null
                  : { preferred_model_id: state.scenario.modelId, preferred_reasoning_level: state.scenario.level },
              error: null,
            };
          }
          if (table !== "ai_model_catalog") return { data: null, error: null };
          const found = state.scenario.catalog.find((r) =>
            Object.entries(filters).every(([k, v]) => r[k as keyof CatalogRow] === v),
          );
          return { data: found ? { ...found } : null, error: null };
        },
      };
      return builder;
    },
    rpc: (fn: string, args: Record<string, unknown>) => {
      state.rec.callerRpc.push({ fn, args });
      if (fn === "refund_ai_quota") {
        state.rec.callerViolations.push("caller-scoped refund_ai_quota");
        return Promise.resolve({ data: null, error: { code: "42501", message: "permission denied" } });
      }
      if (fn === "get_current_user_access") {
        return Promise.resolve({ data: [{ role: "user", can_select_ai_model: true }], error: null });
      }
      if (fn === "consume_ai_quota") {
        return Promise.resolve({
          data: [{ allowed: true, reason: "ok", plan: "pro", period_type: "month", used: 1, quota: 300, remaining: 299, reset_at: null }],
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: { message: `unexpected rpc ${fn}` } });
    },
  };
}

function fakeElevatedClient() {
  return {
    rpc: (fn: string, args: Record<string, unknown>) => {
      state.rec.refundCalls.push({ fn, args: { ...args } });
      return Promise.resolve({ error: null });
    },
    from: () => ({
      insert: (r: Record<string, unknown>) => {
        state.rec.telemetryRows.push(r);
        return Promise.resolve({ error: null });
      },
    }),
  };
}

vi.mock("https://esm.sh/@supabase/supabase-js@2", () => ({
  createClient: (_url: string, key: string) => (key === ANON_KEY ? fakeCallerClient() : fakeElevatedClient()),
}));

const ENV: Record<string, string | undefined> = {
  SUPABASE_URL,
  SUPABASE_ANON_KEY: ANON_KEY,
  GEMINI_API_KEY: GEMINI_KEY,
  GEMINI_MODEL: "gemini-4-hydrogen",
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRET_KEY }),
};

const USAGE = { promptTokenCount: 520, candidatesTokenCount: 60, thoughtsTokenCount: 8, totalTokenCount: 588 };

/** A Gemini 4 payload: a thought part, then the answer split across two parts. */
function gemini4Answer(finishReason: string | null = "STOP", text = ANSWER): Response {
  const candidate: Record<string, unknown> = {
    content: {
      role: "model",
      parts: [{ text: THOUGHT, thought: true }, { text: text.slice(0, 12) }, { text: text.slice(12), thoughtSignature: "c2ln" }],
    },
  };
  if (finishReason !== null) candidate.finishReason = finishReason;
  return new Response(JSON.stringify({ candidates: [candidate], usageMetadata: USAGE }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

/** The historical Flash payload: one part, no finish reason read. */
function flashAnswer(): Response {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: ANSWER }] } }] }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

let handler: (req: Request) => Promise<Response>;

beforeAll(async () => {
  state.scenario = { catalog: CUT_OVER, modelId: null, level: null, provider: () => gemini4Answer() };
  state.rec = freshRecorder();
  (globalThis as unknown as { Deno: unknown }).Deno = {
    serve: (h: (req: Request) => Promise<Response>) => {
      handler = h;
    },
    env: { get: (name: string) => ENV[name] },
  };
  await import("../index.ts");
  if (typeof handler !== "function") throw new Error("analyze-paper did not register a handler");
});

beforeEach(() => {
  state.rec = freshRecorder();
  ENV.GEMINI_MODEL = "gemini-4-hydrogen";
  vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
    const raw = String(init?.body ?? "");
    const headers = Object.fromEntries(new Headers(init?.headers ?? {}).entries());
    state.rec.providerRequests.push({ url: String(url), raw, body: JSON.parse(raw) as Record<string, unknown>, headers });
    return state.scenario.provider();
  });
  for (const level of ["log", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      state.rec.logs.push(args.map(String).join(" "));
    });
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function analyze(scenario: Scenario) {
  state.scenario = scenario;
  const response = await handler(
    new Request("https://edge.test/analyze-paper", {
      method: "POST",
      headers: { Authorization: AUTH_HEADER, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "SENTINEL TITLE", abstract: "SENTINEL ABSTRACT" }),
    }),
  );
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

const urlModel = (url: string) => new URL(url).pathname.split("/").pop();
const noSentinelInLogs = () => {
  for (const line of state.rec.logs) {
    expect(line).not.toContain("SENTINEL");
    expect(line).not.toContain(USER_ID);
  }
};

describe("analyze-paper on the system default Gemini Hydrogen", () => {
  it("sends Hydrogen its Automatic `low` request and parses the joined answer", async () => {
    const { status, body } = await analyze({ catalog: CUT_OVER, modelId: null, level: null, provider: () => gemini4Answer() });
    expect(status).toBe(200);
    expect(body).toEqual({ tldr: "SENTINEL TLDR", studyType: "RCT", statisticalMethods: "ANOVA" });

    expect(state.rec.providerRequests).toHaveLength(1);
    const [request] = state.rec.providerRequests;
    expect(urlModel(request.url)).toBe("gemini-4-hydrogen:generateContent");
    expect(request.headers["x-goog-api-key"]).toBe(GEMINI_KEY);
    expect(request.body.generationConfig).toEqual({
      responseMimeType: "application/json",
      maxOutputTokens: 32768,
      thinkingConfig: { thinkingLevel: "low" },
    });
    expect(request.body.cacheControl).toEqual({ mode: "OFF" });
    expect(request.raw).not.toContain('"minimal"');
    expect(state.rec.logs).toContain(
      "analyze-paper reasoning_policy operation=analyze source=automatic level=low max_output_tokens=32768",
    );
    expect(state.rec.refundCalls).toEqual([]);
    expect(state.rec.telemetryRows).toHaveLength(1);
    expect(state.rec.telemetryRows[0]).toMatchObject({
      provider: "google",
      provider_model: "gemini-4-hydrogen",
      model_selection_source: "system_default",
      reasoning_source: "automatic",
      resolved_reasoning_level: "low",
      provider_outcome: "completed",
      provider_attempts: 1,
      operation_outcome: "succeeded",
      input_tokens: 520,
      output_tokens: 68,
      reasoning_output_tokens: 8,
      price_record_id: "google/gemini-4-hydrogen@2026-12-24",
    });
    expect(JSON.stringify(body)).not.toContain(THOUGHT);
    for (const line of state.rec.logs) expect(line).not.toContain(THOUGHT);
  });

  it.each([[undefined], [""], ["   "]])(
    "falls back to Hydrogen when GEMINI_MODEL is %j — not to Helium, not to a floating alias",
    async (unset) => {
      ENV.GEMINI_MODEL = unset;
      const { status } = await analyze({ catalog: CUT_OVER, modelId: null, level: null, provider: () => gemini4Answer() });
      expect(status).toBe(200);
      expect(state.rec.providerRequests.map((r) => urlModel(r.url))).toEqual(["gemini-4-hydrogen:generateContent"]);
      expect(state.rec.providerRequests[0].body.generationConfig).toMatchObject({ thinkingConfig: { thinkingLevel: "low" } });
      expect(state.rec.providerRequests[0].raw).not.toContain("latest");
      expect(state.rec.providerRequests[0].raw).not.toContain("helium");
      expect(state.rec.telemetryRows[0]).toMatchObject({
        provider_model: "gemini-4-hydrogen",
        model_selection_source: "system_default",
      });
    },
  );

  it("fails a generation Google cut off at the ceiling and refunds the unit once", async () => {
    const { status, body } = await analyze({
      catalog: CUT_OVER,
      modelId: null,
      level: null,
      provider: () => gemini4Answer("MAX_TOKENS", '{"tldr":"SENTINEL PARTIAL'),
    });
    expect(status).toBe(500);
    expect(body).toMatchObject({ error: "analysis_unavailable", code: "malformed_response" });
    expect(JSON.stringify(body)).not.toContain("SENTINEL");
    expect(state.rec.providerRequests).toHaveLength(1);
    expect(state.rec.refundCalls).toEqual([{ fn: "refund_ai_quota", args: { p_user_id: USER_ID } }]);
    expect(state.rec.callerViolations).toEqual([]);
    // Google bills a MAX_TOKENS generation as usual, thinking included, so the
    // estimate is the ordinary one: 520 x $1.50/M + 68 x $7.50/M.
    expect(state.rec.telemetryRows[0]).toMatchObject({
      provider_model: "gemini-4-hydrogen",
      provider_outcome: "incomplete_response",
      operation_outcome: "failed",
      input_tokens: 520,
      output_tokens: 68,
      cost_status: "estimated",
      list_price_estimate_usd: "0.001290000000000",
      price_record_id: "google/gemini-4-hydrogen@2026-12-24",
    });
    expect(state.rec.logs).toContain("analyze-paper provider_incomplete_response finish_reason=MAX_TOKENS attempt=1 retry=0");
    expect(state.rec.logs).toContain("analyze-paper provider_failure class=malformed_response reason=provider_incomplete_response");
    noSentinelInLogs();
  });

  it("fails a generation with no finish reason rather than trusting its text", async () => {
    const { status } = await analyze({ catalog: CUT_OVER, modelId: null, level: null, provider: () => gemini4Answer(null) });
    expect(status).toBe(500);
    expect(state.rec.refundCalls).toHaveLength(1);
    expect(state.rec.logs).toContain("analyze-paper provider_incomplete_response finish_reason=absent attempt=1 retry=0");
  });

  it("fails and refunds a prompt Google blocked", async () => {
    const { status } = await analyze({
      catalog: CUT_OVER,
      modelId: null,
      level: null,
      provider: () =>
        new Response(JSON.stringify({ promptFeedback: { blockReason: "PROHIBITED_CONTENT" }, usageMetadata: { promptTokenCount: 520, totalTokenCount: 520 } }), {
          status: 200,
        }),
    });
    expect(status).toBe(500);
    expect(state.rec.refundCalls).toEqual([{ fn: "refund_ai_quota", args: { p_user_id: USER_ID } }]);
    expect(state.rec.logs).toContain(
      "analyze-paper provider_incomplete_response block_reason=PROHIBITED_CONTENT attempt=1 retry=0",
    );
    // Google bills nothing for a blocked prompt, though it reports the prompt's
    // count: the count is kept, and no amount is computed from it.
    expect(state.rec.telemetryRows).toHaveLength(1);
    expect(state.rec.telemetryRows[0]).toMatchObject({
      provider_model: "gemini-4-hydrogen",
      provider_outcome: "incomplete_response",
      operation_outcome: "failed",
      usage_status: "reported",
      input_tokens: 520,
      output_tokens: 0,
      cost_status: "unpriced",
      list_price_estimate_usd: null,
      price_record_id: null,
    });
    noSentinelInLogs();
  });

  it("fails, refunds and records a generation Google stopped for SAFETY with its tokens but no amount", async () => {
    const { status } = await analyze({ catalog: CUT_OVER, modelId: null, level: null, provider: () => gemini4Answer("SAFETY") });
    expect(status).toBe(500);
    expect(state.rec.providerRequests).toHaveLength(1);
    expect(state.rec.refundCalls).toEqual([{ fn: "refund_ai_quota", args: { p_user_id: USER_ID } }]);
    expect(state.rec.logs).toContain("analyze-paper provider_incomplete_response finish_reason=SAFETY attempt=1 retry=0");
    // Google bills a SAFETY stop for its input only — not the amount the
    // reported tokens would cost — so none is recorded.
    expect(state.rec.telemetryRows[0]).toMatchObject({
      provider_outcome: "incomplete_response",
      usage_status: "reported",
      input_tokens: 520,
      output_tokens: 68,
      reasoning_output_tokens: 8,
      cost_status: "unpriced",
      list_price_estimate_usd: null,
      price_record_id: null,
    });
    noSentinelInLogs();
  });
});

describe("analyze-paper on a saved Gemini Hydrogen preference", () => {
  it("runs Automatic at `low`, never `minimal`", async () => {
    await analyze({ catalog: CUT_OVER, modelId: "google/gemini-4-hydrogen", level: null, provider: () => gemini4Answer() });
    const [request] = state.rec.providerRequests;
    expect(urlModel(request.url)).toBe("gemini-4-hydrogen:generateContent");
    expect(request.body.generationConfig).toMatchObject({ maxOutputTokens: 32768, thinkingConfig: { thinkingLevel: "low" } });
  });

  it("honours a manual `xhigh` with the 65,536 ceiling", async () => {
    await analyze({ catalog: CUT_OVER, modelId: "google/gemini-4-hydrogen", level: "xhigh", provider: () => gemini4Answer() });
    expect(state.rec.providerRequests[0].body.generationConfig).toMatchObject({
      maxOutputTokens: 65536,
      thinkingConfig: { thinkingLevel: "xhigh" },
    });
  });

  it("runs a stale manual `minimal` at Hydrogen's Automatic level and says so", async () => {
    const { status } = await analyze({
      catalog: CUT_OVER,
      modelId: "google/gemini-4-hydrogen",
      level: "minimal",
      provider: () => gemini4Answer(),
    });
    expect(status).toBe(200);
    expect(state.rec.providerRequests[0].raw).not.toContain('"minimal"');
    expect(state.rec.providerRequests[0].body.generationConfig).toMatchObject({ thinkingConfig: { thinkingLevel: "low" } });
    expect(state.rec.logs.join("\n")).toContain("manual_level_unsupported");
  });
});

describe("analyze-paper at each step of the rollout", () => {
  it("step 1 — new code, GEMINI_MODEL still gemini-3.5-flash, catalog staged: Flash gets its historical bytes", async () => {
    ENV.GEMINI_MODEL = "gemini-3.5-flash";
    const { status } = await analyze({ catalog: STAGED, modelId: null, level: null, provider: flashAnswer });
    expect(status).toBe(200);
    const [request] = state.rec.providerRequests;
    expect(urlModel(request.url)).toBe("gemini-3.5-flash:generateContent");
    expect(Object.keys(request.body)).toEqual(["system_instruction", "contents", "generationConfig"]);
    expect(request.body.generationConfig).toEqual({
      responseMimeType: "application/json",
      thinkingConfig: { thinkingLevel: "minimal" },
    });
    expect(state.rec.telemetryRows[0]).toMatchObject({ provider_model: "gemini-3.5-flash", model_selection_source: "system_default" });
  });

  it("step 1 — a Flash preference saved before the change is still honoured while staged", async () => {
    ENV.GEMINI_MODEL = "gemini-3.5-flash";
    await analyze({ catalog: STAGED, modelId: "google/gemini-3.8-flash", level: "high", provider: flashAnswer });
    expect(urlModel(state.rec.providerRequests[0].url)).toBe("gemini-3.8-flash:generateContent");
    expect(state.rec.providerRequests[0].body.generationConfig).toEqual({
      responseMimeType: "application/json",
      thinkingConfig: { thinkingLevel: "high" },
    });
  });

  it("step 1 — the canary reaches staged Hydrogen through an operator-written preference, Automatic `low`", async () => {
    ENV.GEMINI_MODEL = "gemini-3.5-flash";
    const { status } = await analyze({ catalog: STAGED, modelId: "google/gemini-4-hydrogen", level: null, provider: () => gemini4Answer() });
    expect(status).toBe(200);
    expect(urlModel(state.rec.providerRequests[0].url)).toBe("gemini-4-hydrogen:generateContent");
    expect(state.rec.providerRequests[0].body.generationConfig).toMatchObject({
      maxOutputTokens: 32768,
      thinkingConfig: { thinkingLevel: "low" },
    });
    expect(state.rec.telemetryRows[0]).toMatchObject({
      provider_model: "gemini-4-hydrogen",
      model_selection_source: "user_preference",
      reasoning_source: "automatic",
      resolved_reasoning_level: "low",
    });
  });

  it("step 1 — the canary's manual `xhigh` on staged Hydrogen is sent with the 65,536 ceiling", async () => {
    ENV.GEMINI_MODEL = "gemini-3.5-flash";
    const { status } = await analyze({ catalog: STAGED, modelId: "google/gemini-4-hydrogen", level: "xhigh", provider: () => gemini4Answer() });
    expect(status).toBe(200);
    expect(state.rec.providerRequests[0].body.generationConfig).toMatchObject({
      maxOutputTokens: 65536,
      thinkingConfig: { thinkingLevel: "xhigh" },
    });
  });

  it("step 2 — GEMINI_MODEL set to gemini-4-hydrogen while still staged: the default moves to Hydrogen at `low`", async () => {
    ENV.GEMINI_MODEL = "gemini-4-hydrogen";
    await analyze({ catalog: STAGED, modelId: null, level: null, provider: () => gemini4Answer() });
    expect(urlModel(state.rec.providerRequests[0].url)).toBe("gemini-4-hydrogen:generateContent");
    expect(state.rec.providerRequests[0].body.generationConfig).toMatchObject({
      maxOutputTokens: 32768,
      thinkingConfig: { thinkingLevel: "low" },
    });
    expect(state.rec.telemetryRows[0]).toMatchObject({ model_selection_source: "system_default", resolved_reasoning_level: "low" });
  });

  it("step 3 — after the cutover, a Flash preference nobody moved falls back to Hydrogen", async () => {
    const { status } = await analyze({ catalog: CUT_OVER, modelId: "google/gemini-3.8-flash", level: "high", provider: () => gemini4Answer() });
    expect(status).toBe(200);
    expect(state.rec.providerRequests.map((r) => urlModel(r.url))).toEqual(["gemini-4-hydrogen:generateContent"]);
    expect(state.rec.logs).toContain("analyze-paper model_selection_fallback reason=model_disabled");
    // The fallback runs the system default's own Automatic policy, not the stale level.
    expect(state.rec.providerRequests[0].body.generationConfig).toMatchObject({ thinkingConfig: { thinkingLevel: "low" } });
  });

  it("step 3 — after the cutover, a preference on the retired Helium row falls back to Hydrogen; Helium is never called", async () => {
    const { status } = await analyze({ catalog: CUT_OVER, modelId: "google/gemini-helium", level: "minimal", provider: () => gemini4Answer() });
    expect(status).toBe(200);
    expect(state.rec.providerRequests.map((r) => urlModel(r.url))).toEqual(["gemini-4-hydrogen:generateContent"]);
    expect(state.rec.providerRequests[0].raw).not.toContain("helium");
    expect(state.rec.providerRequests[0].raw).not.toContain('"minimal"');
    expect(state.rec.logs).toContain("analyze-paper model_selection_fallback reason=model_disabled");
    expect(state.rec.telemetryRows[0]).toMatchObject({
      provider_model: "gemini-4-hydrogen",
      model_selection_source: "system_default",
      resolved_reasoning_level: "low",
    });
  });
});
