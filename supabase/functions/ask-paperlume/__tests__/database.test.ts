// @vitest-environment node
//
// Node rather than jsdom: the module runs in Deno and uses its `AbortSignal` and `crypto.subtle`.
import { createHash, createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { callDatabase, clientOptions, createSettlementClient, fingerprint, firstRow, hex, type ClientOptions, type DatabaseQuery } from "../database.ts";

describe("one call to the database", () => {
  const SECRET = "Key (title)=(SECRET) already exists";
  /** A call that ends like this. With `late`, its time bound ends it first. */
  async function call(end: () => unknown, late = false) {
    const controller = new AbortController();
    const bounds: number[] = [];
    const query = {
      abortSignal: async (signal: AbortSignal) => {
        expect(signal).toBe(controller.signal);
        if (late) controller.abort();
        return end();
      },
    } as unknown as DatabaseQuery;
    const createSignal = (ms: number) => (bounds.push(ms), controller.signal);
    return { result: await callDatabase(query, createSignal), bounds, longer: await callDatabase(query, createSignal, 7) };
  }
  const failed = (error: unknown) => () => ({ data: SECRET, error });
  const thrown = (error: unknown) => () => {
    throw error;
  };

  it("brings its data, also when there is none, and also when it only just came in time", async () => {
    for (const data of [[{ a: 1 }], null, false]) for (const late of [false, true]) expect((await call(() => ({ data, error: null }), late)).result).toEqual({ ok: true, data });
  });

  it("has the time bound it is given, or ten seconds", async () => {
    expect((await call(() => ({ data: 1, error: null }))).bounds).toEqual([10_000, 7]);
  });

  it.each<[string, () => unknown, late: boolean, code: string | null, timedOut: boolean]>([
    ["an SQLSTATE", failed({ message: SECRET, details: SECRET, hint: SECRET, code: "42501" }), false, "42501", false],
    ["an SQLSTATE with letters", failed({ message: SECRET, code: "P0001" }), false, "P0001", false],
    ["a code of the Data API", failed({ message: SECRET, code: "PGRST301" }), false, "PGRST301", false],
    ["a statement that PostgreSQL ended", failed({ message: SECRET, code: "57014" }), false, "57014", true],
    ["a refusal that came just before the time bound", failed({ message: SECRET, code: "42501" }), true, "42501", false],
    ["a Data API without a connection, which did nothing", failed({ message: SECRET, code: "PGRST000" }), false, "PGRST000", false],
    ["a Data API that waited for a connection in vain", failed({ message: SECRET, code: "PGRST003" }), false, "PGRST003", false],
    ["a connection that broke under the call, which may have been carried out", failed({ message: SECRET, code: "PGRST001" }), false, null, false],
    ["the same, as PostgreSQL says it", failed({ message: SECRET, code: "08006" }), false, null, false],
    ["a database that was shut down under the call", failed({ message: SECRET, code: "57P01" }), false, null, false],
    ["no answer", failed({ message: SECRET, code: "" }), false, null, false],
    ["no answer within the time bound", failed({ message: SECRET, code: "" }), true, null, true],
    ["an error without a code", failed({ message: SECRET }), false, null, false],
    ["an error that is only a text", failed(SECRET), false, null, false],
    ["the name of a network error", failed({ message: SECRET, code: "EPIPE" }), false, null, false],
    ["a code that is a number", failed({ message: SECRET, code: 42501 }), false, null, false],
    ["a code that is none", failed({ message: SECRET, code: SECRET }), false, null, false],
    ["a code with something behind it", failed({ message: SECRET, code: "42501\nSECRET" }), false, null, false],
    ["a call that throws", thrown(new Error(SECRET)), false, null, false],
    ["a call that throws a code", thrown({ message: SECRET, code: "42501" }), false, null, false],
    ["a call that its time bound ended", thrown(new DOMException(SECRET, "AbortError")), true, null, true],
    ["an answer that is no answer", () => undefined, false, null, false],
  ])("ends in a code, and never with a message: %s", async (_, end, late, code, timedOut) => {
    const { result } = await call(end, late);
    expect(result).toEqual({ ok: false, code, timedOut });
    expect(JSON.stringify(result)).not.toContain("SECRET");
  });
});

it("takes the first row of an answer, and only a row", () => {
  const row = { outcome: "claimed" };
  for (const data of [[row], [row, { outcome: "busy" }], row]) expect(firstRow(data)).toBe(row);
  for (const data of [[], [null], [[row]], ["claimed"], null, undefined, "claimed", true, 1]) expect([data, firstRow(data)]).toEqual([data, null]);
});

/** The variables the platform sets. */
const env = (values: Record<string, string>) => (name: string) => values[name];
const NEW_KEY = env({ SUPABASE_SECRET_KEYS: '{"default":"sb_secret_new"}', SUPABASE_SERVICE_ROLE_KEY: "old" });
const OLD_KEY = env({ SUPABASE_SERVICE_ROLE_KEY: "old" });
const NO_KEY = env({ SUPABASE_SECRET_KEYS: "{}", SUPABASE_SERVICE_ROLE_KEY: " ", SUPABASE_ANON_KEY: "anon" });

describe("the two clients", () => {
  afterEach(() => vi.restoreAllMocks());
  const bound = new AbortController().signal;
  const NO_SESSION = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };
  /** What the platform's `fetch` gets from a client with these options. */
  async function sent({ global: { fetch: send } }: ClientOptions, ...request: Parameters<ClientOptions["global"]["fetch"]>) {
    const fetched = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}"));
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(bound);
    await send(...request);
    expect(fetched).toHaveBeenCalledTimes(1);
    return { request: fetched.mock.calls[0], bounds: timeout.mock.calls };
  }

  it("send the token of the caller only with the caller's client, and keep no session", () => {
    expect(clientOptions(9, "Bearer token")).toEqual({ auth: NO_SESSION, global: { headers: { Authorization: "Bearer token" }, fetch: expect.any(Function) as unknown } });
    const server = clientOptions(9);
    expect(server).toEqual({ auth: NO_SESSION, global: { fetch: expect.any(Function) as unknown } });
    expect(Object.keys(server.global)).toEqual(["fetch"]);
  });

  it("send every request with a time bound: its own, or the client's", async () => {
    const own = new AbortController().signal;
    const init = { method: "POST", headers: { a: "b" }, body: "{}" };
    expect(await sent(clientOptions(9), "https://db.test/x", init)).toEqual({ request: ["https://db.test/x", { ...init, signal: bound }], bounds: [[9]] });
    vi.restoreAllMocks();
    expect(await sent(clientOptions(9), "https://db.test/x")).toEqual({ request: ["https://db.test/x", { signal: bound }], bounds: [[9]] });
    vi.restoreAllMocks();
    const kept = await sent(clientOptions(9), "https://db.test/x", { ...init, signal: own });
    expect([kept.request[1]?.signal === own, kept.bounds]).toEqual([true, []]);
  });

  it("are given the transport and the clock of a test", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}"));
    const createSignal = vi.fn(() => bound);
    await clientOptions(9, "Bearer token", fetchImpl, createSignal).global.fetch("https://db.test/x");
    expect([fetchImpl.mock.calls, createSignal.mock.calls]).toEqual([[["https://db.test/x", { signal: bound }]], [[9]]]);
  });

  it("give the server's one the server key, five seconds, and nothing of the caller", async () => {
    const made: [string, ClientOptions][] = [];
    const client = { rpc: () => undefined };
    const create = (key: string, options: ClientOptions) => (made.push([key, options]), client);
    expect([createSettlementClient(NEW_KEY, create), createSettlementClient(OLD_KEY, create)]).toEqual([client, client]);
    expect(made.map(([key]) => key)).toEqual(["sb_secret_new", "old"]);
    for (const [, options] of made) expect([options.auth, Object.keys(options.global)]).toEqual([NO_SESSION, ["fetch"]]);
    expect((await sent(made[0][1], "https://db.test/x")).bounds).toEqual([[5_000]]);
  });

  it("are not two without a server key", () => {
    const create = vi.fn();
    expect(createSettlementClient(NO_KEY, create)).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });
});

