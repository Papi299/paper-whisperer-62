// @vitest-environment node
//
// Node, not jsdom: the shipped function uses `Request`, `Response` and
// `AbortSignal.timeout` exactly as Deno provides them, and Node 22 provides the
// same ones.
//
// ANTHROPIC-MODEL-UPGRADE-001D (D6) — analyze-paper EXECUTED at the one raised
// ceiling: Claude Sonnet 5.6 and Claude Opus 5.6 at `max`.
//
// The same arrangement as `quotaRefundAuthority.test.ts`: the one remote import
// (`createClient`) is replaced with a fake that hands back a caller-scoped
// client for the anon key and an elevated client for the platform secret key,
// `Deno` is stubbed with `serve` and `env.get`, and the real request path runs
// end to end — auth, body validation, model selection against a post-cutover
// catalog fixture, the reasoning policy, quota consumption, the real Anthropic
// adapter against a stubbed `fetch`, parsing, telemetry and refund. Nothing is
// contacted: no network, no database and no provider.
//
// What it proves, beyond the policy unit tests: the number the Anthropic API
// receives for Analyze at `max` on Claude 5.6 is 8,192, every other level stays
// 4,096, and a generation that still runs out at 8,192 fails the request the
// way any incomplete generation does — the quota unit refunded exactly once,
// through the server's own client, with only bounded lines logged.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";

const USER_ID = "11111111-2222-4333-8444-555555555555";
const SUPABASE_URL = "https://project.supabase.test";
const ANON_KEY = "anon-key-test";
const SECRET_KEY = "sb_secret_test_value";
const ANTHROPIC_KEY = "SENTINEL-ANTHROPIC-KEY";
const AUTH_HEADER = "Bearer caller-jwt";
const LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;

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

const claudeRow = (id: string, enabled: boolean): CatalogRow => ({
  id,
  provider: "anthropic",
  provider_model: id.split("/")[1],
  enabled,
  selectable: enabled,
  reasoning_levels: LEVELS,
  auto_analyze_reasoning_level: "low",
  auto_suggest_reasoning_level: "medium",
});

// The Anthropic rows as migration 20261224120807 leaves them. The resolvers read
// only these columns; the full nine-row fixture is in claude56Cutover.test.ts.
const CATALOG: readonly CatalogRow[] = [
  claudeRow("anthropic/claude-sonnet-5-6", true),
  claudeRow("anthropic/claude-opus-5-6", true),
  claudeRow("anthropic/claude-sonnet-5-5", false),
  claudeRow("anthropic/claude-opus-5-5", false),
];

interface Scenario {
  modelId: string;
  level: string | null;
  provider: () => Response | Promise<Response>;
}

interface Recorder {
  callerRpc: Call[];
  callerViolations: string[];
  refundCalls: Call[];
  telemetryRows: Array<Record<string, unknown>>;
  providerRequests: Array<{
    url: string;
    body: Record<string, unknown>;
    raw: string;
    headers: Record<string, string>;
  }>;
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
    auth: {
      getUser: async () => ({ data: { user: { id: USER_ID } }, error: null }),
    },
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
              data: { preferred_model_id: state.scenario.modelId, preferred_reasoning_level: state.scenario.level },
              error: null,
            };
          }
          if (table !== "ai_model_catalog") return { data: null, error: null };
          const found = CATALOG.find((r) =>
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
      insert: (row: Record<string, unknown>) => {
        state.rec.telemetryRows.push(row);
        return Promise.resolve({ error: null });
      },
    }),
  };
}

vi.mock("https://esm.sh/@supabase/supabase-js@2", () => ({
  createClient: (_url: string, key: string) => (key === ANON_KEY ? fakeCallerClient() : fakeElevatedClient()),
}));

const ENV: Record<string, string> = {
  SUPABASE_URL,
  SUPABASE_ANON_KEY: ANON_KEY,
  GEMINI_API_KEY: "gemini-key-test",
  GEMINI_MODEL: "gemini-3.6-flash",
  ANTHROPIC_API_KEY: ANTHROPIC_KEY,
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRET_KEY }),
};

const ANSWER = '{"tldr":"SENTINEL TLDR","studyType":"RCT","statisticalMethods":"ANOVA"}';

