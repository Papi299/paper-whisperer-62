/**
 * Doubles for the tests of ask-paperlume: the database as the service sees it, and
 * three providers. The rules for a paid request are those of
 * `20261231193500_add_assistant_requests.sql`. That the real database follows them is
 * proven elsewhere: pgTAP suite 042, and the service lane of `scripts/e2e-local.mjs`,
 * which runs the same handler against it.
 */
import { createHash } from "node:crypto";
import { AGE_INDEXING, DESIGN_EVIDENCE } from "../../_shared/librarySearch/answer.ts";
import type { LibrarySearchRequest, SearchEdit } from "../../_shared/librarySearch/contract.ts";
import { ASK_VERSION, readAskRequest, type AskMessageRequest, type AskOptions, type AskResponse, type AskRunRequest, type AskSelection, type AskStep } from "../../_shared/askPaperLume/contract.ts";
import { readAskResponse } from "../../../../src/lib/askPaperLume/response.ts";
import type { CallerClient, DatabaseQuery, SettlementClient } from "../database.ts";
import { handleAskRequest, type AskDeps } from "../handler.ts";

export type Row = Record<string, unknown>;
export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

// ── Accounts, models and the claim ─────────────────────────────────────────

export interface Account {
  readonly userId: string;
  pilot: boolean;
  role: "owner" | "manager" | null;
  canChoose: boolean;
  exempt: boolean;
  quota: number;
  used: number;
}

export const account = (n: number, changes: Partial<Account> = {}): Account => ({ userId: id(n), pilot: true, role: null, canChoose: false, exempt: false, quota: 5, used: 0, ...changes });

/** One active model of each provider, as in the catalog. */
export const CATALOG = (): Row[] =>
  [
    ["anthropic/claude-opus-5-6", "anthropic", "claude-opus-5-6", "Claude Opus 5.6", ["low", "medium", "high", "xhigh", "max"]],
    ["google/gemini-4-hydrogen", "google", "gemini-4-hydrogen", "Gemini Hydrogen", ["low", "medium", "high", "xhigh"]],
    ["openai/gpt-6.2-sol", "openai", "gpt-6.2-sol", "GPT-6.2 Sol", ["low", "medium", "high", "xhigh", "max"]],
  ].map(([modelId, provider, providerModel, name, levels]) => ({
    id: modelId,
    provider,
    provider_model: providerModel,
    display_name: name,
    enabled: true,
    selectable: true,
    reasoning_levels: levels,
    reasoning_selectable: true,
    auto_suggest_reasoning_level: "medium",
  }));

/**
 * How a call to the database fails. `lost` is an answer that never came, although the call was carried out. A `late` call is
 * carried out when the test says so (`deliver`), long after its caller has given up. `too_late` is a time bound that ran out.
 */
export type Fault = { readonly code: string } | "unreachable" | "lost" | "late" | "too_late";
export type Call = "auth" | "gate" | "access" | "catalog" | "claim" | "start" | "search" | "settle" | "usage";

/** A row of `assistant_requests`, with its lease in seconds of `Backend.now`. */
export interface Held {
  status: "reserved" | "started" | "answered" | "unanswered" | "cancelled" | "interrupted";
  readonly attempt: string;
  readonly fingerprint: string;
  returned: boolean;
  lease: number;
}
const OPEN = (row: Held) => row.status === "reserved" || row.status === "started";

/** A paper as a page shows it. */
export const paper = (n: number, changes: Row = {}): Row => ({ id: id(n), title: `Paper ${n}`, year: 2024, journal: null, authors: { names: [], total: 0 }, assigned_study_type: null, recorded_types: [], ...changes });

