import { describe, expect, it } from "vitest";
import { ASK_DISCLOSURE_VERSION, ASK_LIMITS, ASK_VERSION, begin, cancel, createSession, describeChange, editStep, messageRequest, readAskRequest, receive, replaySteps, runRequest, type AskSession, type AskStep } from "@/lib/askPaperLume";
import { modelContext, type SearchEdit } from "@/lib/librarySearch";
import { answered, NO_OFFER, offer, ran, said, statesAfter, topic, uuid, type Body } from "./answers";

const [ID, OTHER] = [uuid(1), uuid(2)];
const DEFAULT = { model: null, reasoning: null };
const ask = (session: AskSession, id: string) => messageRequest(session, { requestId: id, text: "sleep", selection: DEFAULT, confirmation: null });
/** A session with one successful search, which found seven papers. */
function searched(): AskSession {
  const start = createSession();
  const request = ask(start, ID);
  return receive(begin(start, ID, request), ID, answered(request, topic(0, "sleep"), 7)).session;
}
/** Further steps, run and taken in. */
function goOn(session: AskSession, ...add: readonly AskStep[]): AskSession {
  const request = runRequest(session, { add });
  expect(readAskRequest(JSON.parse(JSON.stringify(request)))).toMatchObject({ ok: true });
  const { session: next, taken } = receive(begin(session, "own", request), "own", ran(request));
  expect(taken).toBe(true);
  return next;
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
    const dated = goOn(start, editStep(start, [{ op: "add_limit", limit: { kind: "years", from: 2020, to: null } }]));
    expect(dated.state.plan.limits).toEqual([{ kind: "years", from: 2020, to: null }]);
    expect(goOn(dated, editStep(dated, [{ op: "remove_limit", kind: "years" }])).state.plan).toMatchObject({ limits: [], concepts: start.state.plan.concepts });
    // Behind a proposal it is written for the search that the proposal leads to, and it may hold more than one change.
    const proposal = topic(2, "naps");
    const own = editStep(dated, [{ op: "remove_limit", kind: "years" }, { op: "remove_concept", ref: "c1" }], [proposal]);
    const both = goOn(dated, proposal, own);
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
    expect([ASK_DISCLOSURE_VERSION, ASK_LIMITS.maxSteps, ASK_LIMITS.maxMinusNames]).toEqual([2, 60, 8]);
  });

  it("keeps the request that is under way, and nothing of it afterwards", () => {
    const session = searched();
    const request = ask(session, OTHER);
    const waiting = begin(session, OTHER, request);
    expect(waiting).toEqual({ ...session, pending: { key: OTHER, request } });
    expect(Object.isFrozen(waiting.pending?.request)).toBe(true);
    // But it may have used a unit.
    expect(cancel(waiting)).toEqual({ ...session, unsettled: [OTHER] });
    expect(cancel(begin(session, "page", runRequest(session)))).toEqual(session);
  });
});

describe("what a repeated message is told about its unit", () => {
  const session = searched();
  const request = ask(session, OTHER);
  const waiting = begin(session, OTHER, request);
  const failure = (error: string, more: Body = {}) => said(request, { error, charge: "none", ...more });
  const ended = failure("request_ended", { ended: "interrupted", ended_charge: "counted" });
  /** Send it again, and have this answered. */
  const again = (before: AskSession, response: unknown) => {
    const { session: after, ...received } = receive(begin(before, OTHER, request), OTHER, response);
    return { after, charge: received.taken && "charge" in received.response ? received.response.charge : null, unsettled: after.unsettled };
  };

  it.each<[name: string, before: AskSession]>([
    ["no answer came", receive(waiting, OTHER, null).session],
    ["the answer could not be read", receive(waiting, OTHER, { ...answered(request, topic(1, "naps")), answer: null }).session],
    ["the answer was of another version", receive(waiting, OTHER, { version: ASK_VERSION + 1 }).session],
    ["the answer did not know", receive(waiting, OTHER, failure("temporarily_unavailable", { charge: "unknown" })).session],
    ["it is still worked on", receive(waiting, OTHER, failure("request_in_progress", { retry_after_seconds: 90 })).session],
    ["the user stopped waiting", cancel(waiting)],
    ["another request took its place", receive(begin(waiting, "page", runRequest(session)), "page", ran(runRequest(session), 7)).session],
  ])("is not \"none\" when %s, until an answer says what became of it", (_, before) => {
    expect(before).toMatchObject({ pending: null, unsettled: [OTHER] });
    // Such an answer speaks of the last delivery.
    for (const error of ["temporarily_unavailable", "unauthenticated", "not_enabled", "another_request_running", "internal_error"]) expect([error, again(before, failure(error))]).toMatchObject([error, { charge: "unknown", unsettled: [OTHER] }]);
    const { after, charge } = again(before, failure("request_in_progress", { retry_after_seconds: 60 }));
    expect(charge).toBe("unknown");
    expect(again(after, null)).toMatchObject({ charge: null, unsettled: [OTHER] });
    // These speak of the message.
    expect(receive(begin(after, OTHER, request), OTHER, structuredClone(ended))).toEqual({ session, taken: true, response: ended });
    expect(again(after, failure("quota_exceeded", { code: "quota_exceeded", details: { plan: "free", period_type: "month", used: 5, quota: 5, remaining: 0, reset_at: null } }))).toMatchObject({ charge: "none", unsettled: [] });
    expect(again(after, failure("request_conflict"))).toMatchObject({ charge: "none", unsettled: [] });
    expect(again(after, answered(request, topic(1, "naps")))).toMatchObject({ charge: "counted", unsettled: [] });
    expect(again(after, failure("model_failed", { charge: "returned" }))).toMatchObject({ charge: "returned", unsettled: [] });
  });

  it("is what the service says when it was not sent before, and the same holds for other messages and searches", () => {
    expect(receive(waiting, OTHER, failure("temporarily_unavailable"))).toMatchObject({ response: { charge: "none" }, session: { unsettled: [] } });
    const before = cancel(waiting);
    const other = ask(before, uuid(3));
    expect(receive(begin(before, uuid(3), other), uuid(3), said(other, { error: "temporarily_unavailable", charge: "none" }))).toMatchObject({ response: { charge: "none" }, session: { unsettled: [OTHER] } });
    const page = runRequest(before);
    expect(receive(begin(before, "page", page), "page", { version: ASK_VERSION, error: "temporarily_unavailable", message: "Not now.", charge: "none", base_revision: 1 })).toMatchObject({ response: { charge: "none" }, session: { unsettled: [OTHER] } });
  });
});