/** An Anthropic Messages payload, thinking first as these models return it. */
function anthropicMessage(text: string | null, stopReason = "end_turn", outputTokens = 2134): Response {
  const content: unknown[] = [{ type: "thinking", thinking: "", signature: "SENTINEL-SIGNATURE" }];
  if (text !== null) content.push({ type: "text", text });
  return new Response(
    JSON.stringify({
      id: "msg_sentinel",
      type: "message",
      role: "assistant",
      content,
      stop_reason: stopReason,
      usage: {
        input_tokens: 900,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        output_tokens: outputTokens,
        output_tokens_details: { thinking_tokens: outputTokens - 110 },
        inference_geo: "us",
      },
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

function geminiAnswer(): Response {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: ANSWER }] } }] }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

let handler: (req: Request) => Promise<Response>;

beforeAll(async () => {
  state.scenario = { modelId: "anthropic/claude-sonnet-5-6", level: "max", provider: () => anthropicMessage(ANSWER) };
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
  vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
    const raw = String(init?.body ?? "");
    // Headers too: the credential travels in a header, never in the body.
    const headers = Object.fromEntries(new Headers(init?.headers ?? {}).entries());
    state.rec.providerRequests.push({
      url: String(url),
      raw,
      body: JSON.parse(raw) as Record<string, unknown>,
      headers,
    });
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

const CLAUDE_56 = [
  ["Claude Sonnet 5.6", "anthropic/claude-sonnet-5-6", "claude-sonnet-5-6"],
  ["Claude Opus 5.6", "anthropic/claude-opus-5-6", "claude-opus-5-6"],
] as const;

const callerFns = () => state.rec.callerRpc.map((c) => c.fn);

describe("analyze-paper sends Claude 5.6 the ceiling its resolved level earns", () => {
  it.each(CLAUDE_56)("%s at `max`: 8192 output tokens, adaptive thinking at max effort", async (_name, id, model) => {
    const { status, body } = await analyze({ modelId: id, level: "max", provider: () => anthropicMessage(ANSWER) });
    expect(status).toBe(200);
    expect(body).toEqual({ tldr: "SENTINEL TLDR", studyType: "RCT", statisticalMethods: "ANOVA" });

    expect(state.rec.providerRequests).toHaveLength(1);
    const [request] = state.rec.providerRequests;
    expect(new URL(request.url).hostname).toBe("api.anthropic.com");
    expect(request.body).toMatchObject({
      model,
      max_tokens: 8192,
      output_config: { effort: "max" },
      thinking: { type: "adaptive" },
    });
    expect(state.rec.logs).toContain(
      "analyze-paper reasoning_policy operation=analyze source=manual level=max max_output_tokens=8192",
    );
    // A success keeps its unit: no refund client is ever asked.
    expect(state.rec.refundCalls).toEqual([]);
    expect(callerFns()).toEqual(["get_current_user_access", "consume_ai_quota"]);
    expect(state.rec.telemetryRows).toHaveLength(1);
    expect(state.rec.telemetryRows[0]).toMatchObject({
      provider_model: model,
      resolved_reasoning_level: "max",
      provider_outcome: "completed",
      operation_outcome: "succeeded",
    });
  });

  it.each(CLAUDE_56.flatMap(([name, id, model]) => LEVELS.filter((l) => l !== "max").map((l) => [name, l, id, model] as const)))(
    "%s at `%s`: the 4096 default",
    async (_name, level, id, model) => {
      const { status } = await analyze({ modelId: id, level, provider: () => anthropicMessage(ANSWER) });
      expect(status).toBe(200);
      expect(state.rec.providerRequests[0].body).toMatchObject({ model, max_tokens: 4096, output_config: { effort: level } });
      expect(state.rec.logs).toContain(
        `analyze-paper reasoning_policy operation=analyze source=manual level=${level} max_output_tokens=4096`,
      );
    },
  );

  it.each(CLAUDE_56)("%s on Automatic: low, at the 4096 default", async (_name, id, model) => {
    await analyze({ modelId: id, level: null, provider: () => anthropicMessage(ANSWER) });
    expect(state.rec.providerRequests[0].body).toMatchObject({ model, max_tokens: 4096, output_config: { effort: "low" } });
  });
});

describe("analyze-paper when Claude 5.6 still runs out at 8192", () => {
  it.each(CLAUDE_56)(
    "%s: a cut-off answer fails the request and refunds the unit once, through the server",
    async (_name, id, model) => {
      const { status, body } = await analyze({
        modelId: id,
        level: "max",
        provider: () => anthropicMessage('{"tldr":"SENTINEL PARTIAL', "max_tokens", 8192),
      });
      expect(status).toBe(500);
      expect(body).toMatchObject({ error: "analysis_unavailable", code: "malformed_response" });
      expect(JSON.stringify(body)).not.toContain("SENTINEL");

      expect(state.rec.providerRequests).toHaveLength(1);
      expect(state.rec.providerRequests[0].body).toMatchObject({ model, max_tokens: 8192 });
      // Exactly one refund, for the authoritative identity, on the elevated client.
      expect(state.rec.refundCalls).toEqual([{ fn: "refund_ai_quota", args: { p_user_id: USER_ID } }]);
      expect(state.rec.callerViolations).toEqual([]);
      // The generation was billed, so its usage is still recorded.
      expect(state.rec.telemetryRows).toHaveLength(1);
      expect(state.rec.telemetryRows[0]).toMatchObject({
        provider_model: model,
        provider_outcome: "incomplete_response",
        operation_outcome: "failed",
        output_tokens: 8192,
      });
      expect(state.rec.logs).toContain(
        "analyze-paper provider_incomplete_response stop_reason=max_tokens attempt=1 retry=0",
      );
      expect(state.rec.logs).toContain(
        "analyze-paper provider_failure class=malformed_response reason=provider_incomplete_response",
      );
      for (const line of state.rec.logs) {
        expect(line).not.toContain("SENTINEL");
        expect(line).not.toContain(USER_ID);
      }
    },
  );

  it.each(CLAUDE_56)("%s: a provider timeout at `max` refunds the unit once and records the timeout", async (_name, id, model) => {
    const { status, body } = await analyze({
      modelId: id,
      level: "max",
      provider: () => {
        throw new DOMException("The operation timed out.", "TimeoutError");
      },
    });
    expect(status).toBe(500);
    expect(body).toMatchObject({ error: "analysis_unavailable", code: "provider_unavailable" });
    // One attempt: a timeout is terminal and never re-sent.
    expect(state.rec.providerRequests).toHaveLength(1);
    expect(state.rec.refundCalls).toEqual([{ fn: "refund_ai_quota", args: { p_user_id: USER_ID } }]);
    // The call was dispatched, so it is recorded, with no usage claimed for it.
    expect(state.rec.telemetryRows).toHaveLength(1);
    expect(state.rec.telemetryRows[0]).toMatchObject({
      provider_model: model,
      provider_outcome: "timeout",
      operation_outcome: "failed",
      usage_status: "absent",
    });
    expect(state.rec.logs).toContain("analyze-paper provider_failure class=provider_unavailable reason=provider_timeout");
  });
});

describe("analyze-paper after the cutover, for a 5.5 preference nobody moved", () => {
  it.each([
    ["Claude Sonnet 5.5", "anthropic/claude-sonnet-5-5"],
    ["Claude Opus 5.5", "anthropic/claude-opus-5-5"],
  ])("%s at `max` is retired: the request goes to the system default instead", async (_name, id) => {
    const { status } = await analyze({ modelId: id, level: "max", provider: geminiAnswer });
    expect(status).toBe(200);
    expect(state.rec.providerRequests.map((r) => new URL(r.url).hostname)).toEqual([
      "generativelanguage.googleapis.com",
    ]);
    // The fallback carries Gemini's own credential, in its own header, and the
    // Anthropic key appears nowhere in the request.
    const [request] = state.rec.providerRequests;
    expect(request.headers["x-goog-api-key"]).toBe(ENV.GEMINI_API_KEY);
    expect(request.headers).not.toHaveProperty("x-api-key");
    expect(JSON.stringify(request.headers)).not.toContain(ANTHROPIC_KEY);
    expect(request.raw).not.toContain(ANTHROPIC_KEY);
    expect(state.rec.logs).toContain("analyze-paper model_selection_fallback reason=model_disabled");
    expect(state.rec.logs).toContain(
      "analyze-paper model_routing source=system_default provider=google model=gemini-3.6-flash",
    );
  });
});
