import { describe, expect, it } from "vitest";
import type { LibrarySearchRequest, LocalLimit } from "../../_shared/librarySearch/contract.ts";
import { ASK_LIMITS, type AskStep, type SearchChange } from "../../_shared/askPaperLume/contract.ts";
import { describeChange, replaySteps } from "../../_shared/askPaperLume/conversation.ts";
import { DATABASE_TIMEOUT_MS, LOOKUP_TIMEOUT_MS } from "../database.ts";
import { corsHeaders, handleAskRequest } from "../handler.ts";
import { account, Backend, confirmation, DEFAULT, envelope, found, id, message, optionsRequest, paper, post, Provider, requires, run, send, setup, topic, words, type Answer, type Reply, type Row } from "./support.ts";

const FIND = { add_concepts: [requires("semaglutide")] };
const filter = (limit: unknown): AskStep => ({ kind: "set_filter", limit: limit as LocalLimit });
const PROJECTS = filter({ kind: "projects", include: [id(71)], match: "any", exclude: [] });
const opus = { model: "anthropic/claude-opus-5-6", reasoning: "high" };

describe("who may use it", () => {
  const requests = (confirmed: string) => [["options", optionsRequest()], ["run", run([topic(0, "sleep")])], ["ask", message("papers about sleep", { confirmation: confirmed })]] as const;

  it("lets in an enrolled tester and the owner, each with their own quota", async () => {
    const { backend, deps, tester, confirmed } = await setup(FIND, FIND);
    const owner = backend.add("owner", account(2, { role: "owner", exempt: true, quota: 0 }));
    expect((await send(deps, message("semaglutide", { confirmation: confirmed }))).body.outcome).toBe("answered");
    expect((await send(deps, message("semaglutide", { confirmation: confirmed }), "owner")).body.charge).toBe("counted");
    expect([tester.used, owner.used]).toEqual([1, 1]);
  });

  it.each([
    ["a manager who is not enrolled", account(3, { role: "manager", pilot: false, canChoose: true, exempt: true })],
    ["any other account", account(4, { pilot: false })],
  ])("refuses %s before it reads anything", async (_, who) => {
    const { backend, deps, provider, confirmed } = await setup();
    backend.add("other", who);
    for (const [, body] of requests(confirmed)) {
      backend.calls.length = 0;
      const { status, body: answer } = await send(deps, body, "other");
      expect([status, answer.error, answer.charge, backend.calls]).toEqual([403, "not_enabled", "none", ["auth", "gate"]]);
    }
    expect([provider.sent.length, who.used]).toEqual([0, 0]);
  });

  it("refuses a missing and an invalid session", async () => {
    const { backend, deps, confirmed } = await setup();
    for (const [, body] of requests(confirmed)) {
      expect((await send(deps, body, null)).status).toBe(401);
      expect((await send(deps, body, "expired")).body.error).toBe("unauthenticated");
    }
    expect(new Set(backend.calls)).toEqual(new Set(["auth"]));
  });

  it("refuses when access cannot be checked", async () => {
    const { backend, deps, provider, confirmed } = await setup();
    for (const [, body] of requests(confirmed)) {
      for (const [call, fault] of [["auth", "unreachable"], ["auth", { code: "503" }], ["auth", { code: "429" }], ["gate", "unreachable"], ["gate", { code: "PGRST202" }], ["gate", "too_late"]] as const) {
        backend.fail(call, fault);
        expect([call, fault, (await send(deps, body)).body.error]).toEqual([call, fault, "temporarily_unavailable"]);
      }
    }
    expect([provider.sent.length, backend.count("claim"), backend.count("search")]).toEqual([0, 0, 0]);
  });

  it.each([null, undefined, "true", 1, [true], { can: true }])("takes only true for access, not %j", async (value) => {
    const { backend, deps, confirmed } = await setup();
    const real = backend.caller.bind(backend);
    const odd = { ...deps, createCallerClient: (token: string) => ({ ...real(token), rpc: () => ({ abortSignal: async () => ({ data: value, error: null }) }) }) as never };
    expect((await send(odd, message("sleep", { confirmation: confirmed }))).body.error).toBe("not_enabled");
  });

  it("checks again for a follow-up, a repeated request and a page", async () => {
    const { backend, tester, deps, provider, confirmed } = await setup(FIND);
    const first = message("semaglutide", { confirmation: confirmed });
    const { step } = (await send(deps, first)).body;
    tester.pilot = false;
    for (const body of [message("since 2020", { confirmation: confirmed, steps: [step] }), first, run([step])]) expect((await send(deps, body)).body.error).toBe("not_enabled");
    expect([provider.sent.length, tester.used, backend.count("claim")]).toEqual([1, 1, 1]);
  });

  it("stops when access ends while the request is under way", async () => {
    const early = await setup(FIND);
    const { createSettlementClient } = early.deps;
    // After the gate, before the claim.
    early.deps.createSettlementClient = () => ((early.tester.pilot = false), createSettlementClient());
    expect((await send(early.deps, message("semaglutide", { confirmation: early.confirmed }))).body).toMatchObject({ error: "not_enabled", charge: "none" });
    expect(early.provider.sent).toEqual([]);

    const late = await setup(FIND);
    late.provider.meanwhile = () => (late.tester.pilot = false);
    const { status, body } = await send(late.deps, message("semaglutide", { confirmation: late.confirmed }));
    expect([status, body.error, body.charge, body.proposal, late.tester.used]).toEqual([403, "not_enabled", "returned", undefined, 0]);
  });
});

