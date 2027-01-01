import { describe, expect, it } from "vitest";
import { ASK_DISCLOSURE_VERSION, ASK_LIMITS, begin, cancel, createSession, describeChange, editStep, messageRequest, readAskRequest, receive, replaySteps, runRequest, type AskResponse, type AskSession, type AskStep } from "@/lib/askPaperLume";
import { modelContext, type SearchEdit } from "@/lib/librarySearch";

const ID = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const DEFAULT = { model: null, reasoning: null };

const topic = (revision: number, text: string): AskStep => ({
  kind: "edit",
  edit: { version: 1, base_revision: revision, operations: [{ op: "add_concept", concept: { role: "require", alternatives: [{ text, match: "words", relation: "literal" }] } }], unsupported: [], questions: [] } as unknown as SearchEdit,
  without_unsupported: false,
});
const searchAfter = (steps: readonly AskStep[]) => {
  const replay = replaySteps(steps);
  if (!replay.ok) throw new Error(JSON.stringify(replay));
  return modelContext(replay.current);
};
/** The answers a service would give; what it found does not matter here. */
const found = (total: number) => ({ answer: { status: "ok", total }, notes: [] });
const answered = (id: string, steps: readonly AskStep[], step: AskStep, total = 1) =>
  JSON.parse(JSON.stringify({ version: 1, outcome: "answered", request_id: id, base_revision: steps.length, charge: "counted", step, change: { added: [], removed: [], altered: [] }, warnings: [], search: searchAfter([...steps, step]), ...found(total) })) as AskResponse;
const ran = (steps: readonly AskStep[], total = 1) => JSON.parse(JSON.stringify({ version: 1, outcome: "ran", base_revision: steps.length, search: searchAfter(steps), ...found(total) })) as AskResponse;

const ask = (session: AskSession, id: string) => messageRequest(session, { requestId: id, text: "sleep", selection: DEFAULT, confirmation: null });
/** A session with one successful search. */
function searched(): AskSession {
  const start = createSession();
  return receive(begin(start, ID, ask(start, ID)), ID, answered(ID, [], topic(0, "sleep"), 7)).session;
}