describe("the fingerprint of a request", () => {
  const TEXT = '[1,"Find papers about \u05d2\u05e8\u05dc\u05d9\u05df"]';

  it("is the same for the same text, and another for another text or key", async () => {
    const all = await Promise.all([fingerprint(NEW_KEY, TEXT), fingerprint(NEW_KEY, `${TEXT} `), fingerprint(NEW_KEY, ""), fingerprint(OLD_KEY, TEXT)]);
    expect(all.filter((value) => !/^[0-9a-f]{64}$/.test(value ?? ""))).toEqual([]);
    expect(new Set(all).size).toBe(4);
    expect(await fingerprint(NEW_KEY, TEXT)).toBe(all[0]);
  });

  it("cannot be worked out from the text, and is not signed with the server key itself", async () => {
    const made = await fingerprint(OLD_KEY, TEXT);
    expect([createHash("sha256").update(TEXT).digest("hex"), createHmac("sha256", "old").update(TEXT).digest("hex"), createHash("sha256").update(`old${TEXT}`).digest("hex")]).not.toContain(made);
  });

  it("is null without a server key", async () => {
    expect(await fingerprint(NO_KEY, TEXT)).toBeNull();
    expect(await fingerprint(() => null, TEXT)).toBeNull();
  });
});

it("writes bytes as two hexadecimal digits each", () => {
  expect(hex(new Uint8Array([0, 1, 15, 16, 171, 255]).buffer)).toBe("00010f10abff");
});
