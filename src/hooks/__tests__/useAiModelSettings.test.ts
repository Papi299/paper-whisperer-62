import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const { mockFrom, mockRpc, mockToast } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockToast: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: mockFrom, rpc: mockRpc },
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mockToast }) }));

import { useAiModelSettings, PAPERLUME_DEFAULT_VALUE } from "../useAiModelSettings";
import { queryKeys } from "@/lib/queryKeys";

const USER = "user-1";

/**
 * Catalog fixtures use the real catalog model ids on purpose: concrete ids
 * belong in a fixture, and the point of the suite is that the *hook* never
 * contains them. Nothing in `useAiModelSettings.ts` names a model.
 *
 * 3.5 and 3.6 come from migration `20260902120000`; 3.7 and 3.8 were added by
 * `20260903120000` (AI-MODEL-SELECTION-001D, C35) with **no change to the hook**
 * — which is exactly what the four-option assertions below demonstrate.
 */
const GEMINI_35 = {
  id: "google/gemini-3.5-flash",
  provider: "google",
  display_name: "Gemini 3.5 Flash",
  enabled: true,
  selectable: true,
  sort_order: 10,
  // AI-MULTI-PROVIDER-001C reasoning metadata as migration `20260912120000`
  // seeds it, with `reasoning_selectable: true` — the state
  // AI-MANUAL-REASONING-001's migration `20260919075655` leaves every row in.
  reasoning_levels: ["minimal", "low", "medium", "high"],
  auto_analyze_reasoning_level: "minimal",
  auto_suggest_reasoning_level: "medium",
  reasoning_selectable: true,
};
const GEMINI_36 = {
  id: "google/gemini-3.6-flash",
  provider: "google",
  display_name: "Gemini 3.6 Flash",
  enabled: true,
  selectable: true,
  sort_order: 20,
  // AI-MULTI-PROVIDER-001C reasoning metadata as migration `20260912120000`
  // seeds it, with `reasoning_selectable: true` — the state
  // AI-MANUAL-REASONING-001's migration `20260919075655` leaves every row in.
  reasoning_levels: ["minimal", "low", "medium", "high"],
  auto_analyze_reasoning_level: "minimal",
  auto_suggest_reasoning_level: "medium",
  reasoning_selectable: true,
};
const GEMINI_37 = {
  id: "google/gemini-3.7-flash",
  provider: "google",
  display_name: "Gemini 3.7 Flash",
  enabled: true,
  selectable: true,
  sort_order: 30,
  // AI-MULTI-PROVIDER-001C reasoning metadata as migration `20260912120000`
  // seeds it, with `reasoning_selectable: true` — the state
  // AI-MANUAL-REASONING-001's migration `20260919075655` leaves every row in.
  reasoning_levels: ["low", "medium", "high"],
  auto_analyze_reasoning_level: "low",
  auto_suggest_reasoning_level: "medium",
  reasoning_selectable: true,
};
const GEMINI_38 = {
  id: "google/gemini-3.8-flash",
  provider: "google",
  display_name: "Gemini 3.8 Flash",
  enabled: true,
  selectable: true,
  sort_order: 40,
  // AI-MULTI-PROVIDER-001C reasoning metadata as migration `20260912120000`
  // seeds it, with `reasoning_selectable: true` — the state
  // AI-MANUAL-REASONING-001's migration `20260919075655` leaves every row in.
  reasoning_levels: ["low", "medium", "high"],
  auto_analyze_reasoning_level: "low",
  auto_suggest_reasoning_level: "medium",
  reasoning_selectable: true,
};

/**
 * The two paid-provider rows, as `20260917201856` stages them and
 * `20260918210017` / `20260919075655` open them. Fixtures only: the hook names
 * no model, and these exist here so the per-model assertions cover all six.
 */
const CLAUDE_SONNET_5 = {
  id: "anthropic/claude-sonnet-5",
  provider: "anthropic",
  display_name: "Claude Sonnet 5",
  enabled: true,
  selectable: true,
  sort_order: 50,
  reasoning_levels: ["off", "low", "medium", "high", "xhigh", "max"],
  auto_analyze_reasoning_level: "off",
  auto_suggest_reasoning_level: "medium",
  reasoning_selectable: true,
};
const GPT_56_TERRA = {
  id: "openai/gpt-5.6-terra",
  provider: "openai",
  display_name: "GPT-5.6 Terra",
  enabled: true,
  selectable: true,
  sort_order: 60,
  reasoning_levels: ["none", "low", "medium", "high", "xhigh", "max"],
  auto_analyze_reasoning_level: "none",
  auto_suggest_reasoning_level: "medium",
  reasoning_selectable: true,
};
const ALL_SIX = [GEMINI_35, GEMINI_36, GEMINI_37, GEMINI_38, CLAUDE_SONNET_5, GPT_56_TERRA];

/**
 * The three replacement rows, as `20260930203613` stages them (Phase A of
 * AI-MODEL-CATALOG-REFRESH-001): enabled, so an operator-written preference is
 * honoured, but NOT selectable and NOT open to manual reasoning. Fixtures only —
 * the hook names no model.
 */
const STAGED_ROW = {
  enabled: true,
  selectable: false,
  reasoning_levels: ["low", "medium", "high", "xhigh", "max"],
  auto_analyze_reasoning_level: "low",
  auto_suggest_reasoning_level: "medium",
  reasoning_selectable: false,
};
const CLAUDE_SONNET_55 = {
  ...STAGED_ROW,
  id: "anthropic/claude-sonnet-5-5",
  provider: "anthropic",
  display_name: "Claude Sonnet 5.5",
  sort_order: 70,
};
const CLAUDE_OPUS_55 = {
  ...STAGED_ROW,
  id: "anthropic/claude-opus-5-5",
  provider: "anthropic",
  display_name: "Claude Opus 5.5",
  sort_order: 80,
};
const GPT_61_SOL = {
  ...STAGED_ROW,
  id: "openai/gpt-6.1-sol",
  provider: "openai",
  display_name: "GPT-6.1 Sol",
  sort_order: 90,
};
const STAGED_NINE = [...ALL_SIX, CLAUDE_SONNET_55, CLAUDE_OPUS_55, GPT_61_SOL];

/**
 * The catalog `20261216221906` leaves: the seven live rows — the four Gemini
 * models and the three above, as `20261001092335` opened them — and GPT-6.2 Sol,
 * staged the same way its predecessors were.
 */
const OPENED = { selectable: true, reasoning_selectable: true };
const GPT_62_SOL = {
  ...STAGED_ROW,
  id: "openai/gpt-6.2-sol",
  provider: "openai",
  display_name: "GPT-6.2 Sol",
  sort_order: 80,
};
const LIVE_SEVEN_AND_STAGED_SOL = [
  GEMINI_35,
  GEMINI_36,
  GEMINI_37,
  GEMINI_38,
  { ...CLAUDE_SONNET_55, ...OPENED, sort_order: 50 },
  { ...CLAUDE_OPUS_55, ...OPENED, sort_order: 60 },
  { ...GPT_61_SOL, ...OPENED, sort_order: 70 },
  GPT_62_SOL,
];

/**
 * The catalog `20261220215316` leaves (AI-MODEL-CATALOG-REFRESH-002D): GPT-6.1
 * Sol's row deleted and GPT-6.2 Sol opened in its place, at sort order 70, with
 * the levels and Automatic policy it was staged with.
 */
const GPT_62_SOL_OPENED = { ...GPT_62_SOL, ...OPENED, sort_order: 70 };
const CUTOVER_SEVEN = [
  GEMINI_35,
  GEMINI_36,
  GEMINI_37,
  GEMINI_38,
  { ...CLAUDE_SONNET_55, ...OPENED, sort_order: 50 },
  { ...CLAUDE_OPUS_55, ...OPENED, sort_order: 60 },
  GPT_62_SOL_OPENED,
];

/**
 * The catalog `20261223191923` leaves (ANTHROPIC-MODEL-UPGRADE-001B): the seven
 * live rows above, unchanged, and Claude Sonnet 5.6 and Claude Opus 5.6 staged
 * at 80 and 90 the way every predecessor was.
 */
const CLAUDE_SONNET_56 = {
  ...STAGED_ROW,
  id: "anthropic/claude-sonnet-5-6",
  provider: "anthropic",
  display_name: "Claude Sonnet 5.6",
  sort_order: 80,
};
const CLAUDE_OPUS_56 = {
  ...STAGED_ROW,
  id: "anthropic/claude-opus-5-6",
  provider: "anthropic",
  display_name: "Claude Opus 5.6",
  sort_order: 90,
};
const LIVE_SEVEN_AND_STAGED_CLAUDE_56 = [...CUTOVER_SEVEN, CLAUDE_SONNET_56, CLAUDE_OPUS_56];

/**
 * The catalog `20261224120807` leaves (ANTHROPIC-MODEL-UPGRADE-001D): Claude
 * Sonnet 5.6 and Claude Opus 5.6 opened at 50 and 60, where 5.5 stood, and the
 * two 5.5 rows kept but retired — disabled, closed to choice and to manual
 * reasoning — at 150 and 160. Listed in the server's order: the stub does not
 * sort.
 */
const RETIRED = { enabled: false, selectable: false, reasoning_selectable: false };
const CLAUDE_SONNET_56_OPENED = { ...CLAUDE_SONNET_56, ...OPENED, sort_order: 50 };
const CLAUDE_OPUS_56_OPENED = { ...CLAUDE_OPUS_56, ...OPENED, sort_order: 60 };
const CLAUDE_56_CUTOVER_NINE = [
  GEMINI_35,
  GEMINI_36,
  GEMINI_37,
  GEMINI_38,
  CLAUDE_SONNET_56_OPENED,
  CLAUDE_OPUS_56_OPENED,
  GPT_62_SOL_OPENED,
  { ...CLAUDE_SONNET_55, ...RETIRED, sort_order: 150 },
  { ...CLAUDE_OPUS_55, ...RETIRED, sort_order: 160 },
];