describe("a request that is not one", () => {
  it("answers the preflight without looking at anything, and accepts POST only", async () => {
    const { backend, deps } = await setup();
    const preflight = await handleAskRequest(post(null, null, "OPTIONS"), deps);
    expect([preflight.status, preflight.headers.get("Access-Control-Allow-Origin")]).toEqual([200, corsHeaders["Access-Control-Allow-Origin"]]);
    expect((await handleAskRequest(post(null, "tester", "GET"), deps)).status).toBe(405);
    expect(backend.calls).toEqual([]);
  });

  it("reads a body no further than it may be long", async () => {
    const { deps } = await setup();
    const chunk = new Uint8Array(65_536).fill(32);
    let given = 0;
    const endless = new ReadableStream<Uint8Array>({ pull: (controller) => ((given += 1), controller.enqueue(chunk)) });
    const streamed = await handleAskRequest(new Request("https://functions.test/", { method: "POST", headers: { Authorization: "Bearer tester" }, body: endless, duplex: "half" } as RequestInit), deps);
    expect(streamed.status).toBe(413);
    expect(given).toBeLessThan(10);
    expect((await handleAskRequest(post(" ".repeat(ASK_LIMITS.maxRequestBytes + 1)), deps)).status).toBe(413);
  });

  it.each([["", 400], ["{", 400], ["[]", 400], ["\"SECRET\"", 400], [JSON.stringify({ ...optionsRequest(), user_id: id(9) }), 400]])("refuses %j", async (body, status) => {
    const { deps } = await setup();
    const answer = await handleAskRequest(post(body), deps);
    expect(answer.status).toBe(status);
    expect(await answer.text()).not.toContain("SECRET");
  });

  it("names the step that does not apply, and the revision that is not the current one", async () => {
    const { deps, confirmed } = await setup();
    for (const ask of [(steps: AskStep[], revision: number) => message("x", { confirmation: confirmed, steps, base_revision: revision }), (steps: AskStep[], revision: number) => run(steps, { base_revision: revision })]) {
      const broken = await send(deps, ask([topic(0, "sleep"), topic(0, "stale")], 2));
      expect([broken.status, broken.body.issues]).toEqual([400, [{ path: "request.steps[1].edit.base_revision", code: "stale_revision" }]]);
      for (const revision of [0, 2]) expect((await send(deps, ask([topic(0, "sleep")], revision))).body).toMatchObject({ error: "stale_revision", charge: "none", base_revision: revision });
    }
  });
});

describe("before anything is paid for", () => {
  const cases: [name: string, change: (backend: Backend) => unknown, request: Parameters<typeof message>, expected: Row][] = [
    ["a question about presets", () => 0, ["Can I save this as a preset?", { steps: [topic(0, "sleep")] }], { outcome: "preset_question" }],
    ["a sign with a blank before it", () => 0, ["ER + breast cancer"], { outcome: "sign_unclear", signs: [{ name: "ER", sign: "+" }] }],
    ["more names with a number and a minus than a search may have", () => 0, ["HER2- CD1- CD2- CD3- CD4- CD5- CD6- CD7- CD8- tumours"], { outcome: "not_searched", reason: "too_many_minus_names", names: ["HER2-", "CD1-", "CD2-", "CD3-", "CD4-", "CD5-", "CD6-", "CD7-", "CD8-"], proposal: null }],
    ["a full conversation", () => 0, ["and sleep", { steps: Array.from({ length: ASK_LIMITS.maxSteps }, () => filter({ kind: "keywords", include: ["a"], match: "any", exclude: [] })) }], { outcome: "not_searched", reason: "conversation_full", proposal: null }],
    ["a choice the account may not make", () => 0, ["sleep", { selection: opus }], { error: "selection_refused", problem: "choice_not_allowed" }],
    ["a default model that is switched off", (backend) => (backend.catalog = backend.catalog.filter(({ provider }) => provider !== "google")), ["sleep"], { error: "selection_refused", problem: "default_unavailable" }],
    ["a catalog that cannot be read", (backend) => backend.fail("catalog", "unreachable"), ["sleep"], { error: "temporarily_unavailable" }],
    ["a disclosure nobody confirmed", () => 0, ["sleep", { confirmation: null }], { error: "confirmation_needed", disclosure: { provider: "google", model: "google/gemini-4-hydrogen" } }],
    ["another disclosure than the current one", (backend) => (backend.catalog[1].auto_suggest_reasoning_level = "high"), ["sleep"], { error: "confirmation_needed", disclosure: { reasoning: { source: "automatic", level: "high" } } }],
    ["a filter whose Project is gone", (backend) => (backend.answer = () => ({ version: 1, status: "unavailable_reference", unavailable: { projects: [id(71)] } })), ["sleep", { steps: [PROJECTS] }], { outcome: "not_searched", reason: "filter_unavailable", filters: ["projects"], proposal: null }],
    ["a check of the filters that fails", (backend) => backend.fail("search", { code: "57014" }), ["sleep", { steps: [PROJECTS] }], { error: "search_timed_out" }],
    ["a missing server key", (backend) => (backend.serverKey = null), ["sleep"], { error: "temporarily_unavailable" }],
  ];

  it.each(cases)("answers %s for nothing", async (_, change, [text, changes], expected) => {
    const { backend, deps, tester, provider, confirmed } = await setup();
    change(backend);
    const request = message(text, { confirmation: confirmed, ...changes });
    const { body } = await send(deps, request);
    expect(body).toMatchObject({ ...expected, charge: "none", request_id: request.request_id, base_revision: request.base_revision });
    expect([provider.sent.length, tester.used, backend.count("claim"), backend.count("usage")]).toEqual([0, 0, 0, 0]);
  });

  it("says what helps when a model cannot be used", async () => {
    const { backend, deps, tester } = await setup();
    const refused = async (selection: Parameters<typeof optionsRequest>[0]) => {
      const { status, body } = await send(deps, message("sleep", { selection }));
      return [status, body.problem, body.message];
    };
    expect(await refused(opus)).toEqual([403, "choice_not_allowed", expect.stringContaining("cannot choose")]);
    tester.canChoose = true;
    expect(await refused({ model: "openai/none", reasoning: null })).toEqual([409, "model_unavailable", expect.stringContaining("Choose another one")]);
    expect(await refused({ ...opus, reasoning: "extreme" })).toEqual([409, "reasoning_unavailable", expect.stringContaining("Choose another one")]);
    // Nobody can choose another default.
    backend.catalog = [];
    expect(await refused(DEFAULT)).toEqual([503, "default_unavailable", expect.stringContaining("try again later")]);
  });

  it("checks the filters alone, and only when there are some", async () => {
    const { backend, deps, confirmed } = await setup(FIND, FIND);
    await send(deps, message("semaglutide", { confirmation: confirmed }));
    expect(backend.searches).toHaveLength(1);
    await send(deps, message("semaglutide", { confirmation: confirmed, steps: [topic(0, "sleep"), PROJECTS] }));
    const [, check, search] = backend.searches;
    expect([check.concepts, check.limits, check.page]).toEqual([[], { projects: { include: [id(71)], match: "any", exclude: [] } }, { limit: 1, offset: 0 }]);
    expect([search.concepts.length, search.limits]).toEqual([2, check.limits]);
  });
});

/** Nothing is offered without what it would do. */
function expectItsChange({ proposal, change, outcome }: Row, steps: readonly AskStep[] = []) {
  if (outcome === "answered") return;
  const replay = proposal ? replaySteps([...steps, proposal as AskStep]) : null;
  if (!replay) return expect(change ?? null).toBeNull();
  if (!replay.ok) throw new Error(JSON.stringify(replay));
  expect(change).toEqual(describeChange(replay.states[steps.length], replay.current));
}

