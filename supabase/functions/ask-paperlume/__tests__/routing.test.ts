// @vitest-environment node
//
// Node rather than jsdom: the module runs in Deno and hashes with `crypto.subtle`.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ASK_DISCLOSURE_TEXT, ASK_NOT_SENT, ASK_SENT, type AskSelection, type AskSelectionProblem } from "../../_shared/askPaperLume/contract.ts";
import type { CallerClient } from "../database.ts";
import { modelOptions, readCatalog, resolveRoute, type Catalog } from "../routing.ts";
import { account, Backend, CATALOG, DEFAULT, id, type Account, type Fault, type Row } from "./support.ts";

const HYDROGEN = "google/gemini-4-hydrogen";
const OPUS = "anthropic/claude-opus-5-6";
const SOL = "openai/gpt-6.2-sol";
const pick = (model: string | null, reasoning: string | null = null): AskSelection => ({ model, reasoning });
/** The catalog with one row changed. */
const rows = (modelId: string, changes: Row): Row[] => CATALOG().map((row) => (row.id === modelId ? { ...row, ...changes } : row));
const signal = () => new AbortController().signal;
const KEYS = (name: string): string | null => `the key in ${name}`;

interface Setting {
  readonly who?: Partial<Account>;
  readonly rows?: Row[];
  readonly systemDefault?: Catalog["systemDefault"];
  readonly readKey?: typeof KEYS;
}
const GOOGLE_DEFAULT: Catalog["systemDefault"] = { provider: "google", providerModel: "gemini-4-hydrogen" };
/** What the function reads for an account that may choose, unless `who` says otherwise. The double knows no table but the catalog. */
async function catalogOf({ who, rows: held, systemDefault = GOOGLE_DEFAULT, readKey = KEYS }: Setting = {}): Promise<Catalog> {
  const backend = new Backend();
  backend.add("tester", account(1, { canChoose: true, ...who }));
  if (held) backend.catalog = held;
  const catalog = await readCatalog(backend.caller("Bearer tester"), signal, systemDefault, readKey);
  if (!catalog) throw new Error("no catalog");
  return catalog;
}
const resolve = async (selection: AskSelection, setting?: Setting) => resolveRoute(await catalogOf(setting), selection);
async function routeOf(selection: AskSelection, setting?: Setting) {
  const resolved = await resolve(selection, setting);
  if (!resolved.ok) throw new Error(resolved.problem);
  return resolved.route;
}