/** The answer of a library whose papers all meet every part of the request. */
export function found(request: LibrarySearchRequest, papers: readonly Row[]): Row {
  const all = papers.length;
  const counts = { alone: all, without: all, unrecorded: 0 };
  const limits = Object.keys(request.limits);
  const split = (names: readonly string[], theirs?: string) => Object.fromEntries([["of", all], ...names.map((name) => [name, name === theirs ? all : 0])]);
  const [design, age] = [limits.includes("study_design"), limits.includes("indexed_age")];
  const page = papers.slice(request.page.offset, request.page.offset + request.page.limit);
  return {
    version: 1,
    status: "ok",
    scope: { kind: request.scope.kind, papers: all },
    total: all,
    constraints: [...request.concepts.map(({ ref, role }) => ({ kind: "concept", ref, role, ...counts })), ...limits.map((kind) => ({ kind, ...counts }))],
    study_design: design ? split(DESIGN_EVIDENCE, "recorded_match") : null,
    indexed_age: age ? split(AGE_INDEXING, "adult_only") : null,
    missing: split(["year", "abstract", "headings", "study_design"]),
    page: { ...request.page, returned: page.length },
    papers: page.map((entry) => ({ ...entry, study_design: design ? "recorded_match" : null, indexed_age: age ? "adult_only" : null, matches: {} })),
    ordered_ids: request.include.ordered_ids > 0 ? { ids: papers.map((entry) => entry.id), omitted: 0 } : null,
    facets: null,
  };
}
/** The answer of an empty library to any request. */
export const nothingFound = (request: LibrarySearchRequest): Row => found(request, []);

/** One database for any number of instances of the function. */
export class Backend {
  readonly accounts = new Map<string, Account>();
  catalog = CATALOG();
  /** Every call, in order. */
  readonly calls: Call[] = [];
  readonly searches: LibrarySearchRequest[] = [];
  readonly requests = new Map<string, Held>();
  /** Calls that are still on their way. */
  private readonly underway: (() => unknown)[] = [];
  /** What happens elsewhere as soon as a call of this kind was carried out. */
  readonly after = new Map<Call, () => unknown>();
  readonly usage: Row[] = [];
  readonly logs: string[] = [];
  readonly faults = new Map<Call, Fault[]>();
  answer: (request: LibrarySearchRequest) => unknown = nothingFound;
  serverKey: string | null = "test-server-key";
  now = 0;

  add(token: string, who: Account): Account {
    this.accounts.set(token, who);
    return who;
  }
  /** Let the next calls of one kind fail, in this order. */
  fail(call: Call, ...faults: Fault[]) {
    this.faults.set(call, faults);
  }
  count = (call: Call) => this.calls.filter((name) => name === call).length;
  /** Let every `late` call arrive, and see what the database would have answered. */
  deliver = () => this.underway.splice(0).map((work) => (work() as Row[])[0]);
  /** The request of an account as it stands: its status, and whether its unit went back. */
  held = (who: Account, requestId: string) => this.requests.get(`${who.userId}/${requestId}`);

  private query(call: Call, work: () => unknown): DatabaseQuery {
    const run = async (signal?: AbortSignal): Promise<{ data: unknown; error: unknown }> => {
      this.calls.push(call);
      const fault = this.faults.get(call)?.shift();
      if (fault === "lost") work();
      if (fault === "late") this.underway.push(work);
      if (fault === "too_late") (signal as (AbortSignal & { end?: () => void }) | undefined)?.end?.();
      // What postgrest-js returns when its fetch fails: a message and no code.
      if (typeof fault === "string") return { data: null, error: { message: "SECRET-ERROR-TEXT", code: "" } };
      if (fault) return { data: null, error: { message: "SECRET-ERROR-TEXT", details: "SECRET-ERROR-TEXT", ...fault } };
      try {
        const data = work();
        this.after.get(call)?.();
        return { data, error: null };
      } catch (error) {
        return { data: null, error: { message: "SECRET-ERROR-TEXT", code: (error as Error).message } };
      }
    };
    return { abortSignal: (signal) => run(signal), then: (done, failed) => run().then(done, failed) };
  }