describe("what a message costs", () => {
  const paid = async (reply: Reply, changes: Parameters<typeof message>[1] = {}, prepare: (backend: Backend) => void = () => undefined, text = "papers about semaglutide") => {
    const context = await setup(reply);
    prepare(context.backend);
    const answer = await send(context.deps, message(text, { confirmation: context.confirmed, ...changes }));
    expect(context.provider.sent).toHaveLength(1);
    expect(context.backend.usage).toHaveLength(1);
    // Every paid request is ended, whatever happened.
    expect([...context.backend.requests.values()].map(({ status }) => status)).toEqual([answer.body.charge === "counted" ? "answered" : "unanswered"]);
    expectItsChange(answer.body, changes.steps);
    return { ...answer, ...context };
  };

  it.each<[name: string, reply: Reply, expected: Row, changes?: Parameters<typeof message>[1]]>([
    ["papers", FIND, { outcome: "answered", answer: { total: 3 } }],
    ["a question", { questions: [{ kind: "projects", words: "Which Project?" }] }, { outcome: "clarification", proposal: null }],
    ["what cannot be applied", { ...FIND, unsupported: [{ kind: "sample_size", words: "at least 100 people" }] }, { outcome: "unsupported", proposal: { without_unsupported: true } }],
  ])("is one unit for %s", async (_, reply, expected) => {
    const { status, body, tester, backend } = await paid(reply, {}, (database) => (database.answer = (request) => found(request, [1, 2, 3].map((n) => paper(n)))));
    expect(status).toBe(200);
    expect(body).toMatchObject({ ...expected, charge: "counted" });
    expect([tester.used, backend.usage[0].operation, backend.usage[0].operation_outcome, backend.usage[0].model_selection_source]).toEqual([1, "ask", "succeeded", "system_default"]);
  });

  it("is one unit for a search that finds nothing, which is an answer and no failure", async () => {
    const { body, tester } = await paid(FIND);
    expect(body).toMatchObject({ outcome: "answered", charge: "counted", answer: { status: "ok", total: 0, papers: [] } });
    expect(tester.used).toBe(1);
  });

  const EMPTY = { version: 1, status: "unsearchable_terms", terms: ["a2"] };
  it.each<[name: string, text: string, reply: Reply, prepare: (backend: Backend) => void, expected: Row]>([
    ["a proposal that lost a sign", "ER+ breast cancer", { add_concepts: [requires("ER"), requires("breast cancer")] }, () => undefined, { reason: "sign_changed", names: ["ER+"], proposal: { kind: "edit", without_unsupported: false, edit: { base_revision: 0, operations: [{ op: "add_concept" }, { op: "add_concept" }] } } }],
    ["a name that cannot be searched", "papers by Smith A", { set_authors: [{ names: ["Smith A -"] }] }, () => undefined, { reason: "cannot_be_searched", names: ["Smith A -"], proposal: null }],
    ["a term the database cannot search", "of the", { add_concepts: [requires("of the")] }, (backend) => (backend.answer = () => EMPTY), { reason: "cannot_be_searched", names: ["of the"], proposal: null }],
    ["more than a search may have", "everything", { add_concepts: Array.from({ length: 9 }, (_, n) => requires(`topic ${n}`)) }, () => undefined, { reason: "too_large", proposal: null }],
    ["a filter that broke in the meantime", "semaglutide", FIND, (backend) => (backend.answer = () => ({ version: 1, status: "unavailable_reference", unavailable: { papers: [id(5)], tags: [id(6)] } })), { reason: "filter_unavailable", filters: ["tags", "selection"], proposal: null }],
  ])("is nothing for %s", async (_, text, reply, prepare, expected) => {
    const { status, body, tester, backend } = await paid(reply, {}, prepare, text);
    expect(status).toBe(200);
    expect(body).toMatchObject({ outcome: "not_searched", charge: "returned", ...expected });
    expect([tester.used, backend.usage[0].operation_outcome]).toEqual([0, "failed"]);
  });

  it("is nothing for a change that leaves nothing to search for", async () => {
    const { body, tester } = await paid({ remove_concepts: ["c1"] }, { steps: [topic(0, "sleep")] });
    expect([body.outcome, body.reason, body.charge, body.proposal, tester.used]).toEqual(["not_searched", "nothing_left", "returned", null, 0]);
  });

  const GOOGLE = "https://generativelanguage.googleapis.com/";
  it.each<[name: string, reply: Reply, code: string]>([
    ["an error of the provider", new Response("SECRET-BODY", { status: 500 }), "provider_unavailable"],
    ["a limit of the provider", new Response("SECRET-BODY", { status: 429 }), "provider_rate_limit"],
    ["a refused request", new Response("SECRET-BODY", { status: 400 }), "unknown"],
    ["no connection", new TypeError("SECRET-BODY"), "provider_unavailable"],
    ["a body that is no JSON", new Response("SECRET-BODY"), "malformed_response"],
    ["an answer that was cut off", Response.json({ candidates: [{ content: { parts: [{ text: "SECRET-BODY" }] }, finishReason: "MAX_TOKENS" }] }), "malformed_response"],
    ["an empty answer", Response.json({ candidates: [] }), "malformed_response"],
    ["prose", envelope(GOOGLE, "SECRET-BODY, here is your search."), "malformed_response"],
    ["an unknown field", envelope(GOOGLE, '{"sql":"SECRET-BODY"}'), "malformed_response"],
    ["no change at all", envelope(GOOGLE, "{}"), "malformed_response"],
    ["an edit of something that is not there", envelope(GOOGLE, '{"remove_concepts":["c9"]}'), "malformed_response"],
  ])("is nothing for %s, and it is not tried again", async (_, reply, code) => {
    const { status, body, tester, backend } = await paid(reply);
    expect([status, body.error, body.code, body.charge, tester.used]).toEqual([503, "model_failed", code, "returned", 0]);
    expect(backend.count("search")).toBe(0);
    expect(JSON.stringify([body, backend.logs])).not.toContain("SECRET-BODY");
  });

  it.each<[name: string, fault: Parameters<Backend["fail"]>[1], status: number, error: string]>([
    ["PostgreSQL ends the statement", { code: "57014" }, 504, "search_timed_out"],
    ["the time bound of the call ends it", "too_late", 504, "search_timed_out"],
    ["the database refuses it", { code: "22023" }, 502, "search_failed"],
    ["no answer comes back", "unreachable", 502, "search_failed"],
  ])("is nothing when the search fails because %s, and the proposal can be run again without a model", async (_, fault, status, error) => {
    const { body, backend, deps, provider, tester, ...answer } = await paid(FIND, {}, (database) => database.fail("search", fault));
    expect([answer.status, body.error, body.charge, tester.used, backend.count("search")]).toEqual([status, error, "returned", 0, 1]);
    // Neither a result nor the message of the database, only the way on.
    expect(Object.keys(body).sort()).toEqual(["base_revision", "change", "charge", "error", "message", "proposal", "request_id", "version"]);
    expect((await send(deps, run([body.proposal]))).body.outcome).toBe("ran");
    expect([provider.sent.length, tester.used]).toEqual([1, 0]);
  });

  it("is nothing for an answer of the database that contradicts itself", async () => {
    const { body } = await paid(FIND, {}, (backend) => (backend.answer = (request) => ({ ...found(request, [paper(1)]), total: 999 })));
    expect([body.error, body.charge]).toEqual(["search_failed", "returned"]);
  });
});