/**
 * The catalog `20261224230609` leaves (GEMINI-MODEL-UPGRADE-001A): the nine rows
 * `20261224120807` left, unchanged, and Gemini Helium and Gemini Hydrogen staged
 * at 80 and 90 — enabled, so an operator-written preference is honoured, but
 * not selectable and not open to manual reasoning.
 */
const GEMINI_HELIUM = {
  id: "google/gemini-helium",
  provider: "google",
  display_name: "Gemini Helium",
  enabled: true,
  selectable: false,
  sort_order: 80,
  reasoning_levels: ["minimal", "low", "medium", "high", "xhigh"],
  auto_analyze_reasoning_level: "minimal",
  auto_suggest_reasoning_level: "medium",
  reasoning_selectable: false,
};
const GEMINI_HYDROGEN = {
  id: "google/gemini-4-hydrogen",
  provider: "google",
  display_name: "Gemini Hydrogen",
  enabled: true,
  selectable: false,
  sort_order: 90,
  reasoning_levels: ["low", "medium", "high", "xhigh"],
  auto_analyze_reasoning_level: "low",
  auto_suggest_reasoning_level: "medium",
  reasoning_selectable: false,
};
const GEMINI_STAGED_ELEVEN = [
  GEMINI_35,
  GEMINI_36,
  GEMINI_37,
  GEMINI_38,
  CLAUDE_SONNET_56_OPENED,
  CLAUDE_OPUS_56_OPENED,
  GPT_62_SOL_OPENED,
  GEMINI_HELIUM,
  GEMINI_HYDROGEN,
  { ...CLAUDE_SONNET_55, ...RETIRED, sort_order: 150 },
  { ...CLAUDE_OPUS_55, ...RETIRED, sort_order: 160 },
];

/**
 * The catalog the cutover `20261224231518` leaves (GEMINI-HYDROGEN-ONLY-001D,
 * which replaced 001A's two-model cutover under the same version): Gemini
 * Hydrogen opened at 10, where Gemini 3.5 Flash stood; the four Flash rows
 * retired in place at 110 to 140, and Gemini Helium at 170. Listed in the
 * server's order: the stub does not sort.
 */
const GEMINI_HYDROGEN_OPENED = { ...GEMINI_HYDROGEN, ...OPENED, sort_order: 10 };
const GEMINI_HYDROGEN_CUTOVER_ELEVEN = [
  GEMINI_HYDROGEN_OPENED,
  CLAUDE_SONNET_56_OPENED,
  CLAUDE_OPUS_56_OPENED,
  GPT_62_SOL_OPENED,
  { ...GEMINI_35, ...RETIRED, sort_order: 110 },
  { ...GEMINI_36, ...RETIRED, sort_order: 120 },
  { ...GEMINI_37, ...RETIRED, sort_order: 130 },
  { ...GEMINI_38, ...RETIRED, sort_order: 140 },
  { ...CLAUDE_SONNET_55, ...RETIRED, sort_order: 150 },
  { ...CLAUDE_OPUS_55, ...RETIRED, sort_order: 160 },
  { ...GEMINI_HELIUM, ...RETIRED, sort_order: 170 },
];

type Result = { data: unknown; error: unknown };

/** `.select().order().order()` — thenable at the end of the chain. */
function catalogStub(result: Result) {
  const stub = {
    // Parameters are declared so the recorded calls stay typed: the projection
    // string and the ordering keys are the things this suite asserts on.
    select: vi.fn((_columns: string) => stub),
    order: vi.fn((_column: string, _opts?: { ascending?: boolean }) => stub),
    then: (resolve: (value: Result) => unknown) => Promise.resolve(result).then(resolve),
  };
  return stub;
}

/** `.select().eq().maybeSingle()`. */
function preferenceStub(result: Result) {
  const stub = {
    select: vi.fn((_columns: string) => stub),
    eq: vi.fn((_column: string, _value: string) => stub),
    maybeSingle: vi.fn(async () => result),
  };
  return stub;
}

type Stubs = {
  catalog: ReturnType<typeof catalogStub>;
  preference: ReturnType<typeof preferenceStub>;
  /** Every table name `supabase.from` was called with, in order. */
  tablesTouched: string[];
};

function mockTables(catalog: Result, preference: Result): Stubs {
  const stubs: Stubs = {
    catalog: catalogStub(catalog),
    preference: preferenceStub(preference),
    tablesTouched: [],
  };
  mockFrom.mockImplementation((table: string) => {
    stubs.tablesTouched.push(table);
    if (table === "ai_model_catalog") return stubs.catalog;
    if (table === "user_ai_preferences") return stubs.preference;
    throw new Error(`unexpected table read: ${table}`);
  });
  return stubs;
}

/**
 * The normalized shape the hook projects a Gemini fixture row into.
 *
 * A helper rather than four literals, so the reasoning metadata is asserted
 * from the fixture rather than retyped — a projection that dropped a field
 * would fail here instead of quietly agreeing with a copy of itself.
 */
function optionOf(row: {
  id: string;
  provider: string;
  display_name: string;
  enabled: boolean;
  selectable: boolean;
  reasoning_levels: string[];
  auto_analyze_reasoning_level: string | null;
  auto_suggest_reasoning_level: string | null;
  reasoning_selectable: boolean;
}) {
  return {
    id: row.id,
    provider: row.provider,
    displayName: row.display_name,
    enabled: row.enabled,
    selectable: row.selectable,
    reasoningLevels: row.reasoning_levels,
    automaticAnalyzeReasoningLevel: row.auto_analyze_reasoning_level,
    automaticSuggestReasoningLevel: row.auto_suggest_reasoning_level,
    reasoningSelectable: row.reasoning_selectable,
  };
}

function rows(...list: unknown[]): Result {
  return { data: list, error: null };
}
function prefRow(modelId: string | null, reasoningLevel: string | null = null): Result {
  return {
    data:
      modelId === null
        ? null
        : { preferred_model_id: modelId, preferred_reasoning_level: reasoningLevel },
    error: null,
  };
}

function makeClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}
function wrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
}