describe("the route of a message", () => {
  it("is PaperLume's default model at its Automatic level, for everybody who asks for that", async () => {
    const expected = {
      model: { provider: "google", providerModel: "gemini-4-hydrogen" },
      source: "system_default",
      policy: { reasoning: { kind: "level", level: "medium" }, maxOutputTokens: 32_768 },
      apiKey: "the key in GEMINI_API_KEY",
      disclosure: { version: 1, provider: "google", provider_name: "Google", model: HYDROGEN, model_name: "Gemini Hydrogen", reasoning: { source: "automatic", level: "medium" }, sent: ASK_SENT, not_sent: ASK_NOT_SENT },
      confirmation: expect.stringMatching(/^[0-9a-f]{64}$/) as string,
    };
    // The default need not be open to a choice.
    for (const setting of [{}, { who: { canChoose: false } }, { rows: rows(HYDROGEN, { selectable: false, reasoning_selectable: false }) }]) expect(await routeOf(DEFAULT, setting)).toEqual(expected);
  });

  it("is the chosen model at the chosen level, with the key of its own provider", async () => {
    expect(await routeOf(pick(OPUS, "high"))).toMatchObject({
      model: { provider: "anthropic", providerModel: "claude-opus-5-6" },
      source: "request",
      policy: { reasoning: { kind: "level", level: "high" } },
      apiKey: "the key in ANTHROPIC_API_KEY",
      disclosure: { provider: "anthropic", provider_name: "Anthropic", model: OPUS, model_name: "Claude Opus 5.6", reasoning: { source: "manual", level: "high" } },
    });
    expect(await routeOf(pick(SOL))).toMatchObject({
      model: { provider: "openai", providerModel: "gpt-6.2-sol" },
      source: "request",
      apiKey: "the key in OPENAI_API_KEY",
      disclosure: { provider: "openai", provider_name: "OpenAI", model: SOL, reasoning: { source: "automatic", level: "medium" } },
    });
    // A model whose levels are not open to a choice still has its Automatic one.
    expect(await routeOf(pick(OPUS), { rows: rows(OPUS, { reasoning_selectable: false }) })).toMatchObject({ disclosure: { reasoning: { source: "automatic", level: "medium" } } });
  });

  const only = (missing: string) => (name: string) => (name === missing ? null : KEYS(name));
  it.each<[string, AskSelection, Setting, AskSelectionProblem]>([
    ["a choice of an account that may not choose", pick(OPUS), { who: { canChoose: false } }, "choice_not_allowed"],
    ["the same, although it is the default model", pick(HYDROGEN), { who: { canChoose: false } }, "choice_not_allowed"],
    ["the same, although there is no such model", pick("google/none"), { who: { canChoose: false } }, "choice_not_allowed"],
    ["a level alone of an account that may not choose", { model: null, reasoning: "high" }, { who: { canChoose: false } }, "choice_not_allowed"],
    ["a model that is not in the catalog", pick("anthropic/claude-opus-9"), {}, "model_unavailable"],
    ["the provider's name of a model in place of its id", pick("claude-opus-5-6"), {}, "model_unavailable"],
    ["a disabled model", pick(OPUS), { rows: rows(OPUS, { enabled: false }) }, "model_unavailable"],
    ["a model that is not selectable", pick(OPUS), { rows: rows(OPUS, { selectable: false }) }, "model_unavailable"],
    ["a model that is enabled with a word", pick(OPUS), { rows: rows(OPUS, { enabled: "true" }) }, "model_unavailable"],
    ["a model that is selectable with a number", pick(OPUS), { rows: rows(OPUS, { selectable: 1 }) }, "model_unavailable"],
    ["a model with a blank behind its id", pick(`${OPUS} `), { rows: rows(OPUS, { id: `${OPUS} ` }) }, "model_unavailable"],
    ["a model of a provider without an adapter", pick(OPUS), { rows: rows(OPUS, { provider: "mistral" }) }, "model_unavailable"],
    ["a model without a key for its provider", pick(OPUS), { readKey: only("ANTHROPIC_API_KEY") }, "model_unavailable"],
    ["a model whose key is blank", pick(SOL), { readKey: (name) => (name === "OPENAI_API_KEY" ? " " : KEYS(name)) }, "model_unavailable"],
    ["a model with a blank around its wire name", pick(OPUS), { rows: rows(OPUS, { provider_model: "claude-opus-5-6 " }) }, "model_unavailable"],
    ["a model without a name to show", pick(OPUS), { rows: rows(OPUS, { display_name: "" }) }, "model_unavailable"],
    ["a model without an Automatic level", pick(OPUS, "high"), { rows: rows(OPUS, { auto_suggest_reasoning_level: null }) }, "model_unavailable"],
    ["a model whose Automatic level is not in its list", pick(OPUS, "high"), { rows: rows(OPUS, { reasoning_levels: ["low", "high"] }) }, "model_unavailable"],
    ["a model whose Automatic level it would refuse", pick(HYDROGEN), { rows: rows(HYDROGEN, { reasoning_levels: ["minimal", "low"], auto_suggest_reasoning_level: "minimal" }) }, "model_unavailable"],
    ["a model whose levels are no list", pick(OPUS), { rows: rows(OPUS, { reasoning_levels: "low,medium,high" }) }, "model_unavailable"],
    ["a level that is not in the list of the model", pick(OPUS, "high"), { rows: rows(OPUS, { reasoning_levels: ["low", "medium"] }) }, "reasoning_unavailable"],
    ["a level that only another model of the provider accepts", pick(HYDROGEN, "minimal"), { rows: rows(HYDROGEN, { reasoning_levels: ["minimal", "low", "medium"] }) }, "reasoning_unavailable"],
    ["a level that the provider does not have", pick(SOL, "off"), { rows: rows(SOL, { reasoning_levels: ["off", "medium"] }) }, "reasoning_unavailable"],
    ["a level that is none", pick(OPUS, "extreme"), { rows: rows(OPUS, { reasoning_levels: ["medium", "extreme"] }) }, "reasoning_unavailable"],
    ["a level of a model whose levels are not selectable, even the Automatic one", pick(OPUS, "medium"), { rows: rows(OPUS, { reasoning_selectable: false }) }, "reasoning_unavailable"],
    ["a level of a model whose levels are selectable with a number", pick(OPUS, "high"), { rows: rows(OPUS, { reasoning_selectable: 1 }) }, "reasoning_unavailable"],
    ["a default that is not in the catalog", DEFAULT, { systemDefault: { provider: "google", providerModel: "gemini-3.8-flash" } }, "default_unavailable"],
    ["a default whose name only another provider has", DEFAULT, { rows: rows(HYDROGEN, { provider: "openai" }) }, "default_unavailable"],
    ["a disabled default", DEFAULT, { rows: rows(HYDROGEN, { enabled: false }) }, "default_unavailable"],
    ["a default without a key", DEFAULT, { readKey: only("GEMINI_API_KEY") }, "default_unavailable"],
  ])("is refused, and replaced by nothing, for %s", async (_, selection, setting, problem) => {
    expect(await resolve(selection, setting)).toEqual({ ok: false, problem });
  });

  // The catalog as the migrations leave it (20261224120807, 20261220215316, 20261224231518).
  const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
  const LIVE = [
    ...rows(OPUS, { reasoning_levels: EFFORTS }).map((row) => (row.id === SOL ? { ...row, reasoning_levels: EFFORTS } : row)),
    { ...CATALOG()[0], id: "anthropic/claude-sonnet-5-6", provider_model: "claude-sonnet-5-6", display_name: "Claude Sonnet 5.6", reasoning_levels: EFFORTS },
  ];
  it.each([
    [OPUS, { low: 8192, medium: 8192, high: 8192, xhigh: 8192, max: 8192 }],
    ["anthropic/claude-sonnet-5-6", { low: 8192, medium: 8192, high: 8192, xhigh: 8192, max: 8192 }],
    [SOL, { low: 8192, medium: 8192, high: 8192, xhigh: 8192, max: 8192 }],
    [HYDROGEN, { low: 32_768, medium: 32_768, high: 65_536, xhigh: 65_536 }],
  ])("has the output ceiling of its model and level: %s", async (model, ceilings) => {
    expect(modelOptions(await catalogOf({ rows: LIVE })).find((option) => option.id === model)?.levels).toEqual(Object.keys(ceilings));
    for (const [level, ceiling] of Object.entries(ceilings)) expect([level, (await routeOf(pick(model, level), { rows: LIVE })).policy]).toEqual([level, { reasoning: { kind: "level", level }, maxOutputTokens: ceiling }]);
  });
});