describe("a proposal that may not be what the user asked for", () => {
  const excluding = (...texts: string[]) => ({ role: "exclude", terms: words(...texts) });
  const since = { set_years: [{ from: 2020, to: null }] };
  const TWO = [topic(0, "ER+"), topic(1, "breast cancer")];
  const part = (role: string, text: string) => ({ kind: "concept", role, terms: [{ text }] });
  type Input = [text: string, steps: AskStep[], reply: Reply, reason: string, names: string[], change: Row | null, right: Reply, found: Row[]];
  const INPUTS: Input[] = [
    [
      "Find ER+ breast cancer papers", [], { add_concepts: [excluding("ER+"), requires("breast cancer")] }, "direction_unclear", ["ER+"],
      { added: [part("exclude", "ER+"), part("require", "breast cancer")], removed: [], altered: [] },
      { add_concepts: [requires("ER+"), requires("breast cancer")] }, [{ role: "require", alternatives: [{ text: "ER+" }] }, { role: "require", alternatives: [{ text: "breast cancer" }] }],
    ],
    [
      "Exclude ER+ breast cancer", [], { add_concepts: [requires("ER+"), requires("breast cancer")] }, "direction_unclear", ["ER+"],
      { added: [part("require", "ER+"), part("require", "breast cancer")], removed: [], altered: [] },
      { add_concepts: [excluding("ER+"), requires("breast cancer")] }, [{ role: "exclude", alternatives: [{ text: "ER+" }] }, { role: "require", alternatives: [{ text: "breast cancer" }] }],
    ],
    [
      "only since 2020", TWO, { remove_concepts: ["c1"], ...since }, "scope_unclear", ["ER+"],
      { added: [{ kind: "years" }], removed: [part("require", "ER+")], altered: [] },
      since, [{ role: "require", alternatives: [{ text: "ER+" }] }, { role: "require", alternatives: [{ text: "breast cancer" }] }],
    ],
    [
      "Find studies about breast cancer", [], { add_concepts: [requires("ER + breast cancer")] }, "term_unclear", ["ER + breast cancer"], null,
      { add_concepts: [requires("breast cancer")] }, [{ role: "require", alternatives: [{ text: "breast cancer" }] }],
    ],
  ];

  it.each(INPUTS)("is not searched, costs nothing and leaves the search as it was: %s", async (text, steps, reply, reason, names, change, right, found) => {
    const { backend, deps, provider, tester, confirmed } = await setup(reply, right);
    const first = message(text, { confirmation: confirmed, steps });
    const { status, body } = await send(deps, first);
    expect([status, body.step, backend.count("search"), provider.sent.length, tester.used]).toEqual([200, undefined, 0, 1, 0]);
    expect(body).toMatchObject({ outcome: "not_searched", reason, names, charge: "returned", base_revision: steps.length, change });
    expect([backend.held(tester, first.request_id)?.status, backend.usage.map(({ operation_outcome }) => operation_outcome)]).toEqual(["unanswered", ["failed"]]);
    expectItsChange(body, steps);

    // The same words with a careful answer, from where the search still is.
    const second = await send(deps, message(text, { confirmation: confirmed, steps }));
    expect(second.body).toMatchObject({ outcome: "answered", charge: "counted", search: { revision: steps.length + 1, concepts: found } });
    expect([backend.count("search"), provider.sent.length, tester.used]).toEqual([1, 2, 1]);
  });

  it.each(INPUTS.filter(([, , , , , change]) => change))("is searched as it was shown when the user wants it, without a model: %s", async (text, steps, reply) => {
    const { backend, deps, provider, tester, confirmed } = await setup(reply);
    const { body } = await send(deps, message(text, { confirmation: confirmed, steps }));
    const ran = await send(deps, run([...steps, body.proposal]));
    expect(ran.body).toMatchObject({ outcome: "ran", search: { revision: steps.length + 1 } });
    const shown = (body.change as SearchChange).added.flatMap(({ role, terms = [] }) => terms.map(({ text }) => [role, text]));
    const searched = (backend.searches[0].concepts as readonly { role: string; alternatives: readonly { text: string }[] }[]).flatMap(({ role, alternatives }) => alternatives.map(({ text }) => [role, text]));
    for (const term of shown) expect(searched).toContainEqual(term);
    expect([backend.count("search"), provider.sent.length, tester.used]).toEqual([1, 1, 0]);
  });

  const LESS = [topic(0, "semaglutide"), topic(1, "appetite")];
  const years = (revision: number, from: number): AskStep => ({ kind: "edit", without_unsupported: false, edit: { version: 1, base_revision: revision, operations: [{ op: "add_limit", limit: { kind: "years", from, to: null } }], unsupported: [], questions: [] } });
  it.each<[text: string, steps: AskStep[], careless: Reply, reason: string, names: string[], careful: Reply]>([
    // "All" and "another" are not always everything.
    ["remove all reviews", TWO, { add_concepts: [excluding("review")], remove_concepts: ["c1"] }, "scope_unclear", ["ER+"], { add_concepts: [excluding("review")] }],
    ["add another topic: sleep", TWO, { start_over: true, add_concepts: [requires("sleep")] }, "scope_unclear", ["ER+", "breast cancer"], { add_concepts: [requires("sleep")] }],
    // The words that leave something out can stand behind it, or a little before it.
    ["ER+ tumours should not be included", [topic(0, "breast cancer")], { add_concepts: [requires("ER+")] }, "direction_unclear", ["ER+"], { add_concepts: [excluding("ER+")] }],
    ["papers that don't deal with surgery", LESS, { add_concepts: [requires("surgery")] }, "direction_unclear", ["surgery"], { add_concepts: [excluding("surgery")] }],
    // And some leave nothing out, or everything else.
    ["heart failure with and without diabetes", [], { add_concepts: [requires("heart failure"), excluding("diabetes")] }, "direction_unclear", ["diabetes"], { add_concepts: [requires("heart failure")] }],
    ["remove everything except semaglutide", LESS, { remove_concepts: ["c1"] }, "scope_unclear", ["semaglutide"], { remove_concepts: ["c3"] }],
    // A topic may be part of a longer name, and an exclusion may be the last part of a list.
    ["exclude sleep apnea", [topic(0, "sleep"), topic(1, "depression")], { add_concepts: [excluding("sleep apnea")], remove_concepts: ["c1"] }, "scope_unclear", ["sleep"], { add_concepts: [excluding("sleep apnea")] }],
    ["semaglutide and obesity, reviews excluded", [], { add_concepts: [excluding("semaglutide"), requires("obesity"), excluding("reviews")] }, "direction_unclear", ["semaglutide"], { add_concepts: [requires("semaglutide"), requires("obesity"), excluding("reviews")] }],
    // Two such words take each other back, and a limit has two sides as well.
    ["exclude papers that do not mention surgery", LESS, { add_concepts: [excluding("surgery")] }, "direction_unclear", ["surgery"], { add_concepts: [requires("surgery")] }],
    ["nothing before 2018", LESS, { set_years: [{ from: null, to: 2017 }] }, "direction_unclear", [], { set_years: [{ from: 2018, to: null }] }],
    // What is added replaces nothing, and a word that only sounds like a limit frees none.
    ["also include tamoxifen", TWO, { replace_concepts: [{ ref: "c1", ...requires("tamoxifen") }] }, "scope_unclear", ["ER+"], { add_concepts: [requires("tamoxifen")] }],
    ["calorie restriction as well", [...LESS, years(2, 2015)], { add_concepts: [requires("calorie restriction")], remove_limits: ["years"] }, "scope_unclear", [], { add_concepts: [requires("calorie restriction")] }],
    // Years are years of publication, and no ages.
    ["show only papers since 2020", LESS, { ...since, add_concepts: [requires("obesity")] }, "scope_unclear", ["obesity"], since],
    ["in patients older than 65 years", [...LESS, years(2, 2015)], { add_concepts: [requires("older patients")], remove_limits: ["years"] }, "scope_unclear", [], { add_concepts: [requires("older patients")] }],
  ])("is not searched when it only seems to follow the message, and the careful one is: %s", async (text, steps, careless, reason, names, careful) => {
    const { backend, deps, provider, tester, confirmed } = await setup(careless, careful);
    const { body } = await send(deps, message(text, { confirmation: confirmed, steps }));
    expect(body).toMatchObject({ outcome: "not_searched", reason, names, charge: "returned", base_revision: steps.length });
    expect([backend.count("search"), provider.sent.length, tester.used]).toEqual([0, 1, 0]);
    expectItsChange(body, steps);
    expect((await send(deps, message(text, { confirmation: confirmed, steps }))).body).toMatchObject({ outcome: "answered", charge: "counted", search: { revision: steps.length + 1 } });
    expect([backend.count("search"), provider.sent.length, tester.used]).toEqual([1, 2, 1]);
  });

  it("is never offered with a term whose sign can be read in two ways, and no search takes one from anywhere else", async () => {
    const { backend, deps, provider, confirmed } = await setup({ add_concepts: [requires("ER + breast cancer")] });
    expect((await send(deps, message("ER+ breast cancer", { confirmation: confirmed }))).body).toMatchObject({ outcome: "not_searched", reason: "term_unclear", names: ["ER + breast cancer"], proposal: null, change: null });
    // Typed into the panel, or in an old proposal: the same.
    expect((await send(deps, run([topic(0, "ER + breast cancer")]))).body).toMatchObject({ outcome: "not_run", reason: "term_unclear", names: ["ER + breast cancer"], filters: [] });
    expect(backend.count("search")).toBe(0);
    // With the sign where it belongs, both readings can be searched.
    for (const text of ["ER+ breast cancer", "ER breast cancer"]) expect((await send(deps, run([topic(0, text)]))).body.outcome).toBe("ran");
    expect(provider.sent).toHaveLength(1);
  });

  it("is no matter of changes the user makes by hand, or of going back", async () => {
    const { backend, deps, provider } = await setup();
    const out = (ref: string): AskStep => ({ kind: "edit", without_unsupported: false, edit: { version: 1, base_revision: 2, operations: [{ op: "remove_concept", ref }], unsupported: [], questions: [] } });
    expect((await send(deps, run([...TWO, out("c1")]))).body).toMatchObject({ outcome: "ran", search: { concepts: [{ alternatives: [{ text: "breast cancer" }] }] } });
    expect((await send(deps, run([...TWO, out("c1"), { kind: "restore", revision: 2 }]))).body).toMatchObject({ outcome: "ran", search: { concepts: [{ alternatives: [{ text: "ER+" }] }, {}] } });
    expect([backend.count("search"), provider.sent.length]).toEqual([2, 0]);
  });
});