async function renderLoaded(client = makeClient()) {
  const view = renderHook(() => useAiModelSettings(USER), { wrapper: wrapper(client) });
  await waitFor(() => expect(view.result.current.isLoading).toBe(false));
  return { ...view, client };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("useAiModelSettings — reads", () => {
  it("issues no query at all without a userId", () => {
    mockTables(rows(), prefRow(null));
    const { result } = renderHook(() => useAiModelSettings(undefined), {
      wrapper: wrapper(makeClient()),
    });
    expect(mockFrom).not.toHaveBeenCalled();
    expect(result.current.isLoading).toBe(false);
  });

  it("issues no query while the consuming surface is closed", () => {
    mockTables(rows(), prefRow(null));
    renderHook(() => useAiModelSettings(USER, { enabled: false }), {
      wrapper: wrapper(makeClient()),
    });
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("reads only the approved catalog columns — never provider_model", async () => {
    const stubs = mockTables(rows(GEMINI_35, GEMINI_36), prefRow(null));
    await renderLoaded();

    expect(stubs.catalog.select).toHaveBeenCalledWith(
      "id, provider, display_name, enabled, selectable, sort_order, " +
        "reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level, " +
        "reasoning_selectable",
    );
    const projection = stubs.catalog.select.mock.calls[0][0];
    expect(projection).not.toContain("provider_model");
    expect(projection).not.toContain("*");
  });

  it("orders the catalog deterministically by sort_order then id", async () => {
    const stubs = mockTables(rows(GEMINI_35, GEMINI_36), prefRow(null));
    await renderLoaded();

    expect(stubs.catalog.order.mock.calls).toEqual([
      ["sort_order", { ascending: true }],
      ["id", { ascending: true }],
    ]);
  });

  it("scopes the preference read to the authenticated user id and reads one row", async () => {
    const stubs = mockTables(rows(GEMINI_35), prefRow(null));
    await renderLoaded();

    expect(stubs.preference.select).toHaveBeenCalledWith(
      "preferred_model_id, preferred_reasoning_level",
    );
    expect(stubs.preference.eq).toHaveBeenCalledWith("user_id", USER);
    expect(stubs.preference.maybeSingle).toHaveBeenCalled();
  });

  it("scopes both caches by user id", async () => {
    const client = makeClient();
    mockTables(rows(GEMINI_35), prefRow(null));
    await renderLoaded(client);

    const keys = client.getQueryCache().getAll().map((q) => q.queryKey);
    expect(keys).toContainEqual([...queryKeys.aiModelSettings.catalog(USER)]);
    expect(keys).toContainEqual([...queryKeys.aiModelSettings.preference(USER)]);
  });

  it("represents a missing preference row as an explicit 'none', distinct from failure", async () => {
    mockTables(rows(GEMINI_35, GEMINI_36), prefRow(null));
    const { result } = await renderLoaded();

    expect(result.current.isError).toBe(false);
    expect(result.current.saved).toEqual({ status: "none" });
  });

  it("never reports a failed preference read as 'no preference'", async () => {
    mockTables(rows(GEMINI_35), { data: null, error: { message: "boom" } });
    const { result } = await renderLoaded();

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.saved).toBeNull();
  });

  it("never reports a failed catalog read as an empty model list with no preference", async () => {
    mockTables({ data: null, error: { message: "boom" } }, prefRow(null));
    const { result } = await renderLoaded();

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.saved).toBeNull();
    expect(result.current.options).toEqual([]);
  });

  // AI-MODEL-SELECTION-001D. A catalog response carrying four supported,
  // enabled, selectable Google rows must produce four choices with their display
  // names and ids intact. The hook is unmodified; only the server response grew.
  it("exposes every supported catalog row, including models it has never heard of", async () => {
    mockTables(rows(GEMINI_35, GEMINI_36, GEMINI_37, GEMINI_38), prefRow(null));
    const { result } = await renderLoaded();

    expect(result.current.options).toEqual([
      optionOf(GEMINI_35),
      optionOf(GEMINI_36),
      optionOf(GEMINI_37),
      optionOf(GEMINI_38),
    ]);
  });

  // The same filtering rules apply to the new rows as to the old ones — there is
  // no per-model exemption anywhere in the hook.
  it("filters a newly added model out on the same rules as any other", async () => {
    mockTables(
      rows(
        GEMINI_35,
        { ...GEMINI_37, enabled: false },
        { ...GEMINI_38, selectable: false },
      ),
      prefRow(null),
    );
    const { result } = await renderLoaded();

    expect(result.current.options.map((o) => o.id)).toEqual([GEMINI_35.id]);
  });

  it("resolves a saved 3.8 preference to an active saved model", async () => {
    mockTables(rows(GEMINI_35, GEMINI_36, GEMINI_37, GEMINI_38), prefRow(GEMINI_38.id));
    const { result } = await renderLoaded();

    expect(result.current.saved).toEqual({
      status: "active",
      modelId: GEMINI_38.id,
      displayName: "Gemini 3.8 Flash",
      selectable: true,
      option: optionOf(GEMINI_38),
    });
    // No manual level saved — Automatic.
    expect(result.current.savedReasoning).toEqual({ status: "automatic" });
  });

  it("offers only enabled + selectable + supported-provider rows, in catalog order", async () => {
    mockTables(
      rows(
        GEMINI_35,
        GEMINI_36,
        { ...GEMINI_35, id: "google/disabled", display_name: "Disabled", enabled: false },
        { ...GEMINI_35, id: "google/locked", display_name: "Locked", selectable: false },
        {
          ...GEMINI_35,
          id: "azure/some-model",
          provider: "azure",
          display_name: "Azure",
        },
      ),
      prefRow(null),
    );
    const { result } = await renderLoaded();

    expect(result.current.options.map((o) => o.id)).toEqual([
      GEMINI_35.id,
      GEMINI_36.id,
    ]);
  });

  it("WOULD offer an Anthropic or OpenAI row — AI-MULTI-PROVIDER-001C", async () => {
    // 001B added real Anthropic and OpenAI adapter modules and registered
    // neither, so this filter excluded both. 001C registered them, so the
    // filter moved with the runtime: a row for either provider would now be
    // offered, because the runtime really can route it.
    //
    // These are FIXTURES and nothing else. No `anthropic/*` or `openai/*` row
    // exists in `ai_model_catalog`, so this adds no option to anyone's Settings
    // today — what it changes is that the UI would no longer silently hide a
    // model the server had been told to serve.
    mockTables(
      rows(
        GEMINI_35,
        {
          ...GEMINI_35,
          id: "anthropic/claude-sonnet-5",
          provider: "anthropic",
          display_name: "Claude Sonnet 5",
          reasoning_levels: ["off", "low", "medium", "high", "xhigh", "max"],
          auto_analyze_reasoning_level: "off",
        },
        {
          ...GEMINI_35,
          id: "openai/gpt-5.6-terra",
          provider: "openai",
          display_name: "GPT-5.6 Terra",
          reasoning_levels: ["none", "low", "medium", "high", "xhigh", "max"],
          auto_analyze_reasoning_level: "none",
        },
      ),
      prefRow(null),
    );
    const { result } = await renderLoaded();

    expect(result.current.options.map((o) => o.id)).toEqual([
      GEMINI_35.id,
      "anthropic/claude-sonnet-5",
      "openai/gpt-5.6-terra",
    ]);
  });

  it("still offers nothing from a provider the runtime cannot route", async () => {
    mockTables(
      rows(GEMINI_35, {
        ...GEMINI_35,
        id: "azure/some-model",
        provider: "azure",
        display_name: "Azure Model",
      }),
      prefRow(null),
    );
    const { result } = await renderLoaded();
    expect(result.current.options.map((o) => o.id)).toEqual([GEMINI_35.id]);
  });

  it("reports a saved model from an unroutable provider as unavailable", async () => {
    mockTables(
      rows({
        ...GEMINI_35,
        id: "azure/some-model",
        provider: "azure",
        display_name: "Azure Model",
      }),
      prefRow("azure/some-model"),
    );
    const { result } = await renderLoaded();

    expect(result.current.saved).toEqual({
      status: "unavailable",
      modelId: "azure/some-model",
      displayName: "Azure Model",
    });
    // An unavailable model carries no reasoning choice in force.
    expect(result.current.savedReasoning).toEqual({ status: "automatic" });
  });

  it("resolves an explicit preference to an active saved model", async () => {
    mockTables(rows(GEMINI_35, GEMINI_36), prefRow(GEMINI_36.id));
    const { result } = await renderLoaded();

    expect(result.current.saved).toEqual({
      status: "active",
      modelId: GEMINI_36.id,
      displayName: "Gemini 3.6 Flash",
      selectable: true,
      option: optionOf(GEMINI_36),
    });
  });

  it("keeps an enabled-but-unselectable saved model active, flagged unselectable", async () => {
    const locked = { ...GEMINI_35, selectable: false };
    mockTables(rows(locked, GEMINI_36), prefRow(GEMINI_35.id));
    const { result } = await renderLoaded();

    expect(result.current.saved).toEqual({
      status: "active",
      modelId: GEMINI_35.id,
      displayName: "Gemini 3.5 Flash",
      selectable: false,
      option: optionOf(locked),
    });
    // …and it is not offered as a NEW choice.
    expect(result.current.options.map((o) => o.id)).toEqual([GEMINI_36.id]);
  });

  it("reports a disabled saved model as unavailable (runtime falls back to default)", async () => {
    mockTables(rows({ ...GEMINI_35, enabled: false }, GEMINI_36), prefRow(GEMINI_35.id));
    const { result } = await renderLoaded();

    expect(result.current.saved).toEqual({
      status: "unavailable",
      modelId: GEMINI_35.id,
      displayName: "Gemini 3.5 Flash",
    });
  });

  it("reports a saved model missing from the catalog as unavailable, without a name", async () => {
    mockTables(rows(GEMINI_36), prefRow("google/retired-model"));
    const { result } = await renderLoaded();

    expect(result.current.saved).toEqual({
      status: "unavailable",
      modelId: "google/retired-model",
      displayName: null,
    });
  });

  it("reports a saved unsupported-provider model as unavailable", async () => {
    mockTables(
      rows({ ...GEMINI_35, id: "azure/model", provider: "azure", display_name: "Azure Model" }),
      prefRow("azure/model"),
    );
    const { result } = await renderLoaded();

    expect(result.current.saved).toEqual({
      status: "unavailable",
      modelId: "azure/model",
      displayName: "Azure Model",
    });
  });

  // ── Reasoning preference — AI-MULTI-PROVIDER-001C (C41) ──────────────────

  it("reads a NULL reasoning level as Automatic, distinct from a failed read", async () => {
    mockTables(rows(GEMINI_35), prefRow(GEMINI_35.id, null));
    const { result } = await renderLoaded();
    expect(result.current.savedReasoning).toEqual({ status: "automatic" });
    expect(result.current.isError).toBe(false);
  });

  it("resolves a saved manual level the model still supports", async () => {
    mockTables(rows(GEMINI_35), prefRow(GEMINI_35.id, "high"));
    const { result } = await renderLoaded();
    expect(result.current.savedReasoning).toEqual({ status: "manual", level: "high" });
  });

  it("reports a saved level the model no longer supports as unsupported", async () => {
    // `minimal` is real, canonical and genuinely unavailable on 3.7/3.8 — the
    // exact shape of the state a catalog change or a hand-written row produces.
    // The runtime independently falls back to that model's Automatic policy and
    // never sends the value; the UI reports the truth and offers the way back.
    mockTables(rows(GEMINI_38), prefRow(GEMINI_38.id, "minimal"));
    const { result } = await renderLoaded();
    expect(result.current.savedReasoning).toEqual({ status: "unsupported", level: "minimal" });
  });

  it("fails closed to Automatic on a reasoning value this build cannot name", async () => {
    mockTables(rows(GEMINI_35), prefRow(GEMINI_35.id, "ludicrous"));
    const { result } = await renderLoaded();
    expect(result.current.savedReasoning).toEqual({ status: "automatic" });
  });

  it("never reports a manual level while the account is on PaperLume default", async () => {
    // There is no row to hold one, by construction; this pins the consequence.
    mockTables(rows(GEMINI_35), prefRow(null));
    const { result } = await renderLoaded();
    expect(result.current.saved).toEqual({ status: "none" });
    expect(result.current.savedReasoning).toEqual({ status: "automatic" });
  });

  it("leaves reasoning unresolved — not Automatic — when a read fails", async () => {
    mockTables({ data: null, error: { message: "boom" } }, prefRow(null));
    const { result } = await renderLoaded();
    expect(result.current.isError).toBe(true);
    expect(result.current.saved).toBeNull();
    expect(result.current.savedReasoning).toBeNull();
  });

  it("projects each model's own reasoning metadata, from the catalog alone", async () => {
    mockTables(rows(...ALL_SIX), prefRow(null));
    const { result } = await renderLoaded();
    // The whole projection for all six models, in catalog order: the levels in
    // the catalog's own order, both Automatic levels, and the open flag.
    expect(
      result.current.options.map((o) => [
        o.id,
        o.reasoningLevels.join(","),
        o.automaticAnalyzeReasoningLevel,
        o.automaticSuggestReasoningLevel,
        o.reasoningSelectable,
      ]),
    ).toEqual([
      ["google/gemini-3.5-flash", "minimal,low,medium,high", "minimal", "medium", true],
      ["google/gemini-3.6-flash", "minimal,low,medium,high", "minimal", "medium", true],
      ["google/gemini-3.7-flash", "low,medium,high", "low", "medium", true],
      ["google/gemini-3.8-flash", "low,medium,high", "low", "medium", true],
      ["anthropic/claude-sonnet-5", "off,low,medium,high,xhigh,max", "off", "medium", true],
      ["openai/gpt-5.6-terra", "none,low,medium,high,xhigh,max", "none", "medium", true],
    ]);
  });

  it("projects a closed reasoning control as closed", async () => {
    // Every row was closed before AI-MANUAL-REASONING-001, and a future row
    // starts closed. The flag is read, never assumed.
    mockTables(rows({ ...GEMINI_35, reasoning_selectable: false }), prefRow(null));
    const { result } = await renderLoaded();
    expect(result.current.options[0].reasoningSelectable).toBe(false);
  });

  it("offers exactly the six current models while the replacements are staged", async () => {
    // AI-MODEL-CATALOG-REFRESH-001A must change nothing a user can see. The
    // three staged rows are routable (`enabled`) from paid providers this build
    // can reach, so `selectable = false` is the ONLY thing keeping them out of
    // the picker — and it does, with no model id named anywhere in the hook.
    mockTables(rows(...STAGED_NINE), prefRow(null));
    const { result } = await renderLoaded();
    expect(result.current.options.map((o) => o.displayName)).toEqual([
      "Gemini 3.5 Flash",
      "Gemini 3.6 Flash",
      "Gemini 3.7 Flash",
      "Gemini 3.8 Flash",
      "Claude Sonnet 5",
      "GPT-5.6 Terra",
    ]);
    for (const staged of [CLAUDE_SONNET_55, CLAUDE_OPUS_55, GPT_61_SOL]) {
      expect(result.current.options.some((o) => o.id === staged.id)).toBe(false);
    }
  });

  it("shows an operator-written staged preference as active but not choosable", async () => {
    // The Phase-C canary state: an operator saved Sonnet 5.5 for the acceptance
    // account. The runtime honours it, so Settings must too — as the model in
    // force, flagged unselectable, with manual reasoning closed on it.
    mockTables(rows(...STAGED_NINE), prefRow(CLAUDE_SONNET_55.id));
    const { result } = await renderLoaded();
    expect(result.current.saved).toEqual({
      status: "active",
      modelId: CLAUDE_SONNET_55.id,
      displayName: "Claude Sonnet 5.5",
      selectable: false,
      option: optionOf(CLAUDE_SONNET_55),
    });
    expect(result.current.savedReasoning).toEqual({ status: "automatic" });
    expect(result.current.options.map((o) => o.id)).not.toContain(CLAUDE_SONNET_55.id);
  });

  it("offers exactly the seven live models while GPT-6.2 Sol is staged", async () => {
    // AI-MODEL-CATALOG-REFRESH-002A ships no frontend change, so this is the
    // Settings code users already run, reading the catalog the migration leaves.
    mockTables(rows(...LIVE_SEVEN_AND_STAGED_SOL), prefRow(GPT_61_SOL.id, "max"));
    const { result } = await renderLoaded();
    expect(result.current.options.map((o) => o.displayName)).toEqual([
      "Gemini 3.5 Flash",
      "Gemini 3.6 Flash",
      "Gemini 3.7 Flash",
      "Gemini 3.8 Flash",
      "Claude Sonnet 5.5",
      "Claude Opus 5.5",
      "GPT-6.1 Sol",
    ]);
    // And the model it will replace is still an ordinary saved choice.
    expect(result.current.saved).toMatchObject({
      status: "active",
      modelId: GPT_61_SOL.id,
      displayName: "GPT-6.1 Sol",
      selectable: true,
    });
  });

  it("shows an operator-written GPT-6.2 Sol preference as active but not choosable", async () => {
    mockTables(rows(...LIVE_SEVEN_AND_STAGED_SOL), prefRow(GPT_62_SOL.id));
    const { result } = await renderLoaded();
    expect(result.current.saved).toMatchObject({
      status: "active",
      modelId: GPT_62_SOL.id,
      displayName: "GPT-6.2 Sol",
      selectable: false,
    });
    expect(result.current.savedReasoning).toEqual({ status: "automatic" });
    expect(result.current.options.map((o) => o.id)).not.toContain(GPT_62_SOL.id);
  });

  it("offers GPT-6.2 Sol in GPT-6.1 Sol's place after the cutover, keeping a moved level", async () => {
    // AI-MODEL-CATALOG-REFRESH-002D ships no frontend change either. The
    // migration moves a GPT-6.1 Sol preference to GPT-6.2 Sol with the same
    // level, so this is what that user's Settings reads next.
    mockTables(rows(...CUTOVER_SEVEN), prefRow(GPT_62_SOL.id, "xhigh"));
    const { result } = await renderLoaded();
    expect(result.current.options.map((o) => o.displayName)).toEqual([
      "Gemini 3.5 Flash",
      "Gemini 3.6 Flash",
      "Gemini 3.7 Flash",
      "Gemini 3.8 Flash",
      "Claude Sonnet 5.5",
      "Claude Opus 5.5",
      "GPT-6.2 Sol",
    ]);
    expect(result.current.saved).toEqual({
      status: "active",
      modelId: GPT_62_SOL.id,
      displayName: "GPT-6.2 Sol",
      selectable: true,
      option: optionOf(GPT_62_SOL_OPENED),
    });
    expect(result.current.savedReasoning).toEqual({ status: "manual", level: "xhigh" });
  });

  it("offers exactly the seven live models while Claude Sonnet 5.6 and Claude Opus 5.6 are staged", async () => {
    // ANTHROPIC-MODEL-UPGRADE-001B ships no frontend change: this is the Settings
    // code users already run, reading the catalog the staging migration leaves.
    mockTables(rows(...LIVE_SEVEN_AND_STAGED_CLAUDE_56), prefRow(CLAUDE_SONNET_55.id, "max"));
    const { result } = await renderLoaded();
    expect(result.current.options.map((o) => o.displayName)).toEqual([
      "Gemini 3.5 Flash",
      "Gemini 3.6 Flash",
      "Gemini 3.7 Flash",
      "Gemini 3.8 Flash",
      "Claude Sonnet 5.5",
      "Claude Opus 5.5",
      "GPT-6.2 Sol",
    ]);
    for (const staged of [CLAUDE_SONNET_56, CLAUDE_OPUS_56]) {
      expect(result.current.options.some((o) => o.id === staged.id)).toBe(false);
    }
    // And the model Sonnet 5.6 is meant to replace is still an ordinary saved
    // choice, its manual level intact.
    expect(result.current.saved).toMatchObject({
      status: "active",
      modelId: CLAUDE_SONNET_55.id,
      displayName: "Claude Sonnet 5.5",
      selectable: true,
    });
    expect(result.current.savedReasoning).toEqual({ status: "manual", level: "max" });
  });

  it.each([CLAUDE_SONNET_56, CLAUDE_OPUS_56])(
    "shows an operator-written $display_name preference as active but not choosable",
    async (staged) => {
      // The acceptance-account canary state: the runtime honours the operator's
      // row, so Settings shows it as the model in force — flagged unselectable,
      // with manual reasoning closed on it.
      mockTables(rows(...LIVE_SEVEN_AND_STAGED_CLAUDE_56), prefRow(staged.id));
      const { result } = await renderLoaded();
      expect(result.current.saved).toEqual({
        status: "active",
        modelId: staged.id,
        displayName: staged.display_name,
        selectable: false,
        option: optionOf(staged),
      });
      expect(result.current.savedReasoning).toEqual({ status: "automatic" });
      expect(result.current.options.map((o) => o.id)).not.toContain(staged.id);
    },
  );

  it("drops a catalog level this build cannot name, rather than offering it", async () => {
    mockTables(
      rows({ ...GEMINI_35, reasoning_levels: ["low", "ludicrous", "high"] }),
      prefRow(null),
    );
    const { result } = await renderLoaded();
    expect(result.current.options[0].reasoningLevels).toEqual(["low", "high"]);
  });
});

describe("useAiModelSettings — writes", () => {
  it("saves through set_current_user_ai_model with only p_model_id", async () => {
    mockTables(rows(GEMINI_35, GEMINI_36), prefRow(null));
    mockRpc.mockResolvedValue({
      data: [{ saved: true, reason: "ok", display_name: "Gemini 3.6 Flash" }],
      error: null,
    });
    const { result } = await renderLoaded();

    await act(async () => {
      result.current.saveModel(GEMINI_36.id);
    });
    await waitFor(() => expect(mockRpc).toHaveBeenCalled());

    expect(mockRpc).toHaveBeenCalledWith("set_current_user_ai_model", {
      p_model_id: GEMINI_36.id,
    });
    // Exactly one argument object, and no user id anywhere in it.
    const args = mockRpc.mock.calls[0][1] as Record<string, unknown>;
    expect(Object.keys(args)).toEqual(["p_model_id"]);
    expect(JSON.stringify(args)).not.toContain(USER);
  });

  it("saves an explicit Gemini 3.5 pin with that exact catalog id", async () => {
    mockTables(rows(GEMINI_35, GEMINI_36), prefRow(GEMINI_36.id));
    mockRpc.mockResolvedValue({
      data: [{ saved: true, reason: "ok", display_name: "Gemini 3.5 Flash" }],
      error: null,
    });
    const { result } = await renderLoaded();

    await act(async () => {
      result.current.saveModel(GEMINI_35.id);
    });
    await waitFor(() =>
      expect(mockRpc).toHaveBeenCalledWith("set_current_user_ai_model", {
        p_model_id: GEMINI_35.id,
      }),
    );
  });

  // The exact catalog id reaches the setter for each newly approved model — not
  // a bare provider model string, and not a value the hook invented.
  it.each([
    ["Gemini 3.7 Flash", GEMINI_37],
    ["Gemini 3.8 Flash", GEMINI_38],
  ])("saves %s through set_current_user_ai_model with that exact catalog id", async (label, model) => {
    mockTables(rows(GEMINI_35, GEMINI_36, GEMINI_37, GEMINI_38), prefRow(null));
    mockRpc.mockResolvedValue({
      data: [{ saved: true, reason: "ok", display_name: label }],
      error: null,
    });
    const { result } = await renderLoaded();

    await act(async () => {
      result.current.saveModel(model.id);
    });
    await waitFor(() =>
      expect(mockRpc).toHaveBeenCalledWith("set_current_user_ai_model", { p_model_id: model.id }),
    );
    // One argument object, and still no user id in it.
    const args = mockRpc.mock.calls[0][1] as Record<string, unknown>;
    expect(Object.keys(args)).toEqual(["p_model_id"]);
    expect(JSON.stringify(args)).not.toContain(USER);
  });

  it("refetches the authoritative preference after a successful save", async () => {
    const client = makeClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    mockTables(rows(GEMINI_35, GEMINI_36), prefRow(null));
    mockRpc.mockResolvedValue({
      data: [{ saved: true, reason: "ok", display_name: "Gemini 3.6 Flash" }],
      error: null,
    });
    const { result } = await renderLoaded(client);

    await act(async () => {
      result.current.saveModel(GEMINI_36.id);
    });
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: queryKeys.aiModelSettings.preference(USER),
      }),
    );
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "AI model updated" }),
    );
  });

  it("refuses to send the Paperlume-default sentinel to the setter", async () => {
    mockTables(rows(GEMINI_35, GEMINI_36), prefRow(null));
    const { result } = await renderLoaded();

    await act(async () => {
      result.current.saveModel(PAPERLUME_DEFAULT_VALUE);
    });
    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Could not update AI model" }),
      ),
    );
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it("clears through clear_current_user_ai_model with no arguments", async () => {
    mockTables(rows(GEMINI_35, GEMINI_36), prefRow(GEMINI_36.id));
    mockRpc.mockResolvedValue({ data: [{ cleared: true, reason: "ok" }], error: null });
    const { result } = await renderLoaded();

    await act(async () => {
      result.current.clearModel();
    });
    await waitFor(() => expect(mockRpc).toHaveBeenCalled());

    expect(mockRpc).toHaveBeenCalledWith("clear_current_user_ai_model");
    // No second argument at all — no user id can be smuggled in.
    expect(mockRpc.mock.calls[0]).toHaveLength(1);
  });

  it("treats an idempotent no_preference clear as a successful default state", async () => {
    const client = makeClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    mockTables(rows(GEMINI_35, GEMINI_36), prefRow(null));
    mockRpc.mockResolvedValue({ data: [{ cleared: false, reason: "no_preference" }], error: null });
    const { result } = await renderLoaded(client);

    await act(async () => {
      result.current.clearModel();
    });
    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Using Paperlume default" }),
      ),
    );
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: queryKeys.aiModelSettings.preference(USER),
    });
    expect(mockToast).not.toHaveBeenCalledWith(
      expect.objectContaining({ variant: "destructive" }),
    );
  });

  it("never writes to either table directly", async () => {
    const stubs = mockTables(rows(GEMINI_35, GEMINI_36), prefRow(null));
    mockRpc.mockResolvedValue({
      data: [{ saved: true, reason: "ok", display_name: "Gemini 3.6 Flash" }],
      error: null,
    });
    const { result } = await renderLoaded();

    await act(async () => {
      result.current.saveModel(GEMINI_36.id);
    });
    await waitFor(() => expect(mockRpc).toHaveBeenCalled());
    await act(async () => {
      result.current.clearModel();
    });

    // Only the two read tables were ever addressed…
    expect(new Set(stubs.tablesTouched)).toEqual(
      new Set(["ai_model_catalog", "user_ai_preferences"]),
    );
    // …and neither builder was ever asked for a write verb.
    for (const stub of [stubs.catalog, stubs.preference] as unknown as Record<string, unknown>[]) {
      for (const verb of ["insert", "update", "upsert", "delete"]) {
        expect(stub[verb]).toBeUndefined();
      }
    }
  });

  it("reads no write verb out of the module source", () => {
    // Resolved from the working directory, not through `new URL(..., import.meta.url)`:
    // jsdom substitutes the global `URL` and resolves a relative reference
    // against the document base, which yields an http: URL `readFileSync`
    // rejects. This matches how SettingsDialog.pubmedActions.test.tsx reads
    // committed source.
    const source = readFileSync(resolve(process.cwd(), "src/hooks/useAiModelSettings.ts"), "utf-8");
    expect(source).not.toMatch(/\.insert\(/);
    expect(source).not.toMatch(/\.update\(/);
    expect(source).not.toMatch(/\.upsert\(/);
    expect(source).not.toMatch(/\.delete\(/);
    // Exactly the two approved RPCs, and no third.
    const rpcNames = [...source.matchAll(/supabase\.rpc\(\s*"([^"]+)"/g)].map((m) => m[1]);
    // Exactly the four approved RPCs, and no fifth. The two reasoning ones were
    // added by AI-MULTI-PROVIDER-001C; `set_current_user_ai_reasoning` is
    // granted to authenticated by AI-MANUAL-REASONING-001.
    expect(rpcNames.sort()).toEqual([
      "clear_current_user_ai_model",
      "clear_current_user_ai_reasoning",
      "set_current_user_ai_model",
      "set_current_user_ai_reasoning",
    ]);
  });

  it("keeps the provider-family filter exactly level with the Edge registry", () => {
    // This list mirrors the REGISTERED providers, and must move together with
    // the Edge registry — never ahead of it. The next ordinary Vercel deploy
    // ships this file, so a premature widening here would expose a provider the
    // server cannot route. AI-MULTI-PROVIDER-001C moved both in one task.
    const source = readFileSync(resolve(process.cwd(), "src/hooks/useAiModelSettings.ts"), "utf-8");
    expect(source).toMatch(
      /const SUPPORTED_PROVIDERS: readonly string\[\] = \["google", "anthropic", "openai"\];/,
    );
    // And still no model string anywhere: the catalog is the model allowlist.
    expect(source).not.toMatch(/gemini-3/);
    expect(source).not.toMatch(/claude-sonnet/);
    expect(source).not.toMatch(/gpt-5/);
  });
});

describe("useAiModelSettings — reasoning writes (AI-MULTI-PROVIDER-001C)", () => {
  /** Gemini 3.5 Flash with its reasoning control open — every row after AI-MANUAL-REASONING-001. */
  const OPEN_35 = GEMINI_35;
  /** The same row CLOSED to new manual choices: every row before activation, and any future row. */
  const CLOSED_35 = { ...GEMINI_35, reasoning_selectable: false };

  it("preserves a compatible level across a model change, with the ordinary toast", async () => {
    mockTables(rows(GEMINI_35, GEMINI_36), prefRow(GEMINI_35.id, "high"));
    mockRpc.mockResolvedValue({
      data: [{ saved: true, reason: "ok", display_name: "Gemini 3.6 Flash", reasoning_reset: false }],
      error: null,
    });
    const { result } = await renderLoaded();

    await act(async () => {
      result.current.saveModel(GEMINI_36.id);
    });

    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith({
        title: "AI model updated",
        description: "Paperlume will use Gemini 3.6 Flash for this account.",
      }),
    );
    // The model setter is still the only call: preservation happened server-side
    // in the same transaction, and the hook did not second-guess it.
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledWith("set_current_user_ai_model", { p_model_id: GEMINI_36.id });
  });

  // The incompatible switches the server resets, across providers as well as
  // within Google. The hook decides nothing here: it reports the server's
  // `reasoning_reset` and refetches.
  it.each([
    ["Claude off -> Terra", CLAUDE_SONNET_5, "off", GPT_56_TERRA],
    ["Terra none -> Claude", GPT_56_TERRA, "none", CLAUDE_SONNET_5],
    ["Terra xhigh -> Gemini 3.7", GPT_56_TERRA, "xhigh", GEMINI_37],
  ] as const)("reports the server's reset for %s", async (_label, from, level, to) => {
    const client = makeClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    mockTables(rows(...ALL_SIX), prefRow(from.id, level));
    mockRpc.mockResolvedValue({
      data: [{ saved: true, reason: "ok", display_name: to.display_name, reasoning_reset: true }],
      error: null,
    });
    const { result } = await renderLoaded(client);
    await act(async () => {
      result.current.saveModel(to.id);
    });
    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith({
        title: "AI model updated",
        description:
          "Reasoning was reset to Automatic because the new model does not support your " +
          "previous level.",
      }),
    );
    // One model-setter call and no reasoning call: the reset happened inside it.
    expect(mockRpc.mock.calls.map((c) => c[0])).toEqual(["set_current_user_ai_model"]);
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: queryKeys.aiModelSettings.preference(USER),
    });
  });

  it("tells the user, in product words, when the server reset reasoning", async () => {
    mockTables(rows(GEMINI_35, GEMINI_38), prefRow(GEMINI_35.id, "minimal"));
    mockRpc.mockResolvedValue({
      data: [{ saved: true, reason: "ok", display_name: "Gemini 3.8 Flash", reasoning_reset: true }],
      error: null,
    });
    const { result } = await renderLoaded();

    await act(async () => {
      result.current.saveModel(GEMINI_38.id);
    });

    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith({
        title: "AI model updated",
        description:
          "Reasoning was reset to Automatic because the new model does not support your " +
          "previous level.",
      }),
    );
    // No provider vocabulary, and the dropped value is not named.
    const description = String(mockToast.mock.calls.at(-1)?.[0]?.description);
    expect(description).not.toMatch(/thinking|effort|minimal/i);
  });

  it("reports no reset when the flag is absent — nothing was reset", async () => {
    // A database that predates the migration returns no `reasoning_reset`.
    mockTables(rows(GEMINI_35, GEMINI_36), prefRow(GEMINI_35.id));
    mockRpc.mockResolvedValue({
      data: [{ saved: true, reason: "ok", display_name: "Gemini 3.6 Flash" }],
      error: null,
    });
    const { result } = await renderLoaded();
    await act(async () => {
      result.current.saveModel(GEMINI_36.id);
    });
    await waitFor(() => expect(mockToast).toHaveBeenCalled());
    expect(String(mockToast.mock.calls.at(-1)?.[0]?.description)).not.toContain("reset");
  });

  it("never calls the reasoning setter while the account is on PaperLume default", async () => {
    mockTables(rows(OPEN_35), prefRow(null));
    const { result } = await renderLoaded();
    await act(async () => {
      result.current.saveReasoning("high");
    });
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it("never calls the reasoning setter while the saved model is closed to new choices", async () => {
    // Every catalog row before AI-MANUAL-REASONING-001, and any future row.
    mockTables(rows(CLOSED_35), prefRow(GEMINI_35.id));
    const { result } = await renderLoaded();
    await act(async () => {
      result.current.saveReasoning("high");
    });
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it("never calls the reasoning setter with a level the model does not list", async () => {
    mockTables(rows({ ...OPEN_35, id: GEMINI_38.id, reasoning_levels: ["low", "medium", "high"] }),
      prefRow(GEMINI_38.id));
    const { result } = await renderLoaded();
    await act(async () => {
      result.current.saveReasoning("minimal");
    });
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it("saves through set_current_user_ai_reasoning with only p_reasoning_level", async () => {
    const client = makeClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    mockTables(rows(OPEN_35), prefRow(GEMINI_35.id));
    mockRpc.mockResolvedValue({
      data: [{ saved: true, reason: "ok", preferred_model_id: GEMINI_35.id, preferred_reasoning_level: "high" }],
      error: null,
    });
    const { result } = await renderLoaded(client);
    await act(async () => {
      result.current.saveReasoning("high");
    });
    await waitFor(() => expect(mockRpc).toHaveBeenCalledTimes(1));
    // No user id, no model id, no provider: the server derives all of it.
    expect(mockRpc).toHaveBeenCalledWith("set_current_user_ai_reasoning", {
      p_reasoning_level: "high",
    });
    const args = mockRpc.mock.calls[0][1] as Record<string, unknown>;
    expect(Object.keys(args)).toEqual(["p_reasoning_level"]);
    expect(JSON.stringify(args)).not.toContain(USER);
    // Not optimistic: success refetches the authoritative saved preference.
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: queryKeys.aiModelSettings.preference(USER),
      }),
    );
    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith({
        title: "Reasoning level updated",
        description: "Reasoning level set to High for Analyze and organization suggestions.",
      }),
    );
  });

  // Every level of every model reaches the setter as its CANONICAL value, and
  // the confirmation names it by its product label — never the wire word.
  it.each([
    ["Gemini 3.5 Flash", "minimal", "Minimal", GEMINI_35],
    ["Gemini 3.5 Flash", "high", "High", GEMINI_35],
    ["Gemini 3.6 Flash", "minimal", "Minimal", GEMINI_36],
    ["Gemini 3.6 Flash", "low", "Low", GEMINI_36],
    ["Gemini 3.7 Flash", "low", "Low", GEMINI_37],
    ["Gemini 3.7 Flash", "high", "High", GEMINI_37],
    ["Gemini 3.8 Flash", "medium", "Medium", GEMINI_38],
    ["Gemini 3.8 Flash", "high", "High", GEMINI_38],
    ["Claude Sonnet 5", "off", "Off", CLAUDE_SONNET_5],
    ["Claude Sonnet 5", "xhigh", "Extra High", CLAUDE_SONNET_5],
    ["Claude Sonnet 5", "max", "Max", CLAUDE_SONNET_5],
    ["GPT-5.6 Terra", "none", "None", GPT_56_TERRA],
    ["GPT-5.6 Terra", "xhigh", "Extra High", GPT_56_TERRA],
    ["GPT-5.6 Terra", "max", "Max", GPT_56_TERRA],
  ] as const)("%s saves %s as the canonical value", async (_name, level, label, model) => {
    mockTables(rows(...ALL_SIX), prefRow(model.id));
    mockRpc.mockResolvedValue({ data: [{ saved: true, reason: "ok" }], error: null });
    const { result } = await renderLoaded();
    await act(async () => {
      result.current.saveReasoning(level);
    });
    await waitFor(() =>
      expect(mockRpc).toHaveBeenCalledWith("set_current_user_ai_reasoning", {
        p_reasoning_level: level,
      }),
    );
    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith({
        title: "Reasoning level updated",
        description: `Reasoning level set to ${label} for Analyze and organization suggestions.`,
      }),
    );
  });

  // The other provider's spelling, and Google's `minimal` on the two models that
  // reject it, never leave the browser — the server would refuse them anyway.
  it.each([
    ["Gemini 3.7 Flash", "minimal", GEMINI_37],
    ["Gemini 3.8 Flash", "minimal", GEMINI_38],
    ["Claude Sonnet 5", "none", CLAUDE_SONNET_5],
    ["GPT-5.6 Terra", "off", GPT_56_TERRA],
    ["Gemini 3.5 Flash", "xhigh", GEMINI_35],
  ] as const)("%s never sends %s, a level it does not list", async (_name, level, model) => {
    mockTables(rows(...ALL_SIX), prefRow(model.id));
    const { result } = await renderLoaded();
    await act(async () => {
      result.current.saveReasoning(level);
    });
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it("never reports a success when the setter call itself fails", async () => {
    mockTables(rows(OPEN_35), prefRow(GEMINI_35.id));
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: "permission denied for function set_current_user_ai_reasoning" },
    });
    const { result } = await renderLoaded();
    await act(async () => {
      result.current.saveReasoning("high");
    });
    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith({
        title: "Could not update reasoning level",
        description: "Please try again.",
        variant: "destructive",
      }),
    );
    expect(mockToast).not.toHaveBeenCalledWith(
      expect.objectContaining({ title: "Reasoning level updated" }),
    );
    // And the raw database text never reaches the screen.
    expect(JSON.stringify(mockToast.mock.calls)).not.toContain("permission denied");
  });

  it("never writes either table directly on the reasoning path", async () => {
    const stubs = mockTables(rows(OPEN_35), prefRow(GEMINI_35.id, "low"));
    mockRpc.mockResolvedValue({ data: [{ saved: true, reason: "ok" }], error: null });
    const { result } = await renderLoaded();
    await act(async () => {
      result.current.saveReasoning("high");
    });
    await waitFor(() => expect(mockRpc).toHaveBeenCalledTimes(1));
    mockRpc.mockResolvedValue({ data: [{ cleared: true, reason: "ok" }], error: null });
    await act(async () => {
      result.current.clearReasoning();
    });
    await waitFor(() => expect(mockRpc).toHaveBeenCalledTimes(2));
    // Both writes went through the two reasoning RPCs, and nothing else.
    expect(mockRpc.mock.calls.map((c) => c[0])).toEqual([
      "set_current_user_ai_reasoning",
      "clear_current_user_ai_reasoning",
    ]);
    for (const stub of [stubs.catalog, stubs.preference] as unknown as Record<string, unknown>[]) {
      for (const verb of ["insert", "update", "upsert", "delete"]) {
        expect(stub[verb]).toBeUndefined();
      }
    }
  });

  it.each([
    ["reasoning_not_selectable"],
    ["reasoning_level_not_supported"],
    ["model_required"],
    ["model_disabled"],
    ["model_missing"],
  ])("reports '%s' as a reasoning problem, never as 'pick another model'", async (reason) => {
    mockTables(rows(OPEN_35), prefRow(GEMINI_35.id));
    mockRpc.mockResolvedValue({ data: [{ saved: false, reason }], error: null });
    const { result } = await renderLoaded();
    await act(async () => {
      result.current.saveReasoning("high");
    });
    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith({
        title: "Reasoning unchanged",
        description:
          "That reasoning level is not available for your current model. Refresh and try again.",
        variant: "destructive",
      }),
    );
  });

  it.each([["missing_entitlement"], ["not_entitled"], ["inactive_entitlement"]])(
    "reports '%s' as an access problem",
    async (reason) => {
      mockTables(rows(OPEN_35), prefRow(GEMINI_35.id));
      mockRpc.mockResolvedValue({ data: [{ saved: false, reason }], error: null });
      const { result } = await renderLoaded();
      await act(async () => {
        result.current.saveReasoning("high");
      });
      await waitFor(() =>
        expect(mockToast).toHaveBeenCalledWith({
          title: "Reasoning unchanged",
          description: "Reasoning selection is not available for this account.",
          variant: "destructive",
        }),
      );
    },
  );

  it("never reports a success for a missing or malformed setter row", async () => {
    mockTables(rows(OPEN_35), prefRow(GEMINI_35.id));
    mockRpc.mockResolvedValue({ data: [], error: null });
    const { result } = await renderLoaded();
    await act(async () => {
      result.current.saveReasoning("high");
    });
    await waitFor(() => expect(mockToast).toHaveBeenCalled());
    expect(mockToast).not.toHaveBeenCalledWith(
      expect.objectContaining({ title: "Reasoning level updated" }),
    );
  });

  it("clears reasoning through clear_current_user_ai_reasoning, with no arguments", async () => {
    // Deliberately allowed even on a model closed to new reasoning choices:
    // leaving a manual level must never be blocked by the flag that controls
    // entering one.
    mockTables(rows(CLOSED_35), prefRow(GEMINI_35.id, "high"));
    mockRpc.mockResolvedValue({ data: [{ cleared: true, reason: "ok" }], error: null });
    const { result } = await renderLoaded();
    await act(async () => {
      result.current.clearReasoning();
    });
    await waitFor(() => expect(mockRpc).toHaveBeenCalledWith("clear_current_user_ai_reasoning"));
    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith({
        title: "Using automatic reasoning",
        description: "Paperlume will choose a reasoning level for each task.",
      }),
    );
  });

  it("treats an idempotent clear ('no_reasoning_preference') as success", async () => {
    mockTables(rows(GEMINI_35), prefRow(GEMINI_35.id));
    mockRpc.mockResolvedValue({
      data: [{ cleared: false, reason: "no_reasoning_preference" }],
      error: null,
    });
    const { result } = await renderLoaded();
    await act(async () => {
      result.current.clearReasoning();
    });
    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Using automatic reasoning" }),
      ),
    );
  });
});