describe("the models an account may choose from", () => {
  it("are the usable rows that are open to a choice, with the levels that would be accepted", async () => {
    const held = [...rows(HYDROGEN, { reasoning_levels: ["minimal", "low", "medium", "max", "extreme"] }), { ...CATALOG()[0], id: "a", selectable: false }, { ...CATALOG()[0], id: "b", enabled: false }];
    held[2] = { ...held[2], reasoning_selectable: false };
    expect(modelOptions(await catalogOf({ rows: held }))).toEqual([
      { id: OPUS, name: "Claude Opus 5.6", provider: "anthropic", provider_name: "Anthropic", automatic: "medium", levels: ["low", "medium", "high", "xhigh", "max"] },
      { id: HYDROGEN, name: "Gemini Hydrogen", provider: "google", provider_name: "Google", automatic: "medium", levels: ["low", "medium"] },
      { id: SOL, name: "GPT-6.2 Sol", provider: "openai", provider_name: "OpenAI", automatic: "medium", levels: [] },
    ]);
  });

  it("are none without the right to choose, which neither a role nor the pilot gives", async () => {
    for (const role of ["owner", "manager", null] as const) {
      expect(modelOptions(await catalogOf({ who: { role, pilot: true, canChoose: false } }))).toEqual([]);
      expect(modelOptions(await catalogOf({ who: { role, pilot: false, canChoose: true } }))).toHaveLength(3);
    }
  });
});

describe("the catalog", () => {
  const answered = (data: unknown) => ({ abortSignal: async () => ({ data, error: null }) });
  /** A client that returns only the columns it is asked for, as the Data API does. */
  function client(access: unknown, held: Row[], asked: unknown[] = []): CallerClient {
    return {
      rpc: (fn: string) => (asked.push(fn), answered(access)),
      from: (table: string) => ({
        select: (columns: string) => {
          asked.push(table);
          const query = {
            ...answered(held.map((row) => Object.fromEntries(columns.split(",").map((column) => [column, row[column]])))),
            order: (...by: unknown[]) => (asked.push(by), query),
            limit: (most: number) => (asked.push(most), query),
          };
          return query;
        },
      }),
    } as unknown as CallerClient;
  }
  const ALLOWED = [{ role: null, can_select_ai_model: true }];
  const readWith = (access: unknown, held = CATALOG(), asked?: unknown[]) => readCatalog(client(access, held, asked), signal, GOOGLE_DEFAULT, KEYS);

  it("is asked for once, in its own order, with every column that is used, and the account beside it. Nothing else is read", async () => {
    const asked: unknown[] = [];
    expect(await readWith(ALLOWED, CATALOG(), asked)).toEqual(await catalogOf());
    expect(asked).toEqual(["get_current_user_access", "ai_model_catalog", ["sort_order", { ascending: true }], ["id", { ascending: true }], 200]);
  });

  it("lets an account choose only if the database says so in one word", async () => {
    for (const [value, expected] of [[true, true], [false, false], [null, false], [undefined, false], ["true", false], [1, false]]) expect([value, (await readWith([{ role: "owner", can_select_ai_model: value }]))?.canChoose]).toEqual([value, expected]);
  });

  it("is null when the account, the rows or a part of them cannot be read", async () => {
    const failing = async (call: "access" | "catalog", fault: Fault) => {
      const backend = new Backend();
      backend.add("tester", account(1, { canChoose: true }));
      backend.fail(call, fault);
      return readCatalog(backend.caller("Bearer tester"), signal, GOOGLE_DEFAULT, KEYS);
    };
    for (const call of ["access", "catalog"] as const) for (const fault of [{ code: "42501" }, "unreachable"] as const) expect([call, fault, await failing(call, fault)]).toEqual([call, fault, null]);
    for (const access of [[], null, "yes", [null]]) expect([access, await readWith(access)]).toEqual([access, null]);
    const page = (length: number) => Array.from({ length }, (_, n) => ({ ...CATALOG()[0], id: id(n) }));
    expect(await readWith(ALLOWED, page(200))).toBeNull();
    expect((await readWith(ALLOWED, page(199)))?.models).toHaveLength(199);
    const readRows = (data: unknown) => readCatalog({ ...client(ALLOWED, []), from: () => ({ select: () => ({ order: () => ({ order: () => ({ limit: () => answered(data) }) }) }) }) } as unknown as CallerClient, signal, GOOGLE_DEFAULT, KEYS);
    expect(await readRows({ rows: CATALOG() })).toBeNull();
    // A row that is none is passed over, like one that cannot be used.
    expect((await readRows([null, "row", ...CATALOG()]))?.models).toHaveLength(3);
  });
});