describe("one model call for one request", () => {
  /** Several instances at once. No model answers before `refused` of the requests were refused, so none of them comes too late. */
  async function atOnce(providers: readonly Provider[], refused: number, work: (provider: Provider, index: number) => Promise<Answer>): Promise<Answer[]> {
    let release = () => undefined as void;
    const refusedAll = new Promise<void>((resolve) => (release = resolve));
    let count = 0;
    return Promise.all(
      providers.map(async (provider, index) => {
        provider.meanwhile = () => refusedAll;
        const answer = await work(provider, index);
        if (answer.body.error && (count += 1) === refused) release();
        return answer;
      }),
    );
  }

  it("goes to one of several instances that get the same request at once", async () => {
    const { backend, tester, confirmed } = await setup();
    const providers = Array.from({ length: 6 }, () => new Provider(FIND));
    const request = message("semaglutide", { confirmation: confirmed });
    const answers = await atOnce(providers, 5, (provider) => send(backend.deps(provider), request));
    expect(answers.map(({ body }) => body.outcome ?? body.error).sort()).toEqual(["answered", ...Array(5).fill("request_in_progress")]);
    expect(answers.filter(({ body }) => body.error).every(({ status, body }) => status === 409 && body.retry_after_seconds === 180 && body.charge === "none")).toBe(true);
    expect([providers.reduce((sum, { sent }) => sum + sent.length, 0), tester.used]).toEqual([1, 1]);
  });

  it("lets an account have one message under way, and other accounts theirs", async () => {
    const { backend, confirmed } = await setup();
    backend.add("second", account(2));
    const providers = [new Provider(FIND), new Provider(FIND), new Provider(FIND)];
    const requests = [message("semaglutide", { confirmation: confirmed }), message("sleep", { confirmation: confirmed })];
    const answers = await atOnce(providers, 1, (provider, n) => (n < 2 ? send(backend.deps(provider), requests[n]) : send(backend.deps(provider), requests[0], "second")));
    // Which of the first two is first is not decided here.
    const outcomes = answers.map(({ body }) => body.outcome ?? body.error);
    expect([outcomes.slice(0, 2).sort(), outcomes[2]]).toEqual([["another_request_running", "answered"], "answered"]);
    expect(providers.map(({ sent }) => sent.length)).toEqual(outcomes.map((outcome) => (outcome === "answered" ? 1 : 0)));
  });

  it("does not repeat an answer, a failure or an interrupted request", async () => {
    const { backend, tester, deps, provider, confirmed } = await setup(FIND, "no JSON");
    const [good, bad] = [message("semaglutide", { confirmation: confirmed }), message("sleep", { confirmation: confirmed })];
    await send(deps, good);
    await send(deps, bad);
    backend.requests.set(`${tester.userId}/${id(8)}`, { ...backend.requests.get(`${tester.userId}/${good.request_id}`), status: "interrupted" } as never);
    const again = [good, bad, { ...good, request_id: id(8) }];
    const answers = await Promise.all(again.map((request) => send(deps, request)));
    expect(answers.map(({ status, body }) => [status, body.error, body.ended])).toEqual([[409, "request_ended", "answered"], [409, "request_ended", "unanswered"], [409, "request_ended", "interrupted"]]);
    expect([provider.sent.length, tester.used]).toEqual([2, 1]);
  });

  it("refuses a request id that was used for anything else", async () => {
    const { backend, deps, provider, tester, confirmed } = await setup(FIND);
    tester.canChoose = true;
    const first = message("semaglutide", { confirmation: confirmed });
    await send(deps, first);
    const chosen = { model: "google/gemini-4-hydrogen", reasoning: null };
    for (const change of [{ message: "liraglutide" }, { steps: [topic(0, "sleep")], base_revision: 1 }, { selection: chosen, confirmation: await confirmation(deps, chosen) }]) expect((await send(deps, { ...first, ...change })).body.error).toBe("request_conflict");
    expect([provider.sent.length, backend.count("claim")]).toEqual([1, 4]);
  });

  it("gives back the unit of a claim whose answer was lost, and calls no model", async () => {
    for (const [fault, charge] of [["lost", "returned"], ["unreachable", "none"], ["too_late", "none"], [{ code: "55P03" }, "none"]] as const) {
      const { backend, deps, provider, tester, confirmed } = await setup();
      backend.fail("claim", fault);
      expect([fault, (await send(deps, message("sleep", { confirmation: confirmed }))).body]).toMatchObject([fault, { error: "temporarily_unavailable", charge }]);
      expect([provider.sent.length, tester.used]).toEqual([0, 0]);
    }
  });

  it("ends a request a second time if the first try fails, and says when a unit could not be given back", async () => {
    for (const [reply, faults, charge, used] of [["no JSON", 1, "returned", 0], ["no JSON", 2, "return_failed", 1], [FIND, 2, "counted", 1]] as const) {
      const { backend, deps, tester, confirmed } = await setup(reply);
      backend.fail("settle", ...Array.from({ length: faults }, () => "unreachable" as const));
      const { body } = await send(deps, message("semaglutide", { confirmation: confirmed }));
      expect([body.charge, tester.used, backend.count("settle")]).toEqual([charge, used, 2]);
      expect(backend.logs.some((line) => line.includes("settle_failed"))).toBe(faults === 2);
    }
  });

  it("never gives a unit back twice", async () => {
    const { backend, deps, tester, confirmed } = await setup("no JSON", FIND);
    await send(deps, message("sleep", { confirmation: confirmed }));
    const settlement = backend.settlement();
    const [request] = [...backend.requests.keys()].map((key) => key.split("/")[1]);
    for (const outcome of ["unanswered", "answered", "unanswered"] as const) await settlement?.rpc("settle_assistant_request", { p_user_id: tester.userId, p_request_id: request, p_outcome: outcome });
    await send(deps, message("semaglutide", { confirmation: confirmed }));
    expect(tester.used).toBe(1);
  });

  it("keeps the unit of an instance that died, and lets the account go on after the lease", async () => {
    const { backend, tester, confirmed } = await setup();
    const dead = new Provider(FIND);
    let revive = () => undefined as void;
    dead.meanwhile = () => new Promise<void>((resolve) => (revive = resolve));
    const lost = message("semaglutide", { confirmation: confirmed });
    const first = send(backend.deps(dead), lost);
    await expect.poll(() => dead.sent.length).toBe(1);

    const other = backend.deps(new Provider(FIND, FIND));
    expect((await send(other, message("sleep", { confirmation: confirmed }))).body.error).toBe("another_request_running");
    backend.now = 180;
    expect((await send(other, message("sleep", { confirmation: confirmed }))).body.outcome).toBe("answered");
    expect((await send(other, lost)).body).toMatchObject({ error: "request_ended", ended: "interrupted" });
    expect(tester.used).toBe(2);

    // It was only slow: its own ending still counts.
    revive();
    expect((await first).body).toMatchObject({ outcome: "answered", charge: "counted", base_revision: 0 });
    expect(tester.used).toBe(2);
  });

  it("stops at the quota, but not for an exempt account", async () => {
    const { backend, deps, provider, tester, confirmed } = await setup(FIND);
    Object.assign(tester, { quota: 3, used: 3 });
    const { status, body } = await send(deps, message("sleep", { confirmation: confirmed }));
    expect([status, body.error, body.code, body.details]).toEqual([402, "quota_exceeded", "quota_exceeded", { plan: "free", period_type: "lifetime", used: 3, quota: 3, remaining: 0, reset_at: null }]);
    expect([provider.sent.length, tester.used, backend.requests.size]).toEqual([0, 3, 0]);
    tester.exempt = true;
    expect((await send(deps, message("sleep", { confirmation: confirmed }))).body.charge).toBe("counted");
  });
});