describe("useAiModelSettings — structured rejections", () => {
  const entitlementReasons = ["missing_entitlement", "not_entitled", "inactive_entitlement"];
  const catalogReasons = ["unknown_model", "model_disabled", "model_not_selectable"];

  for (const reason of entitlementReasons) {
    it(`fails closed on '${reason}': access is refreshed and no success is reported`, async () => {
      const client = makeClient();
      const invalidate = vi.spyOn(client, "invalidateQueries");
      mockTables(rows(GEMINI_35, GEMINI_36), prefRow(null));
      mockRpc.mockResolvedValue({ data: [{ saved: false, reason }], error: null });
      const { result } = await renderLoaded(client);

      await act(async () => {
        result.current.saveModel(GEMINI_36.id);
      });
      await waitFor(() => expect(mockToast).toHaveBeenCalled());

      expect(mockToast).toHaveBeenCalledWith({
        title: "Model unchanged",
        description: "AI model selection is not available for this account.",
        variant: "destructive",
      });
      expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.access.current(USER) });
      expect(mockToast).not.toHaveBeenCalledWith(
        expect.objectContaining({ title: "AI model updated" }),
      );
    });
  }

  for (const reason of catalogReasons) {
    it(`refreshes stale catalog + preference on '${reason}'`, async () => {
      const client = makeClient();
      const invalidate = vi.spyOn(client, "invalidateQueries");
      mockTables(rows(GEMINI_35, GEMINI_36), prefRow(null));
      mockRpc.mockResolvedValue({ data: [{ saved: false, reason }], error: null });
      const { result } = await renderLoaded(client);

      await act(async () => {
        result.current.saveModel(GEMINI_36.id);
      });
      await waitFor(() => expect(mockToast).toHaveBeenCalled());

      expect(mockToast).toHaveBeenCalledWith({
        title: "Model unchanged",
        description:
          "That model is no longer available for selection. Refresh and choose another model.",
        variant: "destructive",
      });
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: queryKeys.aiModelSettings.catalog(USER),
      });
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: queryKeys.aiModelSettings.preference(USER),
      });
      expect(invalidate).not.toHaveBeenCalledWith({
        queryKey: queryKeys.access.current(USER),
      });
    });
  }

  it("does not report success for a malformed setter result", async () => {
    mockTables(rows(GEMINI_35, GEMINI_36), prefRow(null));
    mockRpc.mockResolvedValue({ data: [], error: null });
    const { result } = await renderLoaded();

    await act(async () => {
      result.current.saveModel(GEMINI_36.id);
    });
    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Could not update AI model" }),
      ),
    );
    expect(mockToast).not.toHaveBeenCalledWith(
      expect.objectContaining({ title: "AI model updated" }),
    );
  });

  it("never surfaces a raw backend error message", async () => {
    mockTables(rows(GEMINI_35, GEMINI_36), prefRow(null));
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: 'permission denied for table user_ai_preferences' },
    });
    const { result } = await renderLoaded();

    await act(async () => {
      result.current.saveModel(GEMINI_36.id);
    });
    await waitFor(() => expect(mockToast).toHaveBeenCalled());

    const shown = JSON.stringify(mockToast.mock.calls);
    expect(shown).not.toContain("permission denied");
    expect(mockToast).toHaveBeenCalledWith({
      title: "Could not update AI model",
      description: "Please try again.",
      variant: "destructive",
    });
  });
});