describe("what the user confirms", () => {
  const CONTRACT = "../../_shared/askPaperLume/contract.ts";
  afterEach(() => {
    vi.doUnmock(CONTRACT);
    vi.resetModules();
  });
  const confirmed = async (selection: AskSelection, setting?: Setting) => (await routeOf(selection, setting)).confirmation;
  /** The same choice in a version of the function whose disclosure says something else. */
  async function confirmedWith(changes: Record<string, unknown>) {
    vi.resetModules();
    vi.doMock(CONTRACT, async (original) => ({ ...(await original<Record<string, unknown>>()), ...changes }));
    const resolved = await (await import("../routing.ts")).resolveRoute(await catalogOf(), pick(OPUS));
    return resolved.ok ? resolved.route.confirmation : resolved.problem;
  }

  it("has to be confirmed again when any of it changes: who gets the message, how it is read, or what is sent", async () => {
    const all = [
      await confirmed(pick(OPUS)),
      await confirmed(pick(OPUS), { rows: rows(OPUS, { provider: "openai" }) }),
      await confirmed(pick(OPUS), { rows: rows(OPUS, { provider_model: "claude-opus-5-6-20261224" }) }),
      await confirmed(pick(OPUS), { rows: rows(OPUS, { display_name: "Claude Opus" }) }),
      await confirmed(pick("anthropic/opus"), { rows: rows(OPUS, { id: "anthropic/opus" }) }),
      await confirmed(pick(OPUS), { rows: rows(OPUS, { auto_suggest_reasoning_level: "high" }) }),
      await confirmed(pick(OPUS, "high")),
      await confirmed(pick(OPUS, "medium")),
      await confirmedWith({ ASK_DISCLOSURE_VERSION: 2 }),
      await confirmedWith({ ASK_SENT: [...ASK_SENT, "papers"] }),
      await confirmedWith({ ASK_NOT_SENT: ASK_NOT_SENT.slice(1) }),
      await confirmedWith({ ASK_DISCLOSURE_TEXT: { ...ASK_DISCLOSURE_TEXT, message: "What you type is sent." } }),
    ];
    expect(all.filter((value) => !/^[0-9a-f]{64}$/.test(value))).toEqual([]);
    expect(new Set(all).size).toBe(all.length);
    expect(await confirmedWith({})).toBe(all[0]);
  });

  it("stays confirmed when anything else changes", async () => {
    const first = await confirmed(pick(OPUS));
    for (const setting of [
      { who: { ...account(2), canChoose: true, role: "manager" } },
      { readKey: () => "another key" },
      { systemDefault: { provider: "openai", providerModel: "gpt-6.2-sol" } },
      { rows: CATALOG().reverse() },
      { rows: rows(OPUS, { reasoning_levels: ["medium"], reasoning_selectable: false }) },
      { rows: rows(HYDROGEN, { enabled: false }) },
    ] satisfies Setting[]) expect(await confirmed(pick(OPUS), setting)).toBe(first);
    // The default model is the same recipient, whether it was picked or not.
    expect(await confirmed(DEFAULT)).toBe(await confirmed(pick(HYDROGEN)));
  });
});