describe("the time a message can take", () => {
  it("is at most 145 seconds, although every call may take as long as it is allowed", async () => {
    const { backend, provider, confirmed } = await setup({ add_concepts: [requires("sleep")] });
    const bounds: number[] = [];
    const deps = backend.deps(provider, { createTimeoutSignal: (ms) => (bounds.push(ms), new AbortController().signal) });
    const { body } = await send(deps, message("sleep", { steps: [PROJECTS], confirmation: confirmed }));
    expect(body.outcome).toBe("answered");
    // Access; the catalog twice at once; the filters; the claim. Then the catalog again, Google, the search and the settlement.
    expect(bounds).toEqual([5_000, 5_000, 5_000, 5_000, 5_000, 5_000, 5_000, 90_000, 10_000, 5_000]);
    // The question who the user is has 10 seconds (database.test.ts), and a settlement may be repeated once.
    const before = 10_000 + 4 * LOOKUP_TIMEOUT_MS;
    const after = LOOKUP_TIMEOUT_MS + 90_000 + DATABASE_TIMEOUT_MS + 2 * LOOKUP_TIMEOUT_MS;
    expect(before + after).toBe(145_000);
    // The claim is held for 180 seconds, so it cannot end under a working function.
    expect(after).toBeLessThan(180_000);
  });
});