  private claim(who: Account, { p_request_id, p_attempt_id, p_fingerprint }: Row): Row[] {
    if (!who.pilot) throw new Error("42501");
    const own = [...this.requests].filter(([name]) => name.startsWith(who.userId)).map(([, row]) => row);
    for (const row of own) if (OPEN(row) && row.lease <= this.now) row.status = row.status === "reserved" ? "cancelled" : "interrupted";
    const known = this.held(who, String(p_request_id));
    const open = known ?? own.find(OPEN);
    const wait = open && OPEN(open) ? open.lease - this.now : null;
    if (known) return [{ outcome: this.seen(known, p_fingerprint), retry_after_seconds: known.fingerprint === p_fingerprint ? wait : null, unit_returned: known.returned }];
    if (open) return [{ outcome: "busy", retry_after_seconds: wait, unit_returned: null }];
    this.requests.set(`${who.userId}/${String(p_request_id)}`, { status: "reserved", attempt: String(p_attempt_id), fingerprint: String(p_fingerprint), returned: false, lease: this.now + 30 });
    return [{ outcome: "claimed", retry_after_seconds: null, unit_returned: null }];
  }

  /** How a request looks to whoever does not hold it. */
  private seen = (row: Held, fingerprint: unknown) => (row.fingerprint !== fingerprint ? "conflict" : OPEN(row) ? "in_progress" : row.status);

  private start(who: Account, { p_request_id, p_attempt_id }: Row): Row[] {
    if (!who.pilot) throw new Error("42501");
    const row = this.held(who, String(p_request_id));
    const quota = { plan: "free", period_type: "lifetime", quota: who.quota, reset_at: null };
    if (row?.attempt !== p_attempt_id || row?.status !== "reserved" || row.lease <= this.now) return [{ outcome: "not_reserved", reason: null, plan: null, period_type: null, used: null, quota: null, remaining: null, reset_at: null }];
    if (!who.exempt && who.used >= who.quota) {
      this.requests.delete(`${who.userId}/${String(p_request_id)}`);
      return [{ ...quota, outcome: "quota_denied", reason: "quota_exceeded", used: who.used, remaining: 0 }];
    }
    who.used += 1;
    Object.assign(row, { status: "started", lease: this.now + 180 });
    return [{ ...quota, outcome: "started", reason: "ok", used: who.used, remaining: who.quota - who.used }];
  }

  private settle({ p_user_id, p_request_id, p_attempt_id, p_fingerprint, p_outcome }: Row): Row[] {
    const key = `${String(p_user_id)}/${String(p_request_id)}`;
    if (!this.requests.has(key) && p_outcome === "unanswered") this.requests.set(key, { status: "cancelled", attempt: String(p_attempt_id), fingerprint: String(p_fingerprint), returned: false, lease: this.now });
    const row = this.requests.get(key);
    if (!row) return [{ owned: false, outcome: "unknown", unit_returned: false }];
    const owned = row.attempt === p_attempt_id;
    if (owned && row.status === "reserved") row.status = "cancelled";
    else if (owned && (row.status === "started" || row.status === "interrupted")) {
      row.status = p_outcome as Held["status"];
      row.returned = p_outcome === "unanswered";
      if (row.returned) for (const who of this.accounts.values()) if (who.userId === p_user_id) who.used -= 1;
    }
    return [{ owned, outcome: owned ? row.status : this.seen(row, p_fingerprint), unit_returned: row.returned }];
  }