describe("taking in an answer", () => {
  it("adds its step, and keeps the search it leads to", () => {
    const session = searched();
    expect([session.steps.length, session.state.revision, session.last?.answer.total, session.pending]).toEqual([1, 1, 7, null]);
    expect(session.last?.search).toEqual(modelContext(session.state));
    const request = runRequest(session, { limit: 5, offset: 5 });
    const next = receive(begin(session, "page", request), "page", ran(request, 7));
    expect([next.taken, next.session.steps, next.session.last?.answer.papers.length]).toEqual([true, session.steps, 2]);
  });

  it("takes that nothing was found for a result", () => {
    const session = searched();
    const request = ask(session, OTHER);
    const { session: next, ...received } = receive(begin(session, OTHER, request), OTHER, answered(request, topic(1, "naps"), 0));
    expect(received).toMatchObject({ taken: true, response: { outcome: "answered" } });
    expect([next.steps.length, next.last?.answer.total, next.last?.answer.papers]).toEqual([2, 0, []]);
  });

  const steps = [topic(0, "sleep")];
  const wish = { kind: "sample_size", words: "at least 100 people" };
  const aside = { ...topic(1, "naps"), without_unsupported: true, edit: { ...(topic(1, "naps") as { edit: SearchEdit }).edit, unsupported: [wish] } } as unknown as AskStep;
  it.each<[name: string, fields: Body]>([
    ["a question", { outcome: "clarification", questions: [{ kind: "meaning", words: "Which one?" }], unsupported: [], ...offer(steps, topic(1, "naps")) }],
    ["a proposal that needs the user's consent", { outcome: "unsupported", unsupported: [wish], ...offer(steps, aside) }],
    ["a change that was not applied", { outcome: "not_searched", reason: "sign_changed", names: ["ER+"], filters: [], ...offer(steps, topic(1, "naps")) }],
    ["a change that cannot be searched", { outcome: "not_searched", reason: "cannot_be_searched", names: ["of the"], filters: [], ...NO_OFFER }],
    ["a sign that can be read in two ways", { outcome: "sign_unclear", signs: [{ name: "ER", sign: "+" }], readings: [{ meaning: "sign", message: "ER+" }] }],
    ["a question about presets", { outcome: "preset_question", search: modelContext(statesAfter(steps)[1]) }],
    ["a search that ended too late", { error: "search_timed_out", ...offer(steps, topic(1, "naps")) }],
    ["an unusable answer of the model", { error: "model_failed" }],
    ["a refusal", { error: "not_enabled" }],
  ])("keeps the last search and all its parts after %s", (_, fields) => {
    const session = searched();
    const request = ask(session, OTHER);
    const response = said(request, fields);
    expect(receive(begin(session, OTHER, request), OTHER, structuredClone(response))).toEqual({ session, taken: true, response });
  });

  it("takes in that a search with further steps was not run", () => {
    const session = searched();
    const request = runRequest(session, { add: [{ kind: "restore", revision: 0 }] });
    const response = { version: ASK_VERSION, outcome: "not_run", base_revision: 2, reason: "nothing_left", names: [], filters: [] };
    expect(receive(begin(session, "undo", request), "undo", response)).toEqual({ session, taken: true, response });
  });

  it("ignores the answer to a message that was cancelled or overtaken", () => {
    const session = searched();
    const request = ask(session, OTHER);
    const waiting = begin(session, OTHER, request);
    const late = answered(request, topic(1, "naps"));
    expect(receive(cancel(waiting), OTHER, late)).toEqual({ session: { ...session, unsettled: [OTHER] }, taken: false, reason: "overtaken" });
    // Another search was started meanwhile, and its answer comes first or last.
    const undo = runRequest(session, { add: [editStep(session, [{ op: "add_limit", limit: { kind: "years", from: 2020, to: null } }]), { kind: "restore", revision: 1 }] });
    const overtaken = begin(waiting, "undo", undo);
    // Whatever comes for the older one, the newer one goes on.
    for (const response of [late, null, { ...late, version: 999 }, said(request, { error: "model_failed" })]) expect(receive(overtaken, OTHER, response)).toEqual({ session: overtaken, taken: false, reason: "overtaken" });
    const { session: undone, taken } = receive(overtaken, "undo", ran(undo));
    expect([taken, undone.steps.length, undone.state.plan]).toEqual([true, 3, session.state.plan]);
    expect(receive(undone, OTHER, late)).toEqual({ session: undone, taken: false, reason: "overtaken" });
  });

  it("does not take the answer to a request that was written for an older search", () => {
    const session = searched();
    const old = ask(session, OTHER);
    // The message failed at first. Then the user picks a Project, and sends the old request once more.
    const failed = receive(begin(session, OTHER, old), OTHER, said(old, { error: "temporarily_unavailable" })).session;
    const filtered = goOn(failed, { kind: "set_filter", limit: { kind: "projects", include: [ID], match: "any", exclude: [] } });
    expect(filtered.steps).toHaveLength(2);
    const elsewhere = (now: AskSession, response: Body) => expect([response, receive(begin(now, OTHER, old), OTHER, response)]).toEqual([response, { session: now, taken: false, reason: "other_search" }]);
    elsewhere(filtered, answered(old, topic(1, "naps")));
    // The same number of steps is not enough: another topic stands in the place of the first.
    const other = goOn(createSession(), topic(0, "hunger"));
    elsewhere(other, answered(old, topic(1, "naps")));
    // Nor can a question or a proposal go on from there, also when the new search only has fewer steps.
    const proposed = offer(old.steps, topic(1, "naps"));
    const about: readonly Body[] = [
      { outcome: "clarification", questions: [{ kind: "meaning", words: "Which one?" }], unsupported: [], ...NO_OFFER },
      { outcome: "unsupported", unsupported: [wish], ...offer(old.steps, aside) },
      { outcome: "sign_unclear", signs: [{ name: "ER", sign: "+" }], readings: [{ meaning: "sign", message: "ER+" }] },
      { outcome: "not_searched", reason: "sign_changed", names: ["ER+"], filters: [], ...proposed },
      { error: "search_timed_out", ...proposed },
    ];
    for (const now of [filtered, other, createSession()]) for (const fields of about) elsewhere(now, said(old, fields));
    elsewhere(createSession(), answered(old, topic(1, "naps")));
    // Any other error says something in any case, and changes nothing.
    const ended = said(old, { error: "request_ended", ended: "answered", ended_charge: "counted" });
    for (const now of [filtered, createSession()]) expect(receive(begin(now, OTHER, old), OTHER, structuredClone(ended))).toEqual({ session: now, taken: true, response: ended });
  });

  it("stops waiting for an answer that does not come from the service", () => {
    const session = searched();
    const waiting = begin(session, OTHER, ask(session, OTHER));
    for (const body of [{ code: 546, message: "WORKER_LIMIT" }, { message: "Internal Server Error" }, {}, [], null, undefined, "", "<html>", 0]) {
      expect([body, receive(waiting, OTHER, body)]).toEqual([body, { session: { ...session, unsettled: [OTHER] }, taken: false, reason: "unreadable" }]);
    }
    // It is no answer to another request either.
    expect(receive(waiting, ID, null)).toEqual({ session: waiting, taken: false, reason: "overtaken" });
  });

  it("does not take an answer that does not fit the request, and goes on with the next one", () => {
    const session = searched();
    const request = ask(session, OTHER);
    const waiting = begin(session, OTHER, request);
    const right = answered(request, topic(1, "naps"));
    const wrong = [{ ...right, base_revision: 0 }, { ...right, request_id: ID }, { ...right, search: modelContext(session.state) }, { ...right, step: topic(0, "naps") }, answered(ask(createSession(), OTHER), topic(0, "naps")), { ...right, answer: null }, { ...right, step: null }];
    for (const response of wrong) {
      const { session: after, ...received } = receive(waiting, OTHER, response);
      expect([response, received, after]).toEqual([response, { taken: false, reason: "unreadable" }, { ...session, unsettled: [OTHER] }]);
      // Nothing is sent again by itself. The user can, and then the answer is taken.
      expect(receive(begin(after, OTHER, request), OTHER, right)).toMatchObject({ taken: true, session: { pending: null, last: { answer: { total: 1 } } } });
    }
    expect(receive(waiting, OTHER, { ...right, version: ASK_VERSION + 1 })).toEqual({ session: { ...session, unsettled: [OTHER] }, taken: false, reason: "other_version" });
  });
});