// ── ANTHROPIC-MODEL-UPGRADE-001D: the Claude 5.6 cutover ───────────────────

describe("useAiModelSettings — after the Claude 5.6 cutover", () => {
  const AFTER_CUTOVER = [
    "Gemini 3.5 Flash",
    "Gemini 3.6 Flash",
    "Gemini 3.7 Flash",
    "Gemini 3.8 Flash",
    "Claude Sonnet 5.6",
    "Claude Opus 5.6",
    "GPT-6.2 Sol",
  ];
  const BEFORE_CUTOVER = [
    "Gemini 3.5 Flash",
    "Gemini 3.6 Flash",
    "Gemini 3.7 Flash",
    "Gemini 3.8 Flash",
    "Claude Sonnet 5.5",
    "Claude Opus 5.5",
    "GPT-6.2 Sol",
  ];

  it.each([
    [CLAUDE_SONNET_56_OPENED, "max"],
    [CLAUDE_OPUS_56_OPENED, "high"],
    [CLAUDE_OPUS_56_OPENED, "xhigh"],
    [CLAUDE_SONNET_56_OPENED, null],
  ] as const)("shows a moved $display_name preference as an ordinary saved choice (%#)", async (opened, level) => {
    // The migration moves a 5.5 row to its 5.6 successor with the level kept,
    // so this is what that user's Settings reads next.
    mockTables(rows(...CLAUDE_56_CUTOVER_NINE), prefRow(opened.id, level));
    const { result } = await renderLoaded();
    expect(result.current.options.map((o) => o.displayName)).toEqual(AFTER_CUTOVER);
    expect(result.current.saved).toEqual({
      status: "active",
      modelId: opened.id,
      displayName: opened.display_name,
      selectable: true,
      option: optionOf(opened),
    });
    expect(result.current.savedReasoning).toEqual(
      level === null ? { status: "automatic" } : { status: "manual", level },
    );
    // Five levels, open to manual choice, with PaperLume's Automatic policy.
    expect(optionOf(opened)).toMatchObject({
      reasoningLevels: ["low", "medium", "high", "xhigh", "max"],
      reasoningSelectable: true,
      automaticAnalyzeReasoningLevel: "low",
      automaticSuggestReasoningLevel: "medium",
    });
  });

  it.each([CLAUDE_SONNET_55, CLAUDE_OPUS_55])(
    "shows a leftover $display_name preference as unavailable, never as in force",
    async (retired) => {
      // No such row should survive the cutover. If one did, the runtime routes
      // around it, and so must the description of it.
      mockTables(rows(...CLAUDE_56_CUTOVER_NINE), prefRow(retired.id, "max"));
      const { result } = await renderLoaded();
      expect(result.current.saved).toEqual({
        status: "unavailable",
        modelId: retired.id,
        displayName: retired.display_name,
      });
      expect(result.current.savedReasoning).toEqual({ status: "automatic" });
      expect(result.current.options.map((o) => o.id)).not.toContain(retired.id);
    },
  );

  it("re-reads the catalog when Settings reopens, so a cutover in between is shown", async () => {
    const client = makeClient();
    mockTables(rows(...LIVE_SEVEN_AND_STAGED_CLAUDE_56), prefRow(CLAUDE_SONNET_55.id, "max"));
    const first = await renderLoaded(client);
    expect(first.result.current.options.map((o) => o.displayName)).toEqual(BEFORE_CUTOVER);
    first.unmount();

    // The cutover commits while Settings is closed, moving this row.
    const after = mockTables(rows(...CLAUDE_56_CUTOVER_NINE), prefRow(CLAUDE_SONNET_56.id, "max"));
    const second = renderHook(() => useAiModelSettings(USER), { wrapper: wrapper(client) });
    await waitFor(() =>
      expect(second.result.current.options.map((o) => o.displayName)).toEqual(AFTER_CUTOVER),
    );
    expect(after.catalog.select).toHaveBeenCalledTimes(1);
    expect(second.result.current.saved).toMatchObject({
      status: "active",
      modelId: CLAUDE_SONNET_56.id,
      selectable: true,
    });
    expect(second.result.current.savedReasoning).toEqual({ status: "manual", level: "max" });
  });

  it("recovers an open dialog when a stale pick of a retired model is refused", async () => {
    mockTables(rows(...LIVE_SEVEN_AND_STAGED_CLAUDE_56), prefRow(CLAUDE_SONNET_55.id, "max"));
    const { result } = await renderLoaded();
    expect(result.current.options.map((o) => o.displayName)).toEqual(BEFORE_CUTOVER);

    mockTables(rows(...CLAUDE_56_CUTOVER_NINE), prefRow(CLAUDE_SONNET_56.id, "max"));
    mockRpc.mockResolvedValue({ data: [{ saved: false, reason: "model_disabled" }], error: null });
    await act(async () => {
      result.current.saveModel(CLAUDE_OPUS_55.id);
    });

    await waitFor(() => expect(result.current.options.map((o) => o.displayName)).toEqual(AFTER_CUTOVER));
    expect(result.current.saved).toMatchObject({ status: "active", modelId: CLAUDE_SONNET_56.id, selectable: true });
    expect(mockToast).toHaveBeenCalledWith({
      title: "Model unchanged",
      description: "That model is no longer available for selection. Refresh and choose another model.",
      variant: "destructive",
    });
  });

  it("recovers the same way when the save that waited on the cutover is refused with an error", async () => {
    // A save that was already waiting on the preference row when the cutover
    // committed is refused by the preference guard: a raised check violation,
    // which reaches `onError` rather than a structured reason.
    mockTables(rows(...LIVE_SEVEN_AND_STAGED_CLAUDE_56), prefRow(CLAUDE_SONNET_55.id, "max"));
    const client = makeClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = await renderLoaded(client);

    mockTables(rows(...CLAUDE_56_CUTOVER_NINE), prefRow(CLAUDE_SONNET_56.id, "max"));
    mockRpc.mockResolvedValue({
      data: null,
      error: { code: "23514", message: "AI model preference was not saved: that model is not open for selection" },
    });
    await act(async () => {
      result.current.saveModel(CLAUDE_OPUS_55.id);
    });

    await waitFor(() => expect(result.current.options.map((o) => o.displayName)).toEqual(AFTER_CUTOVER));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.aiModelSettings.catalog(USER) });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.aiModelSettings.preference(USER) });
    expect(result.current.saved).toMatchObject({ status: "active", modelId: CLAUDE_SONNET_56.id, selectable: true });
    // The generic message only: the server's own text never reaches the screen.
    expect(mockToast).toHaveBeenCalledWith({
      title: "Could not update AI model",
      description: "Please try again.",
      variant: "destructive",
    });
    expect(JSON.stringify(mockToast.mock.calls)).not.toContain("not open for selection");
  });

  it("refreshes the catalog with the preference after a reasoning save the cutover moved", async () => {
    // Settings stayed open across the cutover. The reasoning save lands on the
    // moved 5.6 row; re-reading only the preference would pair it with the
    // cached, staged 5.6 row and call a model the user can choose "no longer
    // offered".
    mockTables(rows(...LIVE_SEVEN_AND_STAGED_CLAUDE_56), prefRow(CLAUDE_SONNET_55.id, "max"));
    const { result } = await renderLoaded();

    mockTables(rows(...CLAUDE_56_CUTOVER_NINE), prefRow(CLAUDE_SONNET_56.id, "high"));
    mockRpc.mockResolvedValue({ data: [{ saved: true, reason: "ok" }], error: null });
    await act(async () => {
      result.current.saveReasoning("high");
    });

    await waitFor(() =>
      expect(result.current.saved).toEqual({
        status: "active",
        modelId: CLAUDE_SONNET_56.id,
        displayName: "Claude Sonnet 5.6",
        selectable: true,
        option: optionOf(CLAUDE_SONNET_56_OPENED),
      }),
    );
    expect(result.current.savedReasoning).toEqual({ status: "manual", level: "high" });
    expect(result.current.options.map((o) => o.displayName)).toEqual(AFTER_CUTOVER);
  });

  const WRITES: Array<[string, (r: ReturnType<typeof useAiModelSettings>) => void, unknown]> = [
    ["a model save", (r) => r.saveModel(CLAUDE_OPUS_56.id), [{ saved: true, reason: "ok", display_name: "Claude Opus 5.6" }]],
    ["a model clear", (r) => r.clearModel(), [{ cleared: true, reason: "ok" }]],
    ["an idempotent model clear", (r) => r.clearModel(), [{ cleared: false, reason: "no_preference" }]],
    ["a reasoning save", (r) => r.saveReasoning("max"), [{ saved: true, reason: "ok" }]],
    ["a reasoning clear", (r) => r.clearReasoning(), [{ cleared: true, reason: "ok" }]],
  ];

  it.each(WRITES)("re-reads the catalog and the preference after %s", async (_label, write, answer) => {
    const client = makeClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    mockTables(rows(...CLAUDE_56_CUTOVER_NINE), prefRow(CLAUDE_SONNET_56.id, "high"));
    mockRpc.mockResolvedValue({ data: answer, error: null });
    const { result } = await renderLoaded(client);

    await act(async () => {
      write(result.current);
    });
    await waitFor(() => expect(mockRpc).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.aiModelSettings.catalog(USER) }),
    );
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.aiModelSettings.preference(USER) });
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: queryKeys.access.current(USER) });
    expect(mockToast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive" }));
  });

  it("re-reads both after a raised reasoning-save error too", async () => {
    const client = makeClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    mockTables(rows(...CLAUDE_56_CUTOVER_NINE), prefRow(CLAUDE_SONNET_56.id, "high"));
    mockRpc.mockResolvedValue({ data: null, error: { message: "SENTINEL raised error" } });
    const { result } = await renderLoaded(client);

    await act(async () => {
      result.current.saveReasoning("max");
    });
    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith({
        title: "Could not update reasoning level",
        description: "Please try again.",
        variant: "destructive",
      }),
    );
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.aiModelSettings.catalog(USER) });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.aiModelSettings.preference(USER) });
    expect(JSON.stringify(mockToast.mock.calls)).not.toContain("SENTINEL");
  });
});