describe("the model the user confirmed, and no other", () => {
  it("goes to the chosen model with the chosen level", async () => {
    const { backend, tester, deps } = await setup();
    tester.canChoose = true;
    for (const [selection, host, source] of [[opus, "api.anthropic.com", "manual"], [{ model: "openai/gpt-6.2-sol", reasoning: null }, "api.openai.com", "automatic"], [DEFAULT, "generativelanguage.googleapis.com", "automatic"]] as const) {
      const provider = new Provider(FIND);
      const confirmed = await confirmation(deps, selection);
      expect((await send(backend.deps(provider), message("semaglutide", { selection, confirmation: confirmed }))).body.outcome).toBe("answered");
      expect(provider.sent.map(({ url }) => new URL(url).hostname)).toEqual([host]);
      expect(backend.usage.at(-1)).toMatchObject({ reasoning_source: source, model_selection_source: selection.model ? "request" : "system_default" });
    }
  });

  it.each<[name: string, change: (backend: Backend) => unknown, error: string]>([
    ["another level", (backend) => (backend.catalog[1].auto_suggest_reasoning_level = "low"), "confirmation_needed"],
    ["another model behind the name", (backend) => (backend.catalog[1].provider_model = "gemini-helium"), "selection_refused"],
    ["a model that is switched off", (backend) => (backend.catalog[1].enabled = false), "selection_refused"],
    ["a catalog that can no longer be read", (backend) => backend.fail("catalog", "unreachable"), "temporarily_unavailable"],
  ])("sends nothing when, after the claim, there is %s", async (_, change, error) => {
    const { backend, deps, provider, tester, confirmed } = await setup();
    const { createSettlementClient } = deps;
    deps.createSettlementClient = () => (change(backend), createSettlementClient());
    const { body } = await send(deps, message("sleep", { confirmation: confirmed }));
    expect([body.error, body.charge, provider.sent.length, tester.used]).toEqual([error, "returned", 0, 0]);
  });

  it("does not go to another provider when the chosen one fails", async () => {
    const { backend, tester, deps } = await setup();
    tester.canChoose = true;
    const provider = new Provider(new Response("", { status: 503 }));
    const { body } = await send(backend.deps(provider), message("sleep", { selection: opus, confirmation: await confirmation(deps, opus) }));
    expect([body.error, provider.sent.length, tester.used]).toEqual(["model_failed", 1, 0]);
  });
});

describe("a search without a message", () => {
  it("pages, undoes and applies what the user agreed to, without a model and without a unit", async () => {
    const { backend, deps, provider, tester, confirmed } = await setup({ ...FIND, unsupported: [{ kind: "other", words: "no animal studies" }] });
    const { body } = await send(deps, message("semaglutide, no animal studies", { confirmation: confirmed }));
    const agreed = await send(deps, run([body.proposal], { page: { limit: 10, offset: 20 }, with_ids: true }));
    expect(agreed.body).toMatchObject({ outcome: "ran", base_revision: 1, search: { not_applied: [{ kind: "other", words: "no animal studies" }] }, notes: [{ code: "criteria_not_applied" }], answer: { ordered_ids: { ids: [], omitted: 0 } } });
    expect(backend.searches.at(-1)).toMatchObject({ page: { limit: 10, offset: 20 }, include: { ordered_ids: 500 } });
    expect((await send(deps, run([body.proposal, topic(1, "sleep"), { kind: "restore", revision: 1 }]))).body.search).toMatchObject({ revision: 3, concepts: agreed.body.search.concepts });
    expect([provider.sent.length, tester.used, backend.count("claim")]).toEqual([1, 1, 1]);
  });

  it("runs a change that was refused for a sign, if the user wants it all the same", async () => {
    const { backend, deps, provider, tester, confirmed } = await setup({ add_concepts: [requires("estrogen-dependent")] });
    const { body } = await send(deps, message("ER+ tumours", { confirmation: confirmed }));
    expect([body.reason, body.names, backend.searches]).toEqual(["sign_changed", ["ER+"], []]);
    const agreed = await send(deps, run([body.proposal]));
    expect(agreed.body).toMatchObject({ outcome: "ran", base_revision: 1, search: { concepts: [{ alternatives: [{ text: "estrogen-dependent" }] }] } });
    expect([provider.sent.length, tester.used, backend.count("claim"), backend.searches.length]).toEqual([1, 0, 1, 1]);
  });

  it("never becomes a search of the whole library", async () => {
    const { backend, deps } = await setup();
    expect((await send(deps, run([]))).body).toMatchObject({ outcome: "not_run", reason: "nothing_left" });
    expect((await send(deps, run([topic(0, "sleep"), { kind: "restore", revision: 0 }]))).body.reason).toBe("nothing_left");
    expect(backend.searches).toEqual([]);
  });

  it("has the same bound for names with a number and a minus", async () => {
    const { backend, deps } = await setup();
    const names = Array.from({ length: 9 }, (_, n) => `CD${n + 1}-`);
    expect((await send(deps, run([topic(0, ...names)]))).body).toMatchObject({ outcome: "not_run", reason: "too_many_minus_names", names });
    expect((await send(deps, run([topic(0, ...names.slice(1))]))).body.outcome).toBe("ran");
    expect(backend.searches).toHaveLength(1);
  });

  it("tells a failed search from an empty one", async () => {
    const { backend, deps } = await setup();
    for (const [fault, status, error] of [[{ code: "57014" }, 504, "search_timed_out"], ["too_late", 504, "search_timed_out"], ["unreachable", 502, "search_failed"], [{ code: "42501" }, 403, "not_enabled"]] as const) {
      backend.fail("search", fault);
      const answer = await send(deps, run([topic(0, "sleep")]));
      expect([answer.status, answer.body.error, answer.body.answer]).toEqual([status, error, undefined]);
      // Every paper is compared with every term, so only fewer terms make a search faster. A range of years does not.
      if (error === "search_timed_out") expect(answer.body.message).toMatch(/fewer terms/);
    }
  });
});