  caller(authorization: string): CallerClient {
    const who = this.accounts.get(authorization.replace("Bearer ", ""));
    const access = () => [{ role: who?.role ?? null, can_select_ai_model: who?.canChoose ?? false }];
    const rpc = (fn: string, args?: Row) => {
      if (fn === "can_use_assistant_pilot") return this.query("gate", () => who?.pilot ?? false);
      if (fn === "get_current_user_access") return this.query("access", access);
      if (fn === "claim_assistant_request") return this.query("claim", () => this.claim(who as Account, args as Row));
      if (fn === "start_assistant_request") return this.query("start", () => this.start(who as Account, args as Row));
      if (fn !== "search_library_structured") throw new Error(`the caller's client may not call ${fn}`);
      return this.query("search", () => {
        if (!who?.pilot) throw new Error("42501");
        const request = args?.p_request as LibrarySearchRequest;
        this.searches.push(request);
        // As it comes over the wire.
        return JSON.parse(JSON.stringify(this.answer(request))) as unknown;
      });
    };
    const rows = this.query("catalog", () => this.catalog);
    const ordered = { ...rows, order: () => ordered, limit: () => ordered };
    return {
      auth: {
        getUser: async () => {
          this.calls.push("auth");
          const fault = this.faults.get("auth")?.shift();
          if (fault) return { data: { user: null }, error: typeof fault === "string" ? { name: "AuthRetryableFetchError", status: 0 } : { status: Number(fault.code) } };
          return who ? { data: { user: { id: who.userId, email: `SENTINEL-${Number(who.userId.slice(-12))}@example.test` } }, error: null } : { data: { user: null }, error: { name: "AuthApiError", status: 401 } };
        },
      },
      rpc,
      from: (table: string) => {
        if (table !== "ai_model_catalog") throw new Error(`the caller's client may not read ${table}`);
        return { select: () => ordered };
      },
    } as unknown as CallerClient;
  }

  settlement(): SettlementClient | null {
    if (this.serverKey === null) return null;
    return {
      rpc: (fn: string, args: Row) => {
        if (fn !== "settle_assistant_request") throw new Error(`the server's client may not call ${fn}`);
        return this.query("settle", () => this.settle(args));
      },
    } as unknown as SettlementClient;
  }

  /** The dependencies of one instance of the function. */
  deps(provider: Provider, changes: Partial<AskDeps> = {}): AskDeps {
    const log = (message: string) => void this.logs.push(message);
    return {
      createCallerClient: (authorization) => this.caller(authorization),
      createSettlementClient: () => this.settlement(),
      createUsageEventClient: () => ({
        from: () => ({
          insert: async (row) => {
            this.calls.push("usage");
            this.usage.push(row as unknown as Row);
            return { error: null };
          },
        }),
      }),
      fingerprint: async (text) => (this.serverKey === null ? null : createHash("sha256").update(this.serverKey + text).digest("hex")),
      getProviderCredential: (name) => ({ GEMINI_API_KEY: "KEY-google", ANTHROPIC_API_KEY: "KEY-anthropic", OPENAI_API_KEY: "KEY-openai" })[name] ?? null,
      getSystemDefaultModel: () => ({ provider: "google", providerModel: "gemini-4-hydrogen" }),
      fetchImpl: provider.fetch,
      sleep: async () => undefined,
      now: () => Date.UTC(2027, 0, 2),
      createTimeoutSignal: () => {
        const controller = new AbortController();
        return Object.assign(controller.signal, { end: () => controller.abort() });
      },
      logger: { log, warn: log, error: log },
      ...changes,
    };
  }
}

// ── Providers ──────────────────────────────────────────────────────────────

/** What a model answers: only the fields of the format that say something. */
export type Proposal = Row;
export type Reply = Proposal | string | Response | Error;

/** An answer in the envelope of the provider that was called. */
export function envelope(url: string, text: string): Response {
  const host = new URL(url).hostname;
  if (host === "api.anthropic.com") {
    return Response.json({ id: "msg_1", type: "message", role: "assistant", content: [{ type: "thinking", thinking: "", signature: "x" }, { type: "text", text }], stop_reason: "end_turn", usage: { input_tokens: 900, output_tokens: 120 } });
  }
  if (host === "api.openai.com") {
    return Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text }] }], usage: { input_tokens: 900, output_tokens: 120, total_tokens: 1020 } });
  }
  return Response.json({ candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 120, totalTokenCount: 1020 } });
}