// ── GEMINI-HYDROGEN-ONLY-001D: the Gemini Hydrogen cutover ─────────────────

describe("useAiModelSettings — after the Gemini Hydrogen cutover", () => {
  const BEFORE_CUTOVER = [
    "Gemini 3.5 Flash",
    "Gemini 3.6 Flash",
    "Gemini 3.7 Flash",
    "Gemini 3.8 Flash",
    "Claude Sonnet 5.6",
    "Claude Opus 5.6",
    "GPT-6.2 Sol",
  ];
  const AFTER_CUTOVER = ["Gemini Hydrogen", "Claude Sonnet 5.6", "Claude Opus 5.6", "GPT-6.2 Sol"];

  it("offers exactly the seven live models while Gemini Helium and Gemini Hydrogen are staged", async () => {
    // The staging migration shipped no frontend change: this is the Settings
    // code users already run, reading the catalog that migration leaves.
    mockTables(rows(...GEMINI_STAGED_ELEVEN), prefRow(GEMINI_35.id, "minimal"));
    const { result } = await renderLoaded();
    expect(result.current.options.map((o) => o.displayName)).toEqual(BEFORE_CUTOVER);
    for (const staged of [GEMINI_HELIUM, GEMINI_HYDROGEN]) {
      expect(result.current.options.some((o) => o.id === staged.id)).toBe(false);
    }
    // A Flash choice is still an ordinary saved one, its manual level intact.
    expect(result.current.saved).toMatchObject({
      status: "active",
      modelId: GEMINI_35.id,
      displayName: "Gemini 3.5 Flash",
      selectable: true,
    });
    expect(result.current.savedReasoning).toEqual({ status: "manual", level: "minimal" });
  });

  it("offers exactly Gemini Hydrogen and the three paid models after the cutover", async () => {
    mockTables(rows(...GEMINI_HYDROGEN_CUTOVER_ELEVEN), prefRow(GEMINI_HYDROGEN.id));
    const { result } = await renderLoaded();
    expect(result.current.options.map((o) => o.displayName)).toEqual(AFTER_CUTOVER);
    // Hydrogen's row as the hook projects it: four levels, no Minimal and no
    // Max, open to manual choice, Automatic at Low for Analyze and Medium for
    // organization suggestions.
    expect(result.current.options[0]).toEqual({
      id: "google/gemini-4-hydrogen",
      provider: "google",
      displayName: "Gemini Hydrogen",
      enabled: true,
      selectable: true,
      reasoningLevels: ["low", "medium", "high", "xhigh"],
      automaticAnalyzeReasoningLevel: "low",
      automaticSuggestReasoningLevel: "medium",
      reasoningSelectable: true,
    });
    // No model a user can choose lists Minimal any more.
    expect(result.current.options.filter((o) => o.reasoningLevels.includes("minimal"))).toEqual([]);
    expect(result.current.saved).toEqual({
      status: "active",
      modelId: GEMINI_HYDROGEN.id,
      displayName: "Gemini Hydrogen",
      selectable: true,
      option: optionOf(GEMINI_HYDROGEN_OPENED),
    });
    expect(result.current.savedReasoning).toEqual({ status: "automatic" });
  });

  it.each([GEMINI_35, GEMINI_36, GEMINI_37, GEMINI_38, GEMINI_HELIUM])(
    "shows a leftover $display_name preference as unavailable, never as in force",
    async (retired) => {
      // The cutover refuses to run while a preference names a model it
      // retires, so no such row should survive it. If one did, the runtime
      // routes around it, and so must the description of it.
      mockTables(rows(...GEMINI_HYDROGEN_CUTOVER_ELEVEN), prefRow(retired.id, retired.reasoning_levels[0]));
      const { result } = await renderLoaded();
      expect(result.current.saved).toEqual({
        status: "unavailable",
        modelId: retired.id,
        displayName: retired.display_name,
      });
      expect(result.current.savedReasoning).toEqual({ status: "automatic" });
      expect(result.current.options.map((o) => o.id)).not.toContain(retired.id);
    },
  );

  it("re-reads the catalog when Settings reopens, so a cutover in between is shown", async () => {
    // The canary state first: an operator-written Hydrogen preference on the
    // staged row is in force, but not offered as a choice.
    const client = makeClient();
    mockTables(rows(...GEMINI_STAGED_ELEVEN), prefRow(GEMINI_HYDROGEN.id));
    const first = await renderLoaded(client);
    expect(first.result.current.options.map((o) => o.displayName)).toEqual(BEFORE_CUTOVER);
    expect(first.result.current.saved).toEqual({
      status: "active",
      modelId: GEMINI_HYDROGEN.id,
      displayName: "Gemini Hydrogen",
      selectable: false,
      option: optionOf(GEMINI_HYDROGEN),
    });
    expect(first.result.current.savedReasoning).toEqual({ status: "automatic" });
    first.unmount();

    // The cutover commits while Settings is closed; the same row is now an
    // ordinary choice among the four open models.
    const after = mockTables(rows(...GEMINI_HYDROGEN_CUTOVER_ELEVEN), prefRow(GEMINI_HYDROGEN.id));
    const second = renderHook(() => useAiModelSettings(USER), { wrapper: wrapper(client) });
    await waitFor(() =>
      expect(second.result.current.options.map((o) => o.displayName)).toEqual(AFTER_CUTOVER),
    );
    expect(after.catalog.select).toHaveBeenCalledTimes(1);
    expect(second.result.current.saved).toMatchObject({
      status: "active",
      modelId: GEMINI_HYDROGEN.id,
      selectable: true,
    });
  });

  it("recovers an open dialog when a stale pick of a retired Flash model is refused", async () => {
    mockTables(rows(...GEMINI_STAGED_ELEVEN), prefRow(null));
    const { result } = await renderLoaded();
    expect(result.current.options.map((o) => o.displayName)).toEqual(BEFORE_CUTOVER);

    mockTables(rows(...GEMINI_HYDROGEN_CUTOVER_ELEVEN), prefRow(null));
    mockRpc.mockResolvedValue({ data: [{ saved: false, reason: "model_disabled" }], error: null });
    await act(async () => {
      result.current.saveModel(GEMINI_36.id);
    });

    await waitFor(() => expect(result.current.options.map((o) => o.displayName)).toEqual(AFTER_CUTOVER));
    expect(result.current.saved).toEqual({ status: "none" });
    expect(mockToast).toHaveBeenCalledWith({
      title: "Model unchanged",
      description: "That model is no longer available for selection. Refresh and choose another model.",
      variant: "destructive",
    });
  });
});