describe("what leaves the service", () => {
  const SECRETS = {
    ...{ project: id(81), tag: id(82), keyword: "SENTINEL-KEYWORD", type: "SENTINEL-TYPE", group: "SENTINEL-GROUP", paper: id(83) },
    ...{ found: id(84), title: "SENTINEL-TITLE", journal: "SENTINEL-JOURNAL", author: "SENTINEL-AUTHOR", assigned: "SENTINEL-ASSIGNED", recorded: "SENTINEL-RECORDED" },
    ...{ token: "tester", user: id(1), email: "SENTINEL-1@example.test" },
  };
  const LOCAL: AskStep[] = [
    filter({ kind: "projects", include: [SECRETS.project], match: "any", exclude: [] }),
    filter({ kind: "tags", include: [SECRETS.tag], match: "all", exclude: [] }),
    filter({ kind: "keywords", include: [SECRETS.keyword], match: "any", exclude: [] }),
    filter({ kind: "assigned_study_types", group: SECRETS.group, values: [SECRETS.type] }),
    filter({ kind: "selection", paper_ids: [SECRETS.paper], complete: true }),
  ];
  const CARD = { id: SECRETS.found, title: SECRETS.title, journal: SECRETS.journal, authors: { names: [SECRETS.author], total: 1 }, assigned_study_type: SECRETS.assigned, recorded_types: [SECRETS.recorded] };
  const result = (request: LibrarySearchRequest): Row => found(request, [paper(84, CARD), paper(85)]);

  it.each([
    [opus, ["max_tokens", "messages", "model", "output_config", "system", "thinking"]],
    [{ model: "openai/gpt-6.2-sol", reasoning: "low" }, ["input", "instructions", "max_output_tokens", "model", "reasoning", "store", "text"]],
    [{ model: "google/gemini-4-hydrogen", reasoning: null }, ["cacheControl", "contents", "generationConfig", "system_instruction"]],
  ])("is the message, the search and the kinds of the filters, for %j", async (selection, fields) => {
    const { backend, tester, deps } = await setup();
    tester.canChoose = true;
    backend.answer = result;
    const provider = new Provider(FIND, { add_concepts: [requires("appetite")] });
    const instance = backend.deps(provider);
    const confirmed = await confirmation(deps, selection);
    const first = await send(instance, message("papers about semaglutide", { selection, confirmation: confirmed, steps: LOCAL }));
    // The user sees every one of them. They were there to be sent.
    expect(first.body.answer.papers[0]).toMatchObject(CARD);
    await send(instance, message("and appetite", { selection, confirmation: confirmed, steps: [...LOCAL, first.body.step] }));

    expect(provider.sent).toHaveLength(2);
    for (const { url, headers, body } of provider.sent) {
      const wire = JSON.stringify([url, headers, body]);
      for (const [name, secret] of Object.entries(SECRETS)) expect([name, wire.includes(secret)]).toEqual([name, false]);
      expect(Object.keys(JSON.parse(body) as Row).filter((field) => !fields.includes(field))).toEqual([]);
      expect(wire).not.toMatch(/user_id|request_id|email|Bearer tester/);
    }
    // The second message brings the search so far, and not the first message.
    expect(provider.sent[1].body).toContain("and appetite");
    expect(provider.sent[1].body).toContain("semaglutide");
    expect(provider.sent[1].body).not.toContain("papers about semaglutide");
    for (const kind of ["projects", "tags", "keywords", "assigned_study_types", "selection"]) expect(provider.sent[1].body).toContain(kind);
  });

  it("is no word of it in a log", async () => {
    const { backend, deps, confirmed } = await setup(FIND, "SENTINEL-ANSWER", { ...FIND, questions: [{ kind: "meaning", words: "SENTINEL-QUESTION" }] });
    backend.answer = result;
    const requests = [message("SENTINEL-MESSAGE semaglutide", { confirmation: confirmed, steps: LOCAL }), message("SENTINEL-MESSAGE", { confirmation: confirmed }), message("SENTINEL-MESSAGE", { confirmation: confirmed })];
    for (const request of requests) await send(deps, request);
    backend.fail("search", { code: "22023" });
    await send(deps, run([topic(0, "SENTINEL-TOPIC")]));
    await send({ ...deps, createCallerClient: () => { throw new Error("SENTINEL-CRASH"); } }, requests[0]);
    const log = backend.logs.join("\n");
    expect(backend.logs.length).toBeGreaterThanOrEqual(4);
    expect(log).not.toMatch(/SENTINEL|SECRET|semaglutide|KEY-/);
    for (const secret of [...Object.values(SECRETS).filter((value) => value !== "tester"), ...requests.map(({ request_id }) => request_id), confirmed]) expect(log).not.toContain(secret);
    expect(backend.logs.every((line) => line.startsWith("ask-paperlume ") && line.length < 250)).toBe(true);
  });

  it("is no message of a database error to the browser", async () => {
    const { backend, deps, confirmed } = await setup(FIND, FIND, FIND, FIND, FIND, FIND, FIND, FIND);
    for (const call of ["gate", "access", "catalog", "claim", "search", "settle"] as const) {
      backend.fail(call, { code: "XX000" }, { code: "XX000" });
      const { body } = await send(deps, message("sleep", { confirmation: confirmed }));
      expect([call, JSON.stringify(body).includes("SECRET")]).toEqual([call, false]);
    }
  });
});

it("tells the user what words() of a follow-up changed", async () => {
  const { deps, confirmed } = await setup({ start_over: true, add_concepts: [{ role: "require", terms: words("liraglutide") }] });
  const { body } = await send(deps, message("start again with liraglutide", { confirmation: confirmed, steps: [topic(0, "semaglutide"), PROJECTS] }));
  expect(body.change).toMatchObject({ removed: [{ kind: "concept", ref: "c1" }, { kind: "projects" }], added: [{ kind: "concept" }] });
  expect(body.warnings).toEqual([{ code: "local_limit_removed", path: "local.projects" }]);
});