/** A transport in place of the network. It answers in turn and remembers what it was sent. */
export class Provider {
  readonly sent: { readonly url: string; readonly headers: Row; readonly body: string }[] = [];
  private readonly replies: Reply[];
  /** Runs while a call is under way. */
  meanwhile: (() => unknown) | null = null;
  constructor(...replies: Reply[]) {
    this.replies = replies;
  }
  fetch = async (url: string, init: RequestInit): Promise<Response> => {
    this.sent.push({ url, headers: init.headers as Row, body: String(init.body) });
    await this.meanwhile?.();
    const reply = this.replies.shift();
    if (reply === undefined) throw new Error("this message must not reach a provider");
    if (reply instanceof Error) throw reply;
    if (reply instanceof Response) return reply;
    return envelope(url, typeof reply === "string" ? reply : JSON.stringify(reply));
  };
}

// ── Requests ───────────────────────────────────────────────────────────────

export const DEFAULT: AskSelection = { model: null, reasoning: null };
export const words = (...texts: string[]) => texts.map((text) => ({ text, match: "words", relation: "literal" }));
export const requires = (...texts: string[]) => ({ role: "require", terms: words(...texts) });

export const post = (body: unknown, token: string | null = "tester", method = "POST") =>
  new Request("https://functions.test/ask-paperlume", {
    method,
    headers: { ...(token === null ? {} : { Authorization: `Bearer ${token}` }), "Content-Type": "application/json" },
    ...(method === "POST" ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
  });

export interface Answer {
  readonly status: number;
  // The tests look at one outcome each, and compare whole objects.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly body: any;
}

/** Send a request. Whatever the service says to it, the browser has to be able to read. */
export async function send(deps: AskDeps, body: unknown, token: string | null = "tester"): Promise<Answer> {
  const response = await handleAskRequest(post(body, token), deps);
  const text = await response.text();
  const sent = readAskRequest(body);
  if (sent.ok && !readAskResponse(sent.request, JSON.parse(text)).ok) throw new Error(`the browser would not read this answer: ${text}`);
  return { status: response.status, body: JSON.parse(text) as AskResponse };
}

export const optionsRequest = (selection = DEFAULT) => ({ version: ASK_VERSION, action: "options", selection });

/** What the panel gets before the user confirms. */
export async function confirmation(deps: AskDeps, selection = DEFAULT, token = "tester"): Promise<string> {
  const { body } = await send(deps, optionsRequest(selection), token);
  return (body as AskOptions).confirmation ?? "";
}

let next = 1000;
export const message = (text: string, changes: Partial<AskMessageRequest> = {}): AskMessageRequest => ({
  version: ASK_VERSION,
  action: "ask",
  request_id: id((next += 1)),
  message: text,
  base_revision: changes.steps?.length ?? 0,
  steps: [],
  selection: DEFAULT,
  confirmation: null,
  ...changes,
});

export const run = (steps: readonly AskStep[], changes: Partial<AskRunRequest> = {}): AskRunRequest => ({
  version: ASK_VERSION,
  action: "run",
  base_revision: steps.length,
  steps,
  page: { limit: 25, offset: 0 },
  with_ids: false,
  ...changes,
});

/** A step that adds one topic, as an accepted proposal leaves it. */
export const topic = (baseRevision: number, ...texts: string[]): AskStep => ({
  kind: "edit",
  edit: { version: 1, base_revision: baseRevision, operations: [{ op: "add_concept", concept: { role: "require", alternatives: words(...texts) } }], unsupported: [], questions: [] } as unknown as SearchEdit,
  without_unsupported: false,
});

/** A database with one tester, and a provider that gives these answers. */
export async function setup(...replies: Reply[]) {
  const backend = new Backend();
  const tester = backend.add("tester", account(1));
  const provider = new Provider(...replies);
  const deps = backend.deps(provider);
  const confirmed = await confirmation(deps);
  backend.calls.length = 0;
  return { backend, tester, provider, deps, confirmed };
}