describe("a conversation in the browser", () => {
  it("writes requests that the service reads", () => {
    const session = searched();
    for (const request of [ask(session, OTHER), runRequest(session), runRequest(session, { add: [topic(1, "naps"), { kind: "restore", revision: 1 }], limit: 10, offset: 20, withIds: true })]) {
      const wire = JSON.parse(JSON.stringify(request)) as unknown;
      expect(readAskRequest(wire)).toEqual({ ok: true, request: wire });
      expect(request.base_revision).toBe(request.steps.length);
    }
  });

  it("lets the panel change what was typed with a step of its own, without a model", () => {
    const start = searched();
    const take = (session: AskSession, ...add: readonly AskStep[]) => {
      const request = runRequest(session, { add });
      expect(readAskRequest(JSON.parse(JSON.stringify(request)))).toMatchObject({ ok: true });
      return receive(begin(session, "own", request), "own", ran(request.steps)).session;
    };
    const dated = take(start, editStep(start, [{ op: "add_limit", limit: { kind: "years", from: 2020, to: null } }]));
    expect(dated.state.plan.limits).toEqual([{ kind: "years", from: 2020, to: null }]);
    expect(take(dated, editStep(dated, [{ op: "remove_limit", kind: "years" }])).state.plan).toMatchObject({ limits: [], concepts: start.state.plan.concepts });
    // Behind a proposal it is written for the search that the proposal leads to, and it may hold more than one change.
    const proposal = topic(2, "naps");
    const own = editStep(dated, [{ op: "remove_limit", kind: "years" }, { op: "remove_concept", ref: "c1" }], [proposal]);
    const both = take(dated, proposal, own);
    expect([both.steps.length, both.state.plan.limits, both.state.plan.concepts.map(({ alternatives }) => alternatives[0].text)]).toEqual([4, [], ["naps"]]);
    expect(replaySteps([...dated.steps, proposal, editStep(dated, [{ op: "remove_limit", kind: "years" }])])).toMatchObject({ ok: false });
  });

  it("shows what a proposal would do before the user agrees to it", () => {
    const session = searched();
    const proposal: AskStep = { kind: "edit", without_unsupported: true, edit: { version: 1, base_revision: 1, operations: [{ op: "reset" }, { op: "add_concept", concept: { role: "require", alternatives: [{ text: "naps", match: "words", relation: "literal" }] } }], unsupported: [{ kind: "sample_size", words: "at least 100 people" }], questions: [] } as unknown as SearchEdit };
    const next = replaySteps([...session.steps, proposal]);
    expect(next.ok && describeChange(session.state, next.current)).toMatchObject({ removed: [{ kind: "concept", ref: "c1" }], added: [{ kind: "concept" }, { kind: "not_applied" }] });
  });

  it("has the numbers that the panel compares with", () => {
    expect([ASK_DISCLOSURE_VERSION, ASK_LIMITS.maxSteps, ASK_LIMITS.maxMinusNames]).toEqual([1, 60, 8]);
  });

  it("takes in an answer with its step, and the search it leads to", () => {
    const session = searched();
    expect([session.steps.length, session.state.revision, session.last?.answer.total, session.pending]).toEqual([1, 1, 7, null]);
    expect(session.last?.search).toEqual(modelContext(session.state));
    const next = receive(begin(session, "page", runRequest(session, { offset: 25 })), "page", ran(session.steps, 7));
    expect([next.taken, next.session.steps]).toEqual([true, session.steps]);
  });

  it.each<[name: string, response: Partial<Record<string, unknown>>]>([
    ["a question", { outcome: "clarification", proposal: topic(1, "naps") }],
    ["a proposal that needs the user's consent", { outcome: "unsupported", proposal: topic(1, "naps") }],
    ["a change that was not applied", { outcome: "not_searched", reason: "sign_changed", proposal: topic(1, "naps") }],
    ["a change that cannot be searched", { outcome: "not_searched", reason: "cannot_be_searched", proposal: null }],
    ["a search that ended too late", { error: "search_timed_out", proposal: topic(1, "naps") }],
    ["an unusable answer of the model", { error: "model_failed" }],
    ["a refusal", { error: "not_enabled" }],
  ])("keeps the last search and all its parts after %s", (_, response) => {
    const session = searched();
    const { session: after, taken } = receive(begin(session, OTHER, ask(session, OTHER)), OTHER, { version: 1, request_id: OTHER, base_revision: 1, ...response } as unknown as AskResponse);
    expect(taken).toBe(true);
    expect(after).toEqual({ ...session, pending: null });
  });

  it("ignores the answer to a message that was cancelled or overtaken", () => {
    const session = searched();
    const waiting = begin(session, OTHER, ask(session, OTHER));
    const late = answered(OTHER, session.steps, topic(1, "naps"));
    expect(receive(cancel(waiting), OTHER, late)).toEqual({ session, taken: false });
    // Another search was started meanwhile, and its answer comes first or last.
    const overtaken = begin(waiting, "undo", runRequest(session, { add: [{ kind: "restore", revision: 0 }] }));
    expect(receive(overtaken, OTHER, late)).toEqual({ session: overtaken, taken: false });
    const undone = receive(overtaken, "undo", { ...ran(session.steps), base_revision: 2, search: searchAfter([...session.steps, { kind: "restore", revision: 0 }]) } as AskResponse).session;
    expect(undone.state.plan.concepts).toEqual([]);
    expect(receive(undone, OTHER, late)).toEqual({ session: undone, taken: false });
  });

  it("does not take the answer to a request that was written for an older search", () => {
    const session = searched();
    const old = ask(session, OTHER);
    // The message failed at first. Then the user picks a Project, and sends the old request once more.
    const failed = receive(begin(session, OTHER, old), OTHER, { version: 1, error: "temporarily_unavailable", request_id: OTHER, base_revision: 1 } as unknown as AskResponse).session;
    const filter: AskStep = { kind: "set_filter", limit: { kind: "projects", include: [ID], match: "any", exclude: [] } };
    const filtered = receive(begin(failed, "filter", runRequest(failed, { add: [filter] })), "filter", ran([...session.steps, filter])).session;
    expect(filtered.steps).toHaveLength(2);
    const again = begin(filtered, OTHER, old);
    expect(receive(again, OTHER, answered(OTHER, session.steps, topic(1, "naps")))).toEqual({ session: filtered, taken: false });
    // The same number of steps is not enough: another topic stands in the place of the first.
    const other = receive(begin(createSession(), "other", runRequest(createSession(), { add: [topic(0, "hunger")] })), "other", ran([topic(0, "hunger")])).session;
    expect(receive(begin(other, OTHER, old), OTHER, answered(OTHER, session.steps, topic(1, "naps")))).toEqual({ session: other, taken: false });
    // Nor can a question or a proposal go on from there, also when the new search only has fewer steps.
    const about: readonly Partial<Record<string, unknown>>[] = [
      { outcome: "clarification", questions: [], proposal: null },
      { outcome: "unsupported", proposal: topic(1, "naps") },
      { outcome: "sign_unclear", readings: [] },
      { outcome: "not_searched", reason: "sign_changed", proposal: topic(1, "naps") },
      { error: "search_timed_out", proposal: topic(1, "naps") },
    ];
    for (const now of [filtered, other, createSession()]) {
      for (const response of about) expect([response, receive(begin(now, OTHER, old), OTHER, { version: 1, request_id: OTHER, base_revision: 1, ...response } as unknown as AskResponse)]).toEqual([response, { session: now, taken: false }]);
    }
    expect(receive(begin(createSession(), OTHER, old), OTHER, answered(OTHER, session.steps, topic(1, "naps")))).toEqual({ session: createSession(), taken: false });
    // Any other error says something in any case, and changes nothing.
    for (const now of [filtered, createSession()]) expect(receive(begin(now, OTHER, old), OTHER, { version: 1, error: "request_ended", request_id: OTHER, base_revision: 1 } as unknown as AskResponse)).toEqual({ session: now, taken: true });
  });

  it("stops waiting for an answer that does not come from the service", () => {
    const session = searched();
    const waiting = begin(session, OTHER, ask(session, OTHER));
    for (const body of [{ code: 546, message: "WORKER_LIMIT" }, { message: "Internal Server Error" }, {}, [], null, undefined, "", "<html>", 0]) {
      expect([body, receive(waiting, OTHER, body as unknown as AskResponse)]).toEqual([body, { session, taken: false }]);
    }
    // It is no answer to another request either.
    expect(receive(waiting, ID, null as unknown as AskResponse)).toEqual({ session: waiting, taken: false });
  });

  it("takes in that a search with further steps was not run", () => {
    const session = searched();
    const request = runRequest(session, { add: [{ kind: "restore", revision: 0 }] });
    const refused = { version: 1, outcome: "not_run", base_revision: 2, reason: "nothing_left", names: [], filters: [] } as unknown as AskResponse;
    expect(receive(begin(session, "undo", request), "undo", refused)).toEqual({ session, taken: true });
  });

  it("does not take an answer that does not fit the request", () => {
    const session = searched();
    const waiting = begin(session, OTHER, ask(session, OTHER));
    const right = answered(OTHER, session.steps, topic(1, "naps"));
    const wrong = [{ ...right, base_revision: 0 }, { ...right, request_id: ID }, { ...right, search: searchAfter(session.steps) }, { ...right, step: topic(0, "naps") }, answered(OTHER, [], topic(0, "naps"))];
    for (const response of wrong) expect(receive(waiting, OTHER, response as AskResponse)).toEqual({ session, taken: false });
    expect(receive(waiting, OTHER, right).taken).toBe(true);
  });
});
